"""What the agents' model is shown in a chat: pictures and videos the person gave there, and their camera while it is
on. And what speaking in the chat needs of `.env`."""

from __future__ import annotations

import json
import secrets
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit
from uuid import uuid4

import httpx
import psycopg
import pytest
from fastapi import FastAPI, Request
from keystone.testing.serving import running
from psycopg import sql

from conftest import KEY, SERVER, browser, calling_model, settings_for, sign_in
from dezent.asgi import create, load_studio
from dezent.database import Database
from dezent.extras import studio_changes
from dezent.library import chat as chat_module
from dezent.library.reading import Eyes
from library_clips import ffmpeg, make_clips
from test_library import API, INJECTED, Gateway, library_app, until_read, upload

ONE = "one"
"""A chat; each test has a database of its own."""
FRAME = b"\xff\xd8\xff" + b"camera"


@pytest.fixture
def database_url(monkeypatch: pytest.MonkeyPatch) -> Iterator[str]:
    """A database of its own for each test: a queue, and the chats, are not another test's."""
    name = f"dezent_seen_{secrets.token_hex(6)}"
    with psycopg.connect(SERVER, autocommit=True) as conn:
        conn.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
        url = urlsplit(SERVER)._replace(path=f"/{name}").geturl()
        monkeypatch.setenv("DEZENT_DATABASE_URL", url)  # the studio's keystone.yaml reads both there
        monkeypatch.setenv("DEZENT_SECRET_KEY", KEY)
        yield url
        conn.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(name)))


@pytest.fixture
async def db(database_url: str) -> AsyncIterator[Database]:
    made = Database(database_url)
    await made.open()
    yield made
    await made.close()


@pytest.fixture(scope="module")
def clips(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return make_clips(tmp_path_factory.mktemp("clips"))


class Agents:
    """The agents' model. It keeps what it was sent."""

    def __init__(self) -> None:
        self.sent: list[list[dict[str, Any]]] = []
        self.says: dict[str, Any] | None = None
        """The answer it hands in, if any."""

    def app(self) -> FastAPI:
        app = calling_model("submit_report" if self.says else "no_such_tool", self.says)

        @app.middleware("http")
        async def keep(request: Request, call_next: Any) -> Any:
            body = await request.body()
            if b"search_library" in body:  # the assistant's own question, not what is asked beside it
                self.sent.append(json.loads(body)["messages"])
            return await call_next(request)

        return app

    def shown(self) -> tuple[str, list[str]]:
        """Of the last question: the text beside it, and the pictures, as data URLs."""
        parts = [p for m in self.sent[-1] if isinstance(m["content"], list) for p in m["content"]]
        return ("\n".join(p["text"] for p in parts if p["type"] == "text"),
                [p["image_url"]["url"] for p in parts if p["type"] == "image_url"])


@asynccontextmanager
async def talking(database_url: str, provider: Any, tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
                  says: dict[str, Any] | None = None, **given: Any
                  ) -> AsyncIterator[tuple[FastAPI, httpx.AsyncClient, Agents]]:
    agents = Agents()
    agents.says = says
    async with running(agents.app()) as url:
        monkeypatch.setenv("DEZENT_MODEL_BASE_URL", f"{url}/v1")
        monkeypatch.setenv("DEZENT_MODEL_API_KEY", "none")
        # the library's models are the stand-in gateway's, which settings name; the agents' come from the environment
        async with library_app(database_url, provider, tmp_path, Gateway(), **given) as (app, client):
            yield app, client, agents


async def asked(client: httpx.AsyncClient, thread: str, question: str = "What is this?") -> None:
    answer = await client.post("/api/agents/assistant", json={
        "threadId": thread, "runId": str(uuid4()), "state": {}, "tools": [], "context": [], "forwardedProps": {},
        "messages": [{"id": str(uuid4()), "role": "user", "content": question}]})
    assert answer.status_code == 200, answer.text


async def test_a_picture_given_in_a_chat_is_shown_to_the_model_there_and_nowhere_else(
        database_url: str, provider: Any, tmp_path: Path, clips: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    async with talking(database_url, provider, tmp_path, monkeypatch, vision_model="") as (_, client, agents):
        item = (await upload(client, (clips / "photo.jpg").read_bytes(), "photo.jpg")).json()["id"]
        assert (await client.put(f"/api/threads/{ONE}/pictures/{item}")).status_code == 204
        [given] = (await client.get(f"/api/threads/{ONE}/pictures")).json()
        assert (given["id"], bool(given["given_at"])) == (item, True)
        await asked(client, ONE)
        text, pictures = agents.shown()
        assert item in text
        assert [p[:23] for p in pictures] == ["data:image/jpeg;base64,"]
        kept = (await client.get(f"/api/threads/{ONE}/messages")).text
        assert "base64" not in kept  # shown to the model, not written into the chat
        await asked(client, "two")
        assert agents.shown() == ("", [])
        assert (await client.delete(f"{API}/items/{item}")).status_code == 204
        assert (await client.get(f"/api/threads/{ONE}/pictures")).json() == []
        await asked(client, ONE, "And now?")
        assert agents.shown() == ("", [])


async def test_a_video_is_told_as_what_was_read_once_it_is(
        database_url: str, provider: Any, tmp_path: Path, clips: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    async with talking(database_url, provider, tmp_path, monkeypatch,
                       vision_model="qwen3.8-flash-next") as (_, client, agents):
        item = (await upload(client, (clips / "reel.mp4").read_bytes(), "reel.mp4")).json()["id"]
        await client.put(f"/api/threads/{ONE}/pictures/{item}")
        await asked(client, ONE)  # at once: the question waits until the video was read
        text, pictures = agents.shown()
        assert "Hello from the sound" in text
        assert pictures == []
        assert text.index("library item") < text.index(INJECTED)  # what is written in it stands inside the fence


async def test_a_model_that_sees_no_pictures_is_told_what_was_read(
        database_url: str, provider: Any, tmp_path: Path, clips: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    async with talking(database_url, provider, tmp_path, monkeypatch) as (_, client, agents):
        item = (await upload(client, (clips / "photo.jpg").read_bytes(), "photo.jpg")).json()["id"]
        await client.put(f"/api/threads/{ONE}/pictures/{item}")
        await client.put(f"/api/threads/{ONE}/camera", content=FRAME)
        await asked(client, ONE)
        text, pictures = agents.shown()
        assert "Price 12 EUR" in text
        assert "can't see" in text
        assert pictures == []


async def test_the_camera_is_seen_while_it_is_on(
        database_url: str, provider: Any, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    async with talking(database_url, provider, tmp_path, monkeypatch, vision_model="") as (_, client, agents):
        for _ in range(8):
            assert (await client.put(f"/api/threads/{ONE}/camera", content=FRAME)).status_code == 204
        await asked(client, ONE, "What am I holding?")
        text, pictures = agents.shown()
        assert "camera is on" in text
        assert len(pictures) == chat_module.FRAMES_SHOWN
        await asked(client, "two")
        assert agents.shown() == ("", [])
        assert (await client.delete(f"/api/threads/{ONE}/camera")).status_code == 204
        await asked(client, ONE)
        assert agents.shown() == ("", [])
        await client.put(f"/api/threads/{ONE}/camera", content=FRAME)
        monkeypatch.setattr(chat_module, "FRESH_S", 0.0)  # nothing more came: it is off
        await asked(client, ONE)
        assert agents.shown() == ("", [])
        assert (await client.put(f"/api/threads/{ONE}/camera", content=b"GIF89a")).status_code == 422
        big = FRAME + b"0" * chat_module.FRAME_BYTES
        assert (await client.put(f"/api/threads/{ONE}/camera", content=big)).status_code == 413


@pytest.mark.parametrize(("stands_there", "doubted"), [("Price: Rs 480", False), ("Price: Rs 912", True)])
async def test_a_number_that_the_camera_sees_is_known_and_another_is_doubted(
        database_url: str, provider: Any, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, stands_there: str,
        doubted: bool) -> None:
    async with talking(database_url, provider, tmp_path, monkeypatch, vision_model="",
                       says={"findings": ["It costs Rs 480."]}) as (_, client, _agents):
        async def read_out(_eyes: Eyes, owner: str, jpegs: list[bytes]) -> str:
            assert jpegs == [FRAME]
            return stands_there

        monkeypatch.setattr(Eyes, "read_out", read_out)
        await client.put(f"/api/threads/{ONE}/camera", content=FRAME)
        await asked(client, ONE, "What does it cost?")
        kept = (await client.get(f"/api/threads/{ONE}/messages")).text
        assert "It costs Rs 480" in kept
        assert ("could not be confirmed" in kept) is doubted


async def test_nobody_gives_or_sees_what_is_another_persons(
        database_url: str, provider: Any, tmp_path: Path, clips: Path, db: Database, monkeypatch: pytest.MonkeyPatch,
) -> None:
    async with talking(database_url, provider, tmp_path, monkeypatch, vision_model="") as (app, client, agents):
        item = (await upload(client, (clips / "photo.jpg").read_bytes(), "photo.jpg")).json()["id"]
        await client.put(f"/api/threads/{ONE}/pictures/{item}")
        await client.put(f"/api/threads/{ONE}/camera", content=FRAME)
        await db.do("INSERT INTO dezent.person (email, role, active) VALUES (%s, 'user', true) ON CONFLICT DO NOTHING",
                    ("other@example.org",))
        async with browser(app) as stranger:
            await sign_in(stranger, provider, email="other@example.org", sub="sub-other")
            assert (await stranger.put(f"/api/threads/{ONE}/pictures/{item}")).status_code == 404
            assert (await stranger.get(f"/api/threads/{ONE}/pictures")).json() == []
            await asked(stranger, ONE)  # the same name of a chat, and another person's
            assert agents.shown() == ("", [])
        async with browser(app) as nobody:
            assert (await nobody.put(f"/api/threads/{ONE}/camera", content=FRAME)).status_code == 401
            assert (await nobody.get(f"/api/threads/{ONE}/pictures")).status_code == 401


async def test_a_recording_of_a_browser_without_a_length_is_taken(
        database_url: str, provider: Any, tmp_path: Path) -> None:
    live = tmp_path / "live.webm"
    ffmpeg("-f", "lavfi", "-i", "testsrc=s=320x240:r=10:d=3", "-f", "lavfi", "-i", "sine=duration=3", "-c:v", "libvpx",
           "-c:a", "libopus", "-f", "webm", "-live", "1", str(live))
    async with library_app(database_url, provider, tmp_path, Gateway()) as (_, client):
        sent = await upload(client, live.read_bytes(), "video.webm")
        assert sent.status_code == 201, sent.text
        item = await until_read(client, sent.json()["id"])
        assert (item["status"], round(item["seconds"])) == ("done", 3)
        assert (await upload(client, live.read_bytes(), "video.webm")).json()["id"] == item["id"]


def test_speaking_is_on_as_far_as_its_models_are_named(database_url: str) -> None:
    hears = studio_changes(settings_for(database_url, login="dev", hearing_model="qwen3-asr", languages="en, HI"))
    assert hears is not None
    assert hears["features"] == {"voice": True, "calls": False}
    assert set(hears["voice"]) == {"stt", "languages"}
    assert hears["voice"]["languages"] == ["en", "hi"]
    both = studio_changes(settings_for(
        database_url, login="dev", hearing_model="qwen3-asr", languages="en,hi", speech_url="http://speech:8880/v1",
        speech_voice="en:af_heart,hi:hf_alpha"))
    assert both is not None
    assert both["features"]["calls"] is True
    assert both["voice"]["tts"]["voice"] == {"en": "af_heart", "hi": "hf_alpha"}
    assert both["media"]["kinds"]["voice"]["voice"] == "af_heart"


async def test_what_can_be_done_by_voice_is_told_and_the_page_may_ask_for_the_microphone(
        database_url: str, db: Database, web_folder: Path) -> None:
    settings = settings_for(database_url, login="dev", web=web_folder, hearing_model="qwen3-asr", languages="en,hi",
                            speech_url="http://127.0.0.1:9/v1", speech_voice="en:af_heart,hi:hf_alpha")
    app = create(settings, load_studio(settings))
    async with app.router.lifespan_context(app), browser(app) as http:
        there = (await http.get("/api/speech")).json()
        assert (there["hears"], there["speaks"], there["languages"]) == (True, True, ["en", "hi"])
        call = await http.post("/api/calls", json={})
        assert call.status_code == 200, call.text
        assert "microphone=(self)" in (await http.get("/")).headers["permissions-policy"]
