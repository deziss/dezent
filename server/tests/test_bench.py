"""Tests of agents, against the whole app: a scripted model, real tables and a tool that must never really run."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Callable
from typing import Any
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI
from keystone.agents import Keystone
from keystone.core.specs import Worker
from keystone.core.tooling import with_meta
from keystone.models.scripted import ScriptedChatModel, call
from langchain_core.messages import AIMessage, BaseMessage
from langchain_core.tools import tool

from conftest import FakeProvider, browser, settings_for, sign_in
from dezent.asgi import create
from dezent.bench.suites import TestsError, read_doc
from dezent.database import Database

SENT: list[str] = []


@tool
def order(book: str) -> str:
    """Order a book."""
    SENT.append(book)
    return "ordered"


class Desk:
    """What the model does; a test changes it."""

    gate: asyncio.Event | None = None

    @staticmethod
    def answer(messages: list[BaseMessage]) -> str | AIMessage:
        said = "\n".join(str(m.content) for m in messages)
        if "order" in str(messages[-1].content) or ("Order one" in said and messages[-1].type != "tool"):
            return call("order", book="Emma")
        return "Good evening." if "Greet at night" in said else "Good day."


class Model(ScriptedChatModel):
    async def _agenerate(self, messages: list[BaseMessage], stop: Any = None, run_manager: Any = None,
                         **kwargs: Any) -> Any:
        if Desk.gate is not None:
            await Desk.gate.wait()
        self.script.append(Desk.answer)
        return self._generate(messages)


@pytest.fixture(scope="module")
async def bench_app(database_url: str) -> AsyncIterator[FastAPI]:
    keystone = Keystone(
        [Worker(name="desk", description="d", prompt="Greet.", report="text", tools=["order"]),
         Worker(name="other", description="o", report="text")],
        models={"main": Model()}, entry="desk", storage={"url": database_url},
        tools={"order": with_meta(order, kind="action", risk="write", approval="required")})
    made = create(settings_for(database_url, login="dev"), keystone)
    keystone_config = made.state.api.state.config
    keystone_config.agent_editors = ["builder"]
    async with made.router.lifespan_context(made):
        yield made


@pytest.fixture
async def http(bench_app: FastAPI, db: Database) -> AsyncIterator[httpx.AsyncClient]:
    SENT.clear()
    Desk.gate = None
    await db.do("TRUNCATE dezent.test_suite CASCADE")
    async with browser(bench_app) as client:
        yield client


def suite(*cases: dict[str, Any], **more: Any) -> dict[str, Any]:
    cases = cases or ({"ask": ["Hello"], "expect": {"contains": ["Good day"]}},)
    return {"name": "Manners", "about": "", "agent": "desk", "runs": 1, "pass_rate": 1, "required": False,
            "cases": [{"id": f"c{i}", **case} for i, case in enumerate(cases)], **more}


async def made(http: httpx.AsyncClient, *cases: dict[str, Any], **more: Any) -> dict[str, Any]:
    answer = await http.post("/api/tests", json=suite(*cases, **more))
    assert answer.status_code == 201, answer.text
    return dict(answer.json())


async def begun(http: httpx.AsyncClient, id: str, *sides: dict[str, Any]) -> str:
    answer = await http.post(f"/api/tests/{id}/runs", json={"sides": list(sides) or [{}]})
    assert answer.status_code == 202, answer.text
    return str(answer.json()["id"])


async def ended(http: httpx.AsyncClient, run: str, when: Callable[[dict[str, Any]], bool] | None = None
                ) -> dict[str, Any]:
    for _ in range(200):
        found = (await http.get(f"/api/tests/runs/{run}")).json()
        if when(found) if when else found["status"] != "running":
            return dict(found)
        await asyncio.sleep(0.05)
    raise AssertionError(found)


async def spec_of(http: httpx.AsyncClient, **changed: Any) -> dict[str, Any]:
    return (await http.get("/api/agents/specs/desk")).json()["spec"] | changed


async def test_a_suite_is_kept_changed_and_removed(http: httpx.AsyncClient) -> None:
    one = await made(http)
    assert (one["version"], one["mine"], one["last"], one["cases"][0]["id"]) == (1, True, None, "c0")
    changed = await http.put(f"/api/tests/{one['id']}", json=suite(name="Better manners") | {"based_on": 1})
    assert (changed.json()["name"], changed.json()["version"]) == ("Better manners", 2)
    late = await http.put(f"/api/tests/{one['id']}", json=suite() | {"based_on": 1})
    assert (late.status_code, late.json()["detail"]["code"]) == (409, "test.changed")
    assert [(s["name"], s["cases"]) for s in (await http.get("/api/tests?agent=desk")).json()["suites"]] == [
        ("Better manners", 1)]
    assert (await http.get("/api/tests?agent=other")).json()["suites"] == []
    assert (await http.delete(f"/api/tests/{one['id']}")).status_code == 204
    for gone in (await http.get(f"/api/tests/{one['id']}"), await http.delete(f"/api/tests/{one['id']}"),
                 await http.get(f"/api/tests/{one['id']}/runs"), await http.get(f"/api/tests/runs/{uuid4()}")):
        assert (gone.status_code, gone.json()["detail"]["code"]) == (404, "test.not_found")


@pytest.mark.parametrize(("case", "where"), [
    ({"ask": ["Hi"], "expect": {}}, "cases[0]"),
    ({"ask": ["Hi"], "expect": {"path": {}}}, "cases[0]"),
    ({"ask": [], "expect": {"asks": True}}, "cases[0].ask"),
    ({"ask": ["Hi"], "expect": {"figures": [{"value": "many"}]}}, "cases[0].expect.figures[0].value"),
    ({"ask": ["Hi"], "expect": {"figures": [{"value": 1, "within": "a lot"}]}}, "cases[0].expect.figures[0].within"),
    ({"ask": ["Hi"], "expect": {"contains": ["$truth.name"]}}, "cases[0].expect.contains[0]"),
    ({"ask": ["Hi"], "expect": {"matches": "(a+)+$"}}, "cases[0].expect.matches"),
    ({"ask": ["Hi"], "expect": {"checks": ["os:system"]}}, "cases[0].expect.checks"),
    ({"ask": ["Hi"], "expect": {"asks": True}, "truth": {"python": "os:getcwd"}}, "cases[0].truth"),
    ({"ask": ["Hi"], "expect": {"asks": True}, "files": ["/etc/passwd"]}, "cases[0].files"),
    ({"ask": ["Hi"], "expect": {"asks": True}, "person": {"roles": ["admin"]}}, "cases[0].person"),
    ({"ask": ["Hi"], "expect": {"asks": True}, "approve": ["order"]}, "cases[0].approve"),
])
async def test_what_a_suite_can_not_hold_is_named(http: httpx.AsyncClient, case: dict[str, Any], where: str) -> None:
    refused = await http.post("/api/tests", json=suite(case))
    detail = refused.json()["detail"]
    assert (refused.status_code, detail["code"]) == (422, "test.invalid")
    assert where in [p["where"] for p in detail["problems"]], detail


def test_a_suite_has_a_size() -> None:
    many = [{"ask": ["Hi"], "expect": {"asks": False}}] * 40
    for given in (suite(*many, runs=10), suite() | {"about": "x" * 600_000},
                  suite() | {"cases": suite()["cases"] * 2}):
        with pytest.raises(TestsError):
            read_doc(given)


async def test_an_agent_that_is_not_there_has_no_tests(http: httpx.AsyncClient) -> None:
    refused = await http.post("/api/tests", json=suite(agent="nobody"))
    assert [p["where"] for p in refused.json()["detail"]["problems"]] == ["agent"]


async def test_the_version_in_use_beside_a_draft(http: httpx.AsyncClient) -> None:
    one = await made(http, {"ask": ["Hello"], "expect": {"contains": ["Good day"]}},
                     {"ask": ["Hello", "Hello again"], "expect": {"excludes": ["bye"]}, "critical": True}, runs=2)
    draft = await spec_of(http, prompt="Greet at night.")
    found = await ended(http, await begun(http, one["id"], {}, {"spec": draft}))
    assert (found["status"], found["done"], found["total"], found["mine"]) == ("done", 8, 8, True)
    now, then = found["sides"]
    assert (now["label"], now["source"], now["ok"], now["passed"], now["rate"]) == ("In use", "live", True, 4, 1.0)
    assert (then["source"], then["version"], then["ok"], then["failed"], then["rate"]) == ("draft", None, False, 2, 0.5)
    assert "hash" not in now
    assert (found["comparison"]["worse"], found["comparison"]["sure"]) == (["c0"], False)
    runs = found["cases"][0]["sides"][1]
    assert [(r["number"], r["outcome"], r["turns"][0]["text"]) for r in runs] == [
        (1, "failed", "Good evening."), (2, "failed", "Good evening.")]
    assert [f["ok"] for f in runs[0]["findings"]] == [False]
    assert len(found["cases"][1]["sides"][0][0]["turns"]) == 2
    assert "Greet at night" not in str(await spec_of(http)), "a test saves nothing"
    assert (await http.get(f"/api/tests/{one['id']}")).json()["last"]["id"] == found["id"]
    assert [r["id"] for r in (await http.get(f"/api/tests/{one['id']}/runs")).json()["runs"]] == [found["id"]]


async def test_nothing_is_done_and_nothing_is_left(http: httpx.AsyncClient) -> None:
    before = (await http.get("/api/runs")).json() if (await http.get("/api/runs")).status_code == 200 else None
    one = await made(http, {"ask": ["Order one"], "expect": {"approval": ["order"]}})
    found = await ended(http, await begun(http, one["id"]))
    (run,) = found["cases"][0]["sides"][0]
    assert (run["outcome"], run["would"]) == ("passed", [{"tool": "order", "args": {"book": "Emma"}, "asks": True}])
    assert SENT == []
    assert (await http.get("/api/threads?all=true")).json()["chats"] == []
    if before is not None:
        assert (await http.get("/api/runs")).json() == before


async def test_a_draft_that_can_not_be_used_is_not_tested(http: httpx.AsyncClient) -> None:
    one = await made(http)
    for wrong in ({"tools": ["nobody_has_this"]}, {"middleware": ["os:system"]}):
        draft = await spec_of(http, **wrong)
        refused = await http.post(f"/api/tests/{one['id']}/runs", json={"sides": [{"spec": draft}]})
        assert (refused.status_code, refused.json()["detail"]["code"]) == (422, "agent.invalid")
        assert refused.json()["detail"]["problems"]
    assert (await http.post(f"/api/tests/{one['id']}/runs", json={"sides": [{"version": 99}]})).status_code == 404
    assert (await http.post(f"/api/tests/{one['id']}/runs", json={"sides": []})).status_code == 422
    assert (await http.get(f"/api/tests/{one['id']}/runs")).json()["runs"] == []


async def test_one_run_at_a_time_and_it_can_be_stopped(http: httpx.AsyncClient) -> None:
    Desk.gate = asyncio.Event()
    one = await made(http)
    run = await begun(http, one["id"])
    busy = await http.post(f"/api/tests/{one['id']}/runs", json={"sides": [{}]})
    assert (busy.status_code, busy.json()["detail"]["code"]) == (409, "test.busy")
    second = await begun(http, (await made(http))["id"])
    third = await http.post(f"/api/tests/{(await made(http))['id']}/runs", json={"sides": [{}]})
    assert (third.status_code, third.json()["detail"]["code"]) == (409, "test.busy")
    stopped = (await http.post(f"/api/tests/runs/{run}/stop")).json()
    assert (stopped["status"], stopped["done"], stopped["sides"][0]["ok"]) == ("stopped", 0, None)
    await http.post(f"/api/tests/runs/{second}/stop")
    Desk.gate = None
    assert (await ended(http, await begun(http, one["id"])))["status"] == "done"
    Desk.gate = asyncio.Event()
    await begun(http, one["id"])
    assert (await http.delete(f"/api/tests/{one['id']}")).status_code == 204, "also while it runs"


async def test_a_required_suite_decides_what_is_saved(http: httpx.AsyncClient) -> None:
    one = await made(http, {"ask": ["Hello"], "expect": {"contains": ["Good evening"]}}, required=True)
    good, bad = await spec_of(http, prompt="Greet at night."), await spec_of(http, prompt="Greet by day.")
    based_on = (await http.get("/api/agents/specs/desk")).json()["version"]

    async def save(spec: dict[str, Any]) -> httpx.Response:
        return await http.put("/api/agents/specs/desk", json={"spec": spec, "based_on": based_on})

    refused = await save(good)
    assert refused.status_code == 422
    assert [p["code"] for p in refused.json()["detail"]["problems"]] == ["tests.not_passed"]
    assert (await http.post("/api/agents/specs/check", json={"name": "desk", "spec": good})).json()["ok"], (
        "a draft may still be written and tried")
    await ended(http, await begun(http, one["id"], {"spec": bad}))
    assert (await save(bad)).status_code == 422, "it ran, and failed"
    await ended(http, await begun(http, one["id"], {"spec": good}))
    assert (await save(bad)).status_code == 422, "another version passed"
    again = await http.put(f"/api/tests/{one['id']}", json={k: v for k, v in one.items() if k in suite()}
                           | {"name": "Stricter", "based_on": 1})
    assert again.status_code == 200, again.text
    assert (await save(good)).status_code == 422, "the tests changed since"
    await ended(http, await begun(http, one["id"], {"spec": good}))
    saved = await save(good)
    assert saved.status_code == 200, saved.text
    back = await http.post("/api/agents/specs/desk/rollback", json={"version": 0})
    assert back.status_code == 200, "going back is never refused"


async def test_what_ran_when_the_server_ended_is_not_running(http: httpx.AsyncClient, bench_app: FastAPI,
                                                             db: Database) -> None:
    one = await made(http)
    run = await ended(http, await begun(http, one["id"]))
    await db.do("UPDATE dezent.test_run SET status = 'running', ended_at = NULL")
    from dezent.bench.store import Store
    await Store(db).end_all("the server was started anew")
    found = (await http.get(f"/api/tests/runs/{run['id']}")).json()
    assert (found["status"], found["error"]) == ("stopped", "the server was started anew")


async def test_only_builders(app: FastAPI, client: httpx.AsyncClient, provider: FakeProvider) -> None:
    await sign_in(client, provider)
    for email, role, status in (("bo@example.org", "builder", 200), ("ul@example.org", "user", 403)):
        await client.post("/api/people", json={"email": email, "role": role})
        async with browser(app) as theirs:
            await sign_in(theirs, provider, sub=email, email=email)
            assert (await theirs.get("/api/tests")).status_code == status
            if role == "user":
                id = uuid4()
                for method, path in (("POST", "/api/tests"), ("GET", f"/api/tests/{id}"), ("PUT", f"/api/tests/{id}"),
                                     ("DELETE", f"/api/tests/{id}"), ("POST", f"/api/tests/{id}/runs"),
                                     ("GET", f"/api/tests/{id}/runs"), ("GET", f"/api/tests/runs/{id}"),
                                     ("POST", f"/api/tests/runs/{id}/stop")):
                    assert (await theirs.request(method, path, json={"sides": [{}]})).status_code == 403, path
    async with browser(app) as nobody:
        assert (await nobody.get("/api/tests")).status_code == 401
