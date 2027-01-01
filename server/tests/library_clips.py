"""Media for the library's tests, made by ffmpeg here: nobody's own pictures or videos are opened."""

from __future__ import annotations

import subprocess
from pathlib import Path


def ffmpeg(*args: str) -> None:
    subprocess.run(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", *args], check=True, timeout=120)


def make_clips(folder: Path) -> Path:
    """A reel of two colours (one change of scene, at six seconds) with a tone, a gap of silence and a tone again; a
    silent clip; a very tall picture; a small photo; and a text file that says it is a video."""
    ffmpeg(
        "-f",
        "lavfi",
        "-i",
        "color=c=red:s=160x90:r=10:d=6",
        "-f",
        "lavfi",
        "-i",
        "color=c=blue:s=160x90:r=10:d=6",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=3",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=44100:cl=mono:d=3",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=660:duration=6",
        "-filter_complex",
        "[0:v][1:v]concat=n=2:v=1:a=0[v];[2][3][4]concat=n=3:v=0:a=1[a]",
        "-map",
        "[v]",
        "-map",
        "[a]",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-shortest",
        str(folder / "reel.mp4"),
    )
    ffmpeg(
        "-f",
        "lavfi",
        "-i",
        "color=c=green:s=160x90:r=10:d=2",
        "-pix_fmt",
        "yuv420p",
        "-c:v",
        "libx264",
        str(folder / "silent.mp4"),
    )
    ffmpeg("-f", "lavfi", "-i", "testsrc=size=800x2400:rate=1:duration=1", "-frames:v", "1", str(folder / "tall.png"))
    ffmpeg("-f", "lavfi", "-i", "testsrc=size=320x240:rate=1:duration=1", "-frames:v", "1", str(folder / "photo.jpg"))
    (folder / "playlist.mp4").write_text("#EXTM3U\n#EXT-X-VERSION:3\nfile:///etc/passwd\n", encoding="utf-8")
    return folder
