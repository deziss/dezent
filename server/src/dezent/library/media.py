"""What a file is and what is in it, read with ffmpeg and ffprobe: pictures (upright, cut into parts when long),
the frames of a video (at each change of scene and at least every ten seconds, near-equal ones left out) and its sound
(mono 16 kHz pieces of up to 30 seconds, cut at quiet places, silent ones left out).

ffmpeg runs as a child process without a shell, with no stdin, a low priority, two threads, a memory and a time limit,
and only ever on a file this server named itself. A file is trusted by what it is (its first bytes, then ffprobe), never
by its name: a playlist or a text file that poses as a video is refused before any tool reads it."""

from __future__ import annotations

import asyncio
import contextlib
import io
import json
import os
import resource
import shutil
import wave
from collections.abc import AsyncIterator, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

import numpy as np
from keystone.core.errors import KeystoneError

Kind = Literal["picture", "video"]
PICTURE_BYTES = 30 * 1024 * 1024
VIDEO_BYTES = 500 * 1024 * 1024
PIXELS = 50_000_000
SECONDS = 30 * 60
SIDE = 2048
"""The longest side of a picture that goes to the model, in pixels."""
PART_RATIO = 3
"""A picture this many times as high as wide is cut into parts; the parts overlap a little."""
PARTS = 12
FRAMES = 60
EVERY_S = 10.0
SAMPLE_FPS = 2
BACK_S = (0.5, 30.0)
"""How far back a frame is looked for, where none begins at the very moment."""
GRID = (64, 36)
"""Each sample of a video is this small, in grey: enough to see a change of scene, or of a line of text in it."""
CHANGE = 18.0
"""A mean difference of this many grey levels (of 255) between two samples is a change of scene."""
NEAR = 5
"""Hash bits that may differ for two frames to count as equal."""
CELL = 16
"""A cell of a sample has changed when its grey level did by more than this."""
CELLS = 20
"""This many changed cells (of 2304) are something new in the same scene, such as another line of text: about one short
word of a caption."""
GAP_S = 1.5
"""Something new in the same scene is looked at no sooner than this after the frame before it."""
MOVING_S = 3.0
"""The same where the picture never stands still: text over moving pictures is seen if it stays this long."""
PIECE_S = 30.0
CUT_S = 25.0
"""A piece of sound is cut at a quiet place from this long."""
WINDOW_S = 0.1
SILENT = 200.0
"""A window of sound whose loudness is below this (of 32767) is silence."""
RATE = 16_000
NICE = 10
MEMORY = 3 * 1024 * 1024 * 1024
MAGIC_PICTURE = (b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n")
MAGIC_VIDEO_BRANDS = frozenset({b"ftyp"})
WEBM = b"\x1a\x45\xdf\xa3"


class MediaError(KeystoneError):
    """A file that can't be read. `reason` says why, in a line a person can act on."""

    code = "library.media"


def kind_of(head: bytes) -> Kind | None:
    """From the first bytes only: JPEG, PNG, WebP, or an MP4/MOV/WebM container."""
    if head.startswith(MAGIC_PICTURE) or (head[:4] == b"RIFF" and head[8:12] == b"WEBP"):
        return "picture"
    if head[4:8] == b"ftyp" or head.startswith(WEBM):
        return "video"
    return None


def _tool(name: str) -> str:
    return shutil.which(name) or name


def _limits() -> None:
    """Runs in the child: a lower priority and a memory limit, before ffmpeg starts."""
    os.nice(NICE)
    resource.setrlimit(resource.RLIMIT_AS, (MEMORY, MEMORY))


def _args(tool: str, *args: str) -> list[str]:
    head = ["-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file"]
    if tool == "ffmpeg":
        # Threads are named for the input and for the output: an encoder left alone takes one for each core, and their
        # memory goes over the limit with a large picture.
        *rest, out = args
        return [_tool("ffmpeg"), *head, "-filter_threads", "1", "-threads", "2", *rest, "-threads", "2", out]
    return [_tool("ffprobe"), "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file", *args]


async def _run(cmd: list[str], seconds: float, *, stdin: bytes | None = None) -> bytes:
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdin=asyncio.subprocess.PIPE if stdin is not None else asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            preexec_fn=_limits,
        )
    except FileNotFoundError as exc:
        raise MediaError("ffmpeg is not installed", fix="install ffmpeg (the Dockerfile does)") from exc
    try:
        out, err = await asyncio.wait_for(proc.communicate(stdin), seconds)
    except TimeoutError as exc:
        proc.kill()
        await proc.wait()
        raise MediaError("reading the file took too long") from exc
    if proc.returncode != 0:
        said = err.decode("utf-8", "replace").strip().splitlines()[-1:] or ["no reason given"]
        raise MediaError(f"ffmpeg could not read the file: {said[0][:200]}")
    return out


@dataclass
class Probe:
    format_name: str
    seconds: float | None
    video: dict[str, Any] | None
    has_sound: bool


async def probe(path: Path) -> Probe:
    raw = await _run(_args("ffprobe", "-print_format", "json", "-show_format", "-show_streams", str(path)), 30)
    data = json.loads(raw or b"{}")
    streams = data.get("streams", [])
    video = next((s for s in streams if s.get("codec_type") == "video"), None)
    sound = any(s.get("codec_type") == "audio" for s in streams)
    duration = data.get("format", {}).get("duration")
    return Probe(
        str(data.get("format", {}).get("format_name", "")),
        float(duration) if duration not in (None, "N/A") else None,
        video,
        sound,
    )


def check(found: Probe, kind: Kind) -> tuple[int, int, float | None]:
    """What the file is, checked: its size in pixels and length. Refused when it is not what its bytes said."""
    if found.video is None:
        raise MediaError("the file holds no picture: it is not read")
    width, height = int(found.video.get("width") or 0), int(found.video.get("height") or 0)
    if width <= 0 or height <= 0:
        raise MediaError("the file's size is not known")
    if kind == "picture":
        if found.video.get("codec_name") not in ("mjpeg", "png", "webp"):
            raise MediaError("the picture's format is not JPEG, PNG or WebP")
        if width * height > PIXELS:
            raise MediaError(f"the picture has {width * height // 1_000_000} million pixels; the limit is 50 million")
        return width, height, None
    if not found.seconds or found.seconds <= 0:
        raise MediaError("the video has no length")
    if found.seconds > SECONDS:
        raise MediaError("the video is longer than 30 minutes")
    turned = next((d["rotation"] for d in found.video.get("side_data_list", []) if "rotation" in d), 0)
    if round(float(turned)) % 180:  # a phone's video lies on its side and says so
        width, height = height, width
    return width, height, found.seconds


def _size(width: int, height: int) -> tuple[int, int]:
    """The picture as it goes to the model: its long side at most SIDE, both sides even."""
    scale = min(1.0, SIDE / max(width, height))
    return max(2, round(width * scale) // 2 * 2), max(2, round(height * scale) // 2 * 2)


async def _still(path: Path, out: Path, *filters: str) -> Path:
    vf = ["-vf", ",".join(filters)] if filters else []
    await _run(
        _args("ffmpeg", "-i", str(path), "-map_metadata", "-1", "-an", "-frames:v", "1", *vf, "-q:v", "2", str(out)),
        120,
    )
    return out


async def picture_parts(path: Path, work: Path) -> tuple[list[Path], bool]:
    """The picture upright, without its metadata, at most SIDE long; a very tall one is cut into overlapping parts
    before it is made smaller, so its text stays readable. The second value says whether there were more parts than
    PARTS. Sizes are those of the upright picture: a phone's photo is often stored lying on its side."""
    await asyncio.to_thread(work.mkdir, parents=True, exist_ok=True)
    upright = await _still(path, work / "upright.jpg")
    width, height, _ = check(await probe(upright), "picture")
    if height <= PART_RATIO * width:
        w, h = _size(width, height)
        return [await _still(upright, work / "whole.jpg", f"scale={w}:{h}")], False
    part = 2 * width
    starts = sorted({*range(0, height - part, int(part * 0.85)), height - part})
    w, h = _size(width, part)
    out = [
        await _still(upright, work / f"part-{i:02d}.jpg", f"crop={width}:{part}:0:{top}", f"scale={w}:{h}")
        for i, top in enumerate(starts[:PARTS])
    ]
    return out, len(starts) > PARTS


SAMPLE_BYTES = GRID[0] * GRID[1]


async def samples(path: Path, seconds: float) -> list[bytes]:
    """Every sample of the video: a small grey picture of what is shown at each half second, in order. Rounded up: to
    the nearest, a sample could show what comes only up to a quarter of a second later, and `frame` would miss it."""
    raw = await _run(
        _args(
            "ffmpeg",
            "-i",
            str(path),
            "-map",
            "0:v:0",
            "-an",
            "-vf",
            "tpad=stop_mode=clone:stop_duration=1,"  # a last scene may be one single frame at the very end
            f"fps={SAMPLE_FPS}:round=up:start_time=0,scale={GRID[0]}:{GRID[1]}:flags=area,format=gray",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "gray",
            "pipe:1",
        ),
        120 + seconds * 2,
    )
    return [raw[i : i + SAMPLE_BYTES] for i in range(0, len(raw) - SAMPLE_BYTES + 1, SAMPLE_BYTES)]


def _hash(sample: bytes) -> int:
    """A difference hash of 64 bits, from nine columns and eight rows of the sample."""
    cols = [round(i * (GRID[0] - 1) / 8) for i in range(9)]
    rows = [round(j * (GRID[1] - 1) / 7) for j in range(8)]
    bits = 0
    for y in rows:
        for x in range(8):
            bits = (bits << 1) | (sample[y * GRID[0] + cols[x]] > sample[y * GRID[0] + cols[x + 1]])
    return bits


def _differs(a: bytes, b: bytes) -> float:
    return float(np.abs(np.frombuffer(a, np.uint8).astype(np.int16) - np.frombuffer(b, np.uint8)).mean())


def _cells(a: bytes, b: bytes) -> int:
    """How many cells differ. Another text on the same ground changes few of them, and the mean hardly at all."""
    return int((np.abs(np.frombuffer(a, np.uint8).astype(np.int16) - np.frombuffer(b, np.uint8)) > CELL).sum())


def _spread(moments: list[int], room: int) -> list[int]:
    """At most `room` of them, evenly."""
    if len(moments) <= room:
        return moments
    return [moments[round(k * (len(moments) - 1) / max(1, room - 1))] for k in range(room)]


def pick_frames(found: Sequence[bytes]) -> list[float]:
    """The moments, in seconds, of the frames to read: each change of scene, and one at least every EVERY_S seconds;
    a frame near-equal to the one kept before it is left out. Then, in the room that is left up to FRAMES, what is new
    within a scene, such as the next slide or caption on the same ground: as soon as it stands still, or every MOVING_S
    while the picture moves."""
    if not found:
        return []
    step = round(EVERY_S * SAMPLE_FPS)
    gap, moving = round(GAP_S * SAMPLE_FPS), round(MOVING_S * SAMPLE_FPS)
    scenes: list[int] = []
    news: list[int] = []
    last = 0  # the last scene, which the next one is compared with
    seen = 0  # the last frame of either kind, which something new is compared with
    for i in range(len(found)):
        cut = i == 0 or _differs(found[i], found[i - 1]) > CHANGE
        if cut or i % step == 0:
            bits = bin(_hash(found[i]) ^ _hash(found[last])).count("1")
            if i == 0 or bits > NEAR or _differs(found[i], found[last]) > CHANGE:
                scenes.append(i)
                last = seen = i
                continue
        if i - seen < gap or _cells(found[i], found[seen]) < CELLS:
            continue
        if i - seen >= moving or i + 1 == len(found) or _cells(found[i], found[i + 1]) < CELLS:
            news.append(i)
            seen = i
    scenes = _spread(scenes, FRAMES)
    return [i / SAMPLE_FPS for i in sorted(scenes + _spread(news, FRAMES - len(scenes)))]


async def frame(path: Path, at: float, out: Path, side: int = SIDE) -> Path:
    """What is shown at `at` seconds, upright and at most `side` long, without metadata: the last frame up to then. A
    recording may have no new frame for seconds, so the next one could be another scene."""
    scale = f"scale='min({side},iw)':'min({side},ih)':force_original_aspect_ratio=decrease"
    one = ["-frames:v", "1"]
    # every frame of a stretch that ends at `at`, each written over the one before: a short stretch, and a long one
    # where no frame begins in it; then the next frame there is; then one near the end
    ways = [
        (["-ss", f"{at - back:.3f}", "-t", f"{back + 0.005:.3f}"],  # `-t` may let one more through: `select` doesn't
         f"select='lte(t,{back + 0.005:.3f})',{scale}", ["-fps_mode", "passthrough"])
        for back in dict.fromkeys(min(at, b) for b in BACK_S)
    ]
    ways += [(["-ss", f"{at:.3f}"], scale, one), (["-sseof", "-3"], scale, one)]
    if at <= 0:
        ways = [([], scale, one)]  # a seek before a still picture leaves nothing to write
    for where, how, many in ways:
        with contextlib.suppress(MediaError):  # the next way is tried; none worked is said below
            await _run(
                _args(
                    "ffmpeg",
                    *where,
                    "-i",
                    str(path),
                    "-map",
                    "0:v:0",
                    "-map_metadata",
                    "-1",
                    "-an",
                    "-vf",
                    how,
                    *many,
                    "-update",
                    "1",
                    "-q:v",
                    "3",
                    str(out),
                ),
                120,
            )
        if await asyncio.to_thread(out.is_file):
            break
    if not await asyncio.to_thread(out.is_file):
        raise MediaError("no picture could be made from the file")
    return out


async def remux(path: Path, out: Path) -> None:
    """A WebM of a browser's recording, with its pictures and sound copied as they are. What a browser writes has no
    length, which `check` refuses; the copy says it."""
    await _run(_args("ffmpeg", "-i", str(path), "-c", "copy", "-f", "webm", str(out)), 120)


@dataclass
class Piece:
    """Sound cut for the model: what starts it, in seconds, and the wave file of it."""

    at: float
    wav: bytes


@dataclass
class Cutter:
    """Cuts a stream of sound (mono, 16 kHz, 16-bit) into pieces at quiet places. Silent pieces are not kept."""

    window: int = int(RATE * WINDOW_S) * 2
    _buf: bytearray = field(default_factory=bytearray)
    _levels: list[float] = field(default_factory=list)
    _start: float = 0.0
    _quiet: int = 0
    _left: bytes = b""

    def feed(self, data: bytes) -> list[Piece]:
        out: list[Piece] = []
        data = self._left + data
        whole = len(data) - len(data) % self.window
        self._left = data[whole:]
        for i in range(0, whole, self.window):
            out += self._window(data[i : i + self.window])
        return out

    def finish(self) -> list[Piece]:
        pieces = self._emit(bytes(self._buf), self._levels)
        self._buf, self._levels = bytearray(), []
        return pieces

    def _window(self, chunk: bytes) -> list[Piece]:
        samples = np.frombuffer(chunk, "<i2").astype(np.float64)
        level = float(np.sqrt(np.mean(samples * samples))) if samples.size else 0.0
        self._buf += chunk
        self._levels.append(level)
        self._quiet = self._quiet + 1 if level < SILENT else 0
        seconds = len(self._levels) * WINDOW_S
        if seconds >= CUT_S:
            tail = self._levels[-50:]
            at = len(self._levels) - len(tail) + int(np.argmin(tail))
            return self._cut(at)
        if self._quiet >= 6 and seconds >= 5.0:
            return self._cut(len(self._levels))
        return []

    def _cut(self, at: int) -> list[Piece]:
        byte_at = at * self.window
        head, rest = bytes(self._buf[:byte_at]), bytes(self._buf[byte_at:])
        levels = self._levels[:at]
        self._buf = bytearray(rest)
        self._levels = self._levels[at:]
        self._quiet = 0
        piece = self._emit(head, levels)
        self._start += at * WINDOW_S
        return piece

    def _emit(self, pcm: bytes, levels: list[float]) -> list[Piece]:
        if not pcm or not levels or max(levels) < SILENT:
            return []
        return [Piece(self._start, wave_of(pcm))]


def wave_of(pcm: bytes) -> bytes:
    """Mono 16 kHz, 16-bit PCM as a WAV file."""
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(pcm)
    return out.getvalue()


async def sound(path: Path, seconds: float) -> AsyncIterator[Piece]:
    """The pieces of the video's first sound track, as they are cut."""
    cmd = _args(
        "ffmpeg",
        "-i",
        str(path),
        "-map",
        "0:a:0",
        "-vn",
        "-ac",
        "1",
        "-ar",
        str(RATE),
        "-f",
        "s16le",
        "-acodec",
        "pcm_s16le",
        "pipe:1",
    )
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            preexec_fn=_limits,
        )
    except FileNotFoundError as exc:
        raise MediaError("ffmpeg is not installed", fix="install ffmpeg (the Dockerfile does)") from exc
    cutter = Cutter()
    assert proc.stdout is not None
    try:
        async with asyncio.timeout(120 + seconds * 2):
            while chunk := await proc.stdout.read(int(RATE * WINDOW_S) * 2 * 50):
                for piece in cutter.feed(chunk):
                    yield piece
            for piece in cutter.finish():
                yield piece
    except TimeoutError as exc:
        proc.kill()
        raise MediaError("reading the sound took too long") from exc
    finally:
        if proc.returncode is None:
            proc.kill()
        await proc.wait()
