"""A test page's H.264 video, played through a browser that stands ready and recorded: the live check of
`deploy/browser-check.sh`, which starts the containers and the page. Skipped without `DEZENT_BROWSER_LIVE=1`: it needs
Docker and the browser image."""

from __future__ import annotations

import os
from pathlib import Path
from uuid import uuid4

import pytest
from keystone.computer import ComputerConfig, Computers
from keystone.core.principal import Principal

from dezent.library import media

LIVE = os.environ.get("DEZENT_BROWSER_LIVE") == "1"


@pytest.mark.skipif(not LIVE, reason="needs the browser containers: deploy/browser-check.sh starts them")
async def test_a_video_of_a_test_page_is_recorded_through_a_ready_browser(tmp_path: Path) -> None:
    config = ComputerConfig(
        machine="ready",
        most=1,
        ready={"folder": os.environ["DEZENT_BROWSER_FOLDER"]},
        allow_networks=[n for n in os.environ.get("DEZENT_BROWSER_NETWORKS", "").split(",") if n],
    )
    computers = Computers(config, tmp_path / "engine")
    person = Principal(user_id=str(uuid4()), roles=frozenset({"user"}), channel="web")
    try:
        recording = await computers.watch(person, None, os.environ["DEZENT_BROWSER_LIVE_PAGE"], 60)
        raw, ready = tmp_path / "raw.webm", tmp_path / "ready.webm"
        with open(raw, "wb") as out:  # noqa: ASYNC230 - pieces of the recording, written as they come
            async for piece in computers.fetch(person, None, recording):
                out.write(piece)
        assert recording.bytes > 0
        assert raw.stat().st_size == recording.bytes
        assert recording.stopped == "ended"  # the video ended: it was played to its end
        await media.remux(raw, ready)
        probed = await media.probe(ready)
        assert probed.seconds is not None
        assert probed.seconds >= 15  # the clip is 20 seconds
        assert probed.video is not None
        assert probed.video.get("codec_name") == "vp8"
        assert media.check(probed, "video")[2] == probed.seconds
    finally:
        await computers.close()
