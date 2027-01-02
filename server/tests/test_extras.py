"""Search and media: off is the studio as it stands; on adds the service and the tool. And a voice, from the question to
the file, with a speech server and a model over HTTP."""

from __future__ import annotations

import json
from typing import Any
from uuid import uuid4

import httpx
import pytest
import yaml
from fastapi import FastAPI, Request
from fastapi.responses import Response
from keystone.testing.serving import running
from pydantic import ValidationError

from conftest import STUDIO, browser, calling_model, settings_for
from dezent.asgi import create, load_studio
from dezent.database import Database
from dezent.extras import UNSPOKEN, studio_changes

FAL_KEY, SPEECH_KEY = "fal-key-of-the-team", "speech-key-of-the-team"
BOT_TOKEN = "1:bot-token-of-the-team"
MP3 = b"ID3" + b"0" * 64
WORDS = "Good morning. The shop is open."


def test_nothing_named_changes_nothing(database_url: str) -> None:
    assert studio_changes(settings_for(database_url, login="dev", model="gpt-oss")) is None


def test_a_quick_look_switches_the_thinking_of_qwen_off_and_sends_others_nothing(database_url: str) -> None:
    changes = studio_changes(settings_for(database_url, login="dev", model="Qwen3.8", vision_model="seer"))
    assert changes is not None
    low = changes["models"]["main"]["effort_params"]["low"]
    assert low == {"extra_body": {"chat_template_kwargs": {"enable_thinking": False}}}
    assert set(changes["models"]) == {"main", "library-vision"}


def test_mail_and_calendar_are_offered_and_only_drafted_where_it_can_be_sent(database_url: str) -> None:
    def tools(**given: str) -> set[str]:
        changes = studio_changes(settings_for(database_url, login="dev", **given))
        assert changes is not None
        assert "env:" not in str(changes["connectors"])
        return set(changes["agents"]["assistant"]["tools"])
    assert {"search_mail", "read_mail"} <= tools(mail_imap="imap.example.org")
    assert "draft_mail" not in tools(mail_imap="imap.example.org")
    assert "draft_mail" in tools(mail_imap="imap.example.org", mail_smtp="smtp.example.org")
    assert "draft_event" in tools(calendar_url="https://dav.example.org/")
    for wrong in ({"mail_smtp": "smtp.example.org"}, {"calendar_url": "http://dav.example.org"}):
        with pytest.raises(ValidationError):
            settings_for(database_url, login="dev", **wrong)


def test_each_service_adds_itself_and_its_tool(database_url: str) -> None:
    base = yaml.safe_load((STUDIO / "keystone.yaml").read_text(encoding="utf-8"))["agents"]["assistant"]["tools"]
    assert not {"web_search", "make_media"} & set(base)
    changes = studio_changes(settings_for(
        database_url, login="dev", search_url="http://searx:8080/", fal_key=FAL_KEY, video_model=" "))
    assert changes is not None
    assert changes["web"] == {"search": {"provider": "searxng", "url": "http://searx:8080"}}
    assert changes["agents"]["assistant"]["tools"] == [*base, "web_search", "make_media"]
    kinds = changes["media"]["kinds"]
    assert set(kinds) == {"picture", "video", "voice", "music", "sound"}
    assert kinds["video"]["model"] == "kling/v4/text-to-video"  # a line left empty means the usual one


def test_voices_come_from_the_teams_own_speech_server_where_there_is_one(database_url: str) -> None:
    both = studio_changes(settings_for(database_url, login="dev", fal_key=FAL_KEY, speech_url="http://speech:8000/v1"))
    assert both is not None
    assert both["media"]["kinds"]["voice"]["provider"] == "speech server"
    assert both["media"]["kinds"]["music"]["provider"] == "fal.ai"
    alone = studio_changes(settings_for(database_url, login="dev", speech_url="http://speech:8000/v1"))
    assert alone is not None
    assert set(alone["media"]["kinds"]) == {"voice"}


@pytest.mark.parametrize("given", [
    {}, {"search_url": "http://searx:8080"}, {"fal_key": FAL_KEY}, {"telegram_token": BOT_TOKEN},
    {"mail_imap": "imap.example.org", "mail_smtp": "smtp.example.org", "calendar_url": "https://dav.example.org/"},
    {"fal_key": FAL_KEY, "speech_url": "http://speech:8000/v1", "speech_key": SPEECH_KEY}])
def test_the_studio_loads_with_each(
        database_url: str, given: dict[str, str], monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture,
) -> None:
    for name, value in given.items():
        monkeypatch.setenv(f"DEZENT_{name.upper()}", value)
    load_studio(settings_for(database_url, login="dev"))
    assert "media" not in caplog.text  # no warning about the service or its key


def test_an_address_that_is_none_is_refused_without_showing_a_key(database_url: str) -> None:
    with pytest.raises(ValidationError, match="DEZENT_SPEECH_URL") as refused:
        settings_for(database_url, login="dev", speech_url="speech:8000", speech_key=SPEECH_KEY)
    assert SPEECH_KEY not in str(refused.value)


class Speech:
    """A speech server with an OpenAI-compatible address, behind a key."""

    def __init__(self) -> None:
        self.asked: list[dict[str, Any]] = []

    def app(self) -> FastAPI:
        app = FastAPI()

        @app.post("/v1/audio/speech")
        async def speak(request: Request) -> Response:
            if request.headers.get("authorization") != f"Bearer {SPEECH_KEY}":
                return Response(status_code=401)
            self.asked.append(await request.json())
            return Response(MP3, media_type="audio/mpeg")

        return app


async def _sent(http: httpx.AsyncClient, thread: str, **more: Any) -> list[Any]:
    body = {"threadId": thread, "runId": str(uuid4()), "state": {}, "messages": [], "tools": [], "context": [],
            "forwardedProps": {}, **more}
    answer = await http.post("/api/agents/assistant", json=body)
    assert answer.status_code == 200, answer.text
    assert SPEECH_KEY not in answer.text
    return [json.loads(line[5:]) for line in answer.text.splitlines() if line.startswith("data:")]


@pytest.mark.parametrize(("answer", "made"), [("Yes, make it", 1), ("No, don't make it", 0)])
async def test_a_voice_is_made_after_a_yes_and_can_be_played(
        database_url: str, db: Database, monkeypatch: pytest.MonkeyPatch, answer: str, made: int) -> None:
    speech = Speech()
    wanted = {"kind": "voice", "prompt": WORDS, "title": "Good morning"}
    async with running(calling_model("make_media", wanted)) as model, running(speech.app()) as url:
        monkeypatch.setenv("DEZENT_MODEL_BASE_URL", f"{model}/v1")
        monkeypatch.setenv("DEZENT_MODEL_API_KEY", "none")
        monkeypatch.setenv("DEZENT_SPEECH_URL", f"{url}/v1")
        monkeypatch.setenv("DEZENT_SPEECH_KEY", SPEECH_KEY)
        app = create(settings_for(database_url, login="dev"))
        async with app.router.lifespan_context(app), browser(app) as http:
            thread = str(uuid4())
            await _sent(http, thread, messages=[{"id": str(uuid4()), "role": "user", "content": "Read this out."}])
            assert speech.asked == []
            [waiting] = (await http.get(f"/api/threads/{thread}/messages")).json()["waiting"]
            question = str(waiting["value"]["question"])
            assert "Make a voice with speech server (tts-1)?" in question
            assert WORDS in question
            events = await _sent(http, thread, resume=[
                {"interruptId": waiting["id"], "status": "resolved", "payload": answer}])
            assert len(speech.asked) == made
            files = [e["value"]["data"]["artifact"] for e in events if e.get("name") == "keystone.artifact.made"]
            assert len(files) == made
            for file in files:
                at = f"/api/threads/{thread}/artifacts/{file['id']}/files/{file['files'][0]['name']}"
                kept = await http.get(at)
                assert (kept.content, file["kind"], file["in_chat"]) == (MP3, "voice", False)


def test_an_address_of_the_library_is_not_read_aloud() -> None:
    at = "/library/media/ccbe2495-92b0-407f-9aae-15135e9e4d9c"
    for said in (f"It costs Rs 480 ({at}?at=12).", f"It costs Rs 480 {at}."):
        assert UNSPOKEN.sub("", said).replace(" .", ".") == "It costs Rs 480."
    assert UNSPOKEN.sub("", "See https://one.example/x now") == "See  now"
