"""From an app to an answer: a real MCP server behind a key, a model over HTTP, and the studio as it is shipped."""

from __future__ import annotations

import json
import time
from collections.abc import AsyncIterator
from typing import Any
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI
from keystone.testing.serving import running
from mcp.server.fastmcp import FastMCP
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from conftest import browser, calling_model, settings_for
from dezent.asgi import create
from dezent.database import Database

APP_KEY = "app-key-of-the-shop"
CALLS: list[str] = []


class NeedsKey:
    """In front of the app, as the user's own apps do it."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and dict(scope["headers"]).get(b"authorization") != f"Bearer {APP_KEY}".encode():
            await JSONResponse({"error": "unauthorized"}, status_code=401)(scope, receive, send)
            return
        await self.app(scope, receive, send)


def shop() -> ASGIApp:
    server = FastMCP("shop", stateless_http=True)

    @server.tool()
    def count_stock() -> str:
        """Count what is in stock."""
        CALLS.append("count_stock")
        return "42 lamps"

    return NeedsKey(server.streamable_http_app())


@pytest.fixture(scope="module")
async def shop_url() -> AsyncIterator[str]:
    async with running(shop()) as url:
        yield f"{url}/mcp"


@pytest.fixture(scope="module")
async def studio(database_url: str) -> AsyncIterator[FastAPI]:
    async with running(calling_model("count_stock")) as url:
        with pytest.MonkeyPatch.context() as env:
            env.setenv("DEZENT_MODEL_BASE_URL", f"{url}/v1")
            env.setenv("DEZENT_MODEL_API_KEY", "none")
            made = create(settings_for(database_url, login="dev"))
            async with made.router.lifespan_context(made):
                yield made


@pytest.fixture
async def http(studio: FastAPI, db: Database) -> AsyncIterator[httpx.AsyncClient]:
    CALLS.clear()
    async with browser(studio) as client:
        yield client


async def connect(http: httpx.AsyncClient, name: str, url: str, key: str = APP_KEY, reads: tuple[str, ...] = ()) -> Any:
    """What a test of the connection says."""
    saved = await http.put(f"/api/mcp/servers/{name}", json={
        "url": url, "headers": {"Authorization": f"Bearer {key}"}, "reads": list(reads), "timeout": 10, "based_on": 0})
    assert saved.status_code == 200, saved.text
    tested = await http.post(f"/api/mcp/servers/{name}/test")
    assert APP_KEY not in saved.text + tested.text
    return tested.json()


async def agent_with(http: httpx.AsyncClient, name: str, url: str, reads: tuple[str, ...] = ()) -> str:
    """An agent that has the app's tools, all accepted."""
    found = await connect(http, name, url, reads=reads)
    assert found["ok"], found
    accepted = await http.post(f"/api/mcp/servers/{name}/accept",
                               json={"tools": {t["name"]: t["fingerprint"] for t in found["tools"]}})
    assert accepted.status_code == 200, accepted.text
    spec = {"kind": "worker", "description": "d", "prompt": "Answer from the tools.", "report": "text",
            "mcp": {"server": name}}
    made = await http.put(f"/api/agents/specs/{name}_agent", json={"spec": spec, "based_on": 0, "note": None})
    assert made.status_code == 200, made.text
    return f"{name}_agent"


async def ask(http: httpx.AsyncClient, agent: str, thread: str,
              resume: list[dict[str, Any]] | None = None) -> list[Any]:
    messages = [] if resume else [{"id": str(uuid4()), "role": "user", "content": "How many lamps are there?"}]
    body = {"threadId": thread, "runId": str(uuid4()), "state": {}, "messages": messages, "tools": [], "context": [],
            "forwardedProps": {}, **({"resume": resume} if resume else {})}
    answer = await http.post(f"/api/agents/{agent}", json=body)
    assert answer.status_code == 200, answer.text
    return [json.loads(line[5:]) for line in answer.text.splitlines() if line.startswith("data:")]


def said(events: list[Any]) -> str:
    return "".join(e["delta"] for e in events if e["type"] == "TEXT_MESSAGE_CONTENT")


async def test_a_wrong_key_connects_nothing(http: httpx.AsyncClient, shop_url: str) -> None:
    found = await connect(http, "locked", shop_url, key="wrong")
    assert not found["ok"]
    assert not found.get("tools")


async def test_an_agent_answers_from_an_app_and_the_run_is_kept(http: httpx.AsyncClient, shop_url: str) -> None:
    agent = await agent_with(http, "shop", shop_url, reads=("count_stock",))
    assert "42 lamps" in said(await ask(http, agent, str(uuid4())))
    assert CALLS == ["count_stock"]
    kept = await http.get("/api/runs", params={"agent": agent})
    assert agent in kept.text


@pytest.mark.parametrize(("answer", "calls"), [("approve", ["count_stock"]), ("reject", [])])
async def test_a_tool_that_is_no_read_waits_for_a_person(
        http: httpx.AsyncClient, shop_url: str, answer: str, calls: list[str]) -> None:
    agent = await agent_with(http, f"guarded_{answer}", shop_url)
    thread = str(uuid4())
    events = await ask(http, agent, thread)
    assert CALLS == []
    assert "on_interrupt" in [e.get("name") for e in events]
    waiting = (await http.get(f"/api/threads/{thread}/messages")).json()["waiting"]
    assert len(waiting) == 1
    events = await ask(http, agent, thread, [{"interruptId": waiting[0]["id"], "status": "resolved",
                                              "payload": {"decisions": [{"type": answer}]}}])
    assert events[-1]["type"] == "RUN_FINISHED"
    assert calls == CALLS
    assert ("42 lamps" in said(events)) == (answer == "approve")


async def test_the_model_is_asked_no_faster_than_said(
        database_url: str, db: Database, monkeypatch: pytest.MonkeyPatch) -> None:
    """However it is asked, every call waits for the same turn: three at 60 a minute take about two seconds."""
    monkeypatch.setenv("DEZENT_MODEL_CONTEXT", "262000")
    monkeypatch.setenv("DEZENT_MODEL_RPM", "60")
    async with running(calling_model("count_stock")) as url:
        monkeypatch.setenv("DEZENT_MODEL_BASE_URL", f"{url}/v1")
        made = create(settings_for(database_url, login="dev"))
        models = made.state.api.state.keystone.models
        assert models.context_tokens() == 262_000
        slow, quick = models.get(), models.get(effort="low")
        assert slow.rate_limiter is quick.rate_limiter is not None
        began = time.monotonic()
        for _ in range(3):
            await slow.ainvoke("Hello")
        assert time.monotonic() - began > 1.5
