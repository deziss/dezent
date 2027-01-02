"""What the library reads from a file: kinds by their bytes, what ffprobe says, frames chosen, sound cut. The media here
is made by ffmpeg in the test itself, never taken from anybody's own files."""

from __future__ import annotations

import itertools
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest

from dezent.library import media
from dezent.library.reading import Reading, nearness, parse, vector_bytes, whole
from library_clips import ffmpeg, make_clips

pytestmark = pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg is not installed")


@pytest.fixture(scope="module")
def clips(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return make_clips(tmp_path_factory.mktemp("clips"))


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
    assert seconds is not None
    assert 11.0 <= seconds <= 12.5
    assert found.has_sound
    assert not (await media.probe(clips / "silent.mp4")).has_sound


def test_a_playlist_posing_as_a_video_is_refused_before_any_tool_reads_it(clips: Path) -> None:
    head = (clips / "playlist.mp4").read_bytes()[:64]
    assert media.kind_of(head) is None


def test_a_picture_with_a_wrong_codec_or_no_size_is_refused() -> None:
    wrong = media.Probe("png", None, {"codec_name": "h264", "width": 10, "height": 10}, False)
    with pytest.raises(media.MediaError, match=r"JPEG, PNG or WebP"):
        media.check(wrong, "picture")
    with pytest.raises(media.MediaError, match=r"no picture|size is not known"):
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


async def _size(path: Path) -> tuple[int, int]:
    info = (await media.probe(path)).video
    assert info is not None
    assert info["codec_name"] == "mjpeg"
    return int(info["width"]), int(info["height"])


async def test_a_long_picture_is_cut_before_it_is_made_small_so_its_text_stays_readable(tmp_path: Path) -> None:
    tall = tmp_path / "tall.png"
    ffmpeg("-f", "lavfi", "-i", "testsrc=s=1080x8000", "-frames:v", "1", str(tall))
    parts, more = await media.picture_parts(tall, tmp_path / "work")
    assert not more
    assert len(parts) == 5  # 2160 high each, overlapping
    for part in parts:
        width, height = await _size(part)
        assert width >= 1000
        assert height <= media.SIDE


async def test_a_photo_stored_on_its_side_is_read_upright_and_undistorted(tmp_path: Path) -> None:
    plain = tmp_path / "plain.jpg"
    ffmpeg("-f", "lavfi", "-i", "testsrc=s=400x200", "-frames:v", "1", str(plain))
    raw = plain.read_bytes()
    exif = (
        b"Exif\x00\x00MM\x00*\x00\x00\x00\x08\x00\x01\x01\x12\x00\x03\x00\x00\x00\x01\x00\x06\x00\x00\x00\x00\x00\x00"
    )
    turned = tmp_path / "turned.jpg"
    turned.write_bytes(raw[:2] + b"\xff\xe1" + (len(exif) + 2).to_bytes(2, "big") + exif + raw[2:])
    parts, _ = await media.picture_parts(turned, tmp_path / "work")
    assert await _size(parts[0]) == (200, 400)


def test_a_video_filmed_upright_has_its_sizes_as_it_is_seen() -> None:
    lying = {"codec_name": "h264", "width": 1920, "height": 1080, "side_data_list": [{"rotation": -90}]}
    assert media.check(media.Probe("mp4", 5.0, lying, True), "video") == (1080, 1920, 5.0)


def test_small_slips_of_a_model_do_not_cost_the_reading() -> None:
    found = parse(
        '{"title": null, "names": ["Asha", null], "products": [{"name": "Mug", "price": 499}, {"price": 3}], '
        '"steps": {"text": "Stir", "at_seconds": "12.5 s"}, "tags": "food", "places": null}'
    )
    assert found is not None
    assert found.title == ""
    assert [n.text for n in found.names] == ["Asha"]
    assert [(p.name, p.price) for p in found.products] == [("Mug", "499")]
    assert found.steps[0].at_seconds == 12.5
    assert found.tags == ["food"]


def test_the_whole_keeps_the_details_as_they_were_read_each_once_with_its_second() -> None:
    final = parse(
        '{"title": "Tools", "visible_text": [{"text": "made up"}], "steps": [{"text": "Say hello", "at_seconds": 9},'
        ' {"text": "install  RESTIC", "at_seconds": 9}]}'
    )
    assert final is not None
    kept = [
        (4.0, "text: 1. restic"),
        (4.0, "step: Install restic"),
        (8.0, "text: 1. Restic"),
        (8.0, "product: Mug (5 EUR)"),
    ]
    out = whole(final, kept)
    assert out.title == "Tools"
    assert [(t.text, t.at_seconds) for t in out.visible_text] == [("1. restic", 4.0)]
    assert [(t.text, t.at_seconds) for t in out.steps] == [("Install restic", 4.0), ("Say hello", 9.0)]
    assert [(p.name, p.price, p.at_seconds) for p in out.products] == [("Mug", "5 EUR", 8.0)]


def test_nearness_passes_over_vectors_of_another_model() -> None:
    question = np.array([1, 0, 0, 0], np.float32)
    kept = [vector_bytes(question), vector_bytes(np.ones(3, np.float32)), vector_bytes(np.array([0, 1, 0, 0.0]))]
    assert nearness(kept, question) == [1.0, 0.0, 0.0]


def test_frames_change_with_the_scene_and_come_at_least_every_ten_seconds() -> None:
    still = np.full(media.SAMPLE_BYTES, 90, np.uint8).tobytes()
    other = np.full(media.SAMPLE_BYTES, 200, np.uint8).tobytes()
    found = [still] * 25 + [other] * 25 + [still] * 50  # 50 seconds at two samples a second
    times = media.pick_frames(found)
    assert times[0] == 0.0
    assert 12.5 in times  # the change of scene, at the 25th sample
    assert all(b - a <= 12.6 for a, b in itertools.pairwise(times))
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
        pieces += cutter.feed(stream[i : i + 3200])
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
    assert pieces
    assert all(len(p.wav) > 1000 for p in pieces)


async def test_a_file_ffmpeg_can_not_read_is_a_media_error(tmp_path: Path) -> None:
    broken = tmp_path / "broken.mp4"
    broken.write_bytes(b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 200)
    with pytest.raises(media.MediaError):
        await media.probe(broken)


def test_the_reading_answer_is_read_from_its_one_object() -> None:
    fenced = parse(
        'Here you go:\n```json\n{"title": "Cafe", "visible_text": [{"text": "12 EUR", "at_seconds": 3}]}\n```'
    )
    assert isinstance(fenced, Reading)
    assert fenced.title == "Cafe"
    assert fenced.details() == [("12 EUR", 3.0, "text")]
    assert parse("not json") is None
    assert parse("[1, 2]") is None
    assert parse('{"answer": "no"}') is None
    assert parse('{"title": "kept", "unknown": 1}') is not None


def _colour(picture: Path) -> str:
    """The colour of a picture of one colour."""
    small = subprocess.run(["ffmpeg", "-v", "error", "-i", str(picture), "-vf", "scale=1:1", "-f", "rawvideo",
                            "-pix_fmt", "rgb24", "pipe:1"], capture_output=True, check=True).stdout
    return "white" if min(small) > 150 else ("red", "lime", "blue")[max(range(3), key=lambda i: small[i])]


async def test_each_scene_is_seen_where_frames_are_rare_and_scenes_change_between_the_samples(tmp_path: Path) -> None:
    """As a browser or a phone records a slideshow: a frame only where the picture changes, at 4.2, 5.3 and 6.3 s."""
    clip = tmp_path / "slides.webm"
    scenes = [("red", 4.2), ("lime", 1.1), ("blue", 1.0), ("white", 2.0)]
    inputs = [a for c, d in scenes for a in ("-f", "lavfi", "-i", f"color=c={c}:s=160x90:r=10:d={d}")]
    ffmpeg(*inputs, "-filter_complex", "[0][1][2][3]concat=n=4:v=1:a=0,mpdecimate[v]", "-map", "[v]",
           "-fps_mode", "vfr", "-c:v", "libvpx", str(clip))
    times = media.pick_frames(await media.samples(clip, 6.4))
    shown = [_colour(await media.frame(clip, at, tmp_path / f"{at}.jpg")) for at in times]
    assert list(zip(times, shown, strict=True)) == [(0.0, "red"), (4.5, "lime"), (5.5, "blue"), (6.5, "white")]
    assert _colour(await media.frame(clip, 4.1, tmp_path / "before.jpg")) == "red"  # not the next one


def _with_text(words: int, ground: int = 90) -> np.ndarray:
    """A sample with a line of text on it, as light cells in one row: a different row for each number."""
    sample = np.full((media.GRID[1], media.GRID[0]), ground, np.uint8)
    sample[4 + 3 * words, 5:45] = 200
    return sample


def test_the_next_slide_on_the_same_ground_is_seen() -> None:
    found = [_with_text(n).tobytes() for n in (1, 2, 3) for _ in range(8)]  # four seconds each
    assert media.pick_frames(found) == [0.0, 4.0, 8.0]


def test_text_over_moving_pictures_is_seen() -> None:
    rng = np.random.default_rng(3)
    found = []
    for i in range(48):  # 24 seconds, another text every four, and a part of the picture that never stands still
        sample = _with_text(i // 8)
        sample[24:34, 20:40] = rng.integers(60, 120, (10, 20), dtype=np.uint8)
        found.append(sample.tobytes())
    times = media.pick_frames(found)
    assert {int(t // 4) for t in times} == set(range(6))
    assert len(times) <= 24 / media.MOVING_S + 1 + 24 / media.EVERY_S  # and the look every ten seconds


def test_small_news_never_push_out_a_change_of_scene() -> None:
    found = []
    for scene in range(40):  # 40 scenes of eight seconds, each with four texts
        found += [_with_text(n, 40 if scene % 2 else 120).tobytes() for n in range(4) for _ in range(4)]
    times = media.pick_frames(found)
    assert len(times) == media.FRAMES
    assert {8.0 * n for n in range(40)} <= set(times)
