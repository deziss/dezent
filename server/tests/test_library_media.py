"""What the library reads from a file: kinds by their bytes, what ffprobe says, frames chosen, sound cut. The media here
is made by ffmpeg in the test itself, never taken from anybody's own files."""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest

from dezent.library import media
from dezent.library.reading import Reading, parse

pytestmark = pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg is not installed")


def ffmpeg(*args: str) -> None:
    subprocess.run(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", *args], check=True, timeout=120)


@pytest.fixture(scope="module")
def clips(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """A reel of two colours (one change of scene, at six seconds) with a tone, a gap of silence and a tone again; a
    silent clip; a very tall picture; a small photo; and a text file that says it is a video."""
    folder = tmp_path_factory.mktemp("clips")
    ffmpeg("-f", "lavfi", "-i", "color=c=red:s=160x90:r=10:d=6", "-f", "lavfi", "-i", "color=c=blue:s=160x90:r=10:d=6",
           "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono:d=3",
           "-f", "lavfi", "-i", "sine=frequency=660:duration=6",
           "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v];[2][3][4]concat=n=3:v=0:a=1[a]",
           "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
           str(folder / "reel.mp4"))
    ffmpeg("-f", "lavfi", "-i", "color=c=green:s=160x90:r=10:d=2", "-pix_fmt", "yuv420p", "-c:v", "libx264",
           str(folder / "silent.mp4"))
    ffmpeg("-f", "lavfi", "-i", "testsrc=size=800x2400:rate=1:duration=1", "-frames:v", "1", str(folder / "tall.png"))
    ffmpeg("-f", "lavfi", "-i", "testsrc=size=320x240:rate=1:duration=1", "-frames:v", "1", str(folder / "photo.jpg"))
    (folder / "playlist.mp4").write_text("#EXTM3U\n#EXT-X-VERSION:3\nfile:///etc/passwd\n", encoding="utf-8")
    return folder


def test_a_file_is_what_its_first_bytes_say_not_its_name() -> None:
    assert media.kind_of(b"\xff\xd8\xff\xe0JFIF") == "picture"
    assert media.kind_of(b"\x89PNG\r\n\x1a\n" + b"0" * 8) == "picture"
    assert media.kind_of(b"RIFF\x00\x00\x00\x00WEBPVP8 ") == "picture"
    assert media.kind_of(b"\x00\x00\x00\x18ftypmp42") == "video"
    assert media.kind_of(b"\x1a\x45\xdf\xa3" + b"0" * 8) == "video"
    assert media.kind_of(b"#EXTM3U\n#EXT-X-VERSION:3") is None
    assert media.kind_of(b"") is None


async def test_ffprobe_says_what_the_reel_holds(clips: Path) -> None:
    found = await media.probe(clips / "reel.mp4")
    width, height, seconds = media.check(found, "video")
    assert (width, height) == (160, 90)
    assert seconds is not None and 11.0 <= seconds <= 12.5
    assert found.has_sound
    assert not (await media.probe(clips / "silent.mp4")).has_sound


def test_a_playlist_posing_as_a_video_is_refused_before_any_tool_reads_it(clips: Path) -> None:
    head = (clips / "playlist.mp4").read_bytes()[:64]
    assert media.kind_of(head) is None


def test_a_picture_with_a_wrong_codec_or_no_size_is_refused() -> None:
    wrong = media.Probe("png", None, {"codec_name": "h264", "width": 10, "height": 10}, False)
    with pytest.raises(media.MediaError, match="JPEG, PNG or WebP"):
        media.check(wrong, "picture")
    with pytest.raises(media.MediaError, match="no picture|size is not known"):
        media.check(media.Probe("", None, None, False), "picture")


def test_a_picture_over_fifty_million_pixels_or_a_video_over_half_an_hour_is_refused() -> None:
    big = media.Probe("png", None, {"codec_name": "png", "width": 10_000, "height": 6_000}, False)
    with pytest.raises(media.MediaError, match="50 million"):
        media.check(big, "picture")
    long = media.Probe("mp4", 1801.0, {"codec_name": "h264", "width": 320, "height": 240}, True)
    with pytest.raises(media.MediaError, match="30 minutes"):
        media.check(long, "video")
    no_length = media.Probe("mp4", 0.0, {"codec_name": "h264", "width": 320, "height": 240}, True)
    with pytest.raises(media.MediaError, match="no length"):
        media.check(no_length, "video")


async def test_a_long_picture_is_cut_into_overlapping_parts_and_made_small(clips: Path, tmp_path: Path) -> None:
    found = await media.probe(clips / "tall.png")
    width, height, _ = media.check(found, "picture")
    parts, more = await media.picture_parts(clips / "tall.png", tmp_path / "work", width, height)
    assert not more
    assert len(parts) == 2  # 800 x 2400 becomes 682 x 2048: more than three times as high as wide
    for part in parts:
        info = (await media.probe(part)).video
        assert info is not None and info["codec_name"] == "mjpeg"
        assert max(int(info["width"]), int(info["height"])) <= media.SIDE
        assert int(info["height"]) <= 2 * int(info["width"])


def test_frames_change_with_the_scene_and_come_at_least_every_ten_seconds() -> None:
    still = np.full(media.SAMPLE_BYTES, 90, np.uint8).tobytes()
    other = np.full(media.SAMPLE_BYTES, 200, np.uint8).tobytes()
    found = [still] * 25 + [other] * 25 + [still] * 50  # 50 seconds at two samples a second
    times = media.pick_frames(found)
    assert times[0] == 0.0
    assert 12.5 in times  # the change of scene, at the 25th sample
    assert all(b - a <= 12.6 for a, b in zip(times, times[1:], strict=False))
    assert len(times) <= media.FRAMES


def test_near_equal_frames_are_left_out_and_there_are_at_most_sixty() -> None:
    rng = np.random.default_rng(7)
    varied = [rng.integers(0, 255, media.SAMPLE_BYTES, dtype=np.uint8).tobytes() for _ in range(2 * 60 * 30)]
    times = media.pick_frames(varied)
    assert len(times) == media.FRAMES
    assert times == sorted(times)
    still = [np.full(media.SAMPLE_BYTES, 10, np.uint8).tobytes()] * 400
    assert media.pick_frames(still) == [0.0]
    assert media.pick_frames([]) == []


def test_sound_is_cut_at_a_quiet_place_and_silence_is_left_out() -> None:
    def tone(seconds: float) -> bytes:
        n = int(media.RATE * seconds)
        return (np.sin(np.arange(n) * 2 * np.pi * 440 / media.RATE) * 8000).astype("<i2").tobytes()

    def quiet(seconds: float) -> bytes:
        return np.zeros(int(media.RATE * seconds), "<i2").tobytes()

    cutter = media.Cutter()
    pieces = []
    stream = tone(6) + quiet(2) + tone(6) + quiet(8) + tone(2)
    for i in range(0, len(stream), 3200):
        pieces += cutter.feed(stream[i:i + 3200])
    pieces += cutter.finish()
    starts = [round(p.at, 1) for p in pieces]
    assert starts[0] == 0.0
    assert len(pieces) == 3
    assert all(p.wav[:4] == b"RIFF" for p in pieces)
    assert starts[2] > 12.0
    assert cutter.finish() == []


def test_a_piece_of_silence_alone_is_never_sent() -> None:
    cutter = media.Cutter()
    out = []
    for _ in range(100):
        out += cutter.feed(np.zeros(1600, "<i2").tobytes())
    out += cutter.finish()
    assert out == []


async def test_frames_and_sound_come_from_the_clip(clips: Path, tmp_path: Path) -> None:
    samples = await media.samples(clips / "reel.mp4", 12.0)
    times = media.pick_frames(samples)
    assert 0.0 in times
    assert any(5.5 <= t <= 6.5 for t in times)  # the change of scene
    one = await media.frame(clips / "reel.mp4", 1.0, tmp_path / "one.jpg")
    assert (await media.probe(one)).video is not None
    pieces = [p async for p in media.sound(clips / "reel.mp4", 12.0)]
    assert pieces and all(len(p.wav) > 1000 for p in pieces)


async def test_a_file_ffmpeg_can_not_read_is_a_media_error(tmp_path: Path) -> None:
    broken = tmp_path / "broken.mp4"
    broken.write_bytes(b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 200)
    with pytest.raises(media.MediaError):
        await media.probe(broken)


def test_the_reading_answer_is_read_from_its_one_object() -> None:
    fenced = parse('Here you go:\n```json\n{"title": "Cafe", "visible_text": [{"text": "12 EUR", "at_seconds": 3}]}\n```')
    assert isinstance(fenced, Reading)
    assert fenced.title == "Cafe"
    assert fenced.details() == [("12 EUR", 3.0, "text")]
    assert parse("not json") is None
    assert parse("[1, 2]") is None
    assert parse('{"title": 5, "visible_text": "x"}') is None
    assert parse('{"title": "kept", "unknown": 1}') is not None
