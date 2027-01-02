"""Jobs of any agent, and the webhooks that wake them as GitHub, Grafana and curl call."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import secrets
from collections.abc import AsyncIterator, Iterator
from typing import Any
from urllib.parse import urlsplit

import httpx
import psycopg
import pytest
from fastapi import FastAPI
from keystone.testing.serving import running
from psycopg import sql

from conftest import KEY, SERVER, browser, calling_model, settings_for
from dezent.asgi import create
from dezent.database import Database
from dezent.jobs import meets, without_links

FAILED = {"action": "completed", "workflow_run": {"name": "CI", "conclusion": "failure", "id": 7,
                                                  "html_url": "https://example.org/run/7",
                                                  "jobs_url": "https://api.example.org/jobs"}}


@pytest.fixture(scope="module")
def database_url() -> Iterator[str]:
    """Its own: the other tests' apps would take jobs due in theirs, and no model answers them."""
    name = f"dezent_jobs_{secrets.token_hex(6)}"
    with psycopg.connect(SERVER, autocommit=True) as conn, pytest.MonkeyPatch.context() as env:
        conn.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
        url = urlsplit(SERVER)._replace(path=f"/{name}").geturl()
        env.setenv("DEZENT_DATABASE_URL", url)
        env.setenv("DEZENT_SECRET_KEY", KEY)
        yield url
        conn.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(name)))


@pytest.fixture(scope="module")
async def studio(database_url: str) -> AsyncIterator[FastAPI]:
    async with running(calling_model("no_such_tool")) as url:
        with pytest.MonkeyPatch.context() as env:
            env.setenv("DEZENT_MODEL_BASE_URL", f"{url}/v1")
            env.setenv("DEZENT_MODEL_API_KEY", "none")
            made = create(settings_for(database_url, login="dev"))
            async with made.router.lifespan_context(made):
                yield made


@pytest.fixture
async def http(studio: FastAPI, db: Database) -> AsyncIterator[httpx.AsyncClient]:
    async with browser(studio) as client:
        yield client
        for job in (await client.get("/api/standing")).json()["standing"]:
            await client.delete(f"/api/standing/{job['id']}")


async def a_job(http: httpx.AsyncClient, trigger: dict[str, Any], **given: Any) -> dict[str, Any]:
    made = await http.post("/api/standing", json={
        "name": "CI", "goal": "Say what failed.", "trigger": trigger, "tell": "always", **given})
    assert made.status_code == 201, made.text
    job: dict[str, Any] = made.json()
    return job


async def a_hook(http: httpx.AsyncClient) -> tuple[str, str, str]:
    job = await a_job(http, {"kind": "webhook"})
    hook = (await http.get(f"/api/standing/{job['id']}/hook")).json()
    return job["id"], f"/api{hook['path']}", hook["secret"]


def github(secret: str, body: bytes, event: str = "workflow_run", delivery: str = "d-1") -> dict[str, str]:
    return {"x-github-event": event, "x-github-delivery": delivery,
            "x-hub-signature-256": "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()}


async def runs_of(http: httpx.AsyncClient, id: str, n: int) -> list[dict[str, Any]]:
    for _ in range(300):
        runs: list[dict[str, Any]] = (await http.get(f"/api/standing/{id}/runs")).json()["runs"]
        if len(runs) >= n and all(r["ended_at"] for r in runs):
            return runs
        await asyncio.sleep(0.1)
    raise AssertionError(f"no {n} ended runs: {runs}")


async def test_an_agent_made_in_the_browser_can_have_a_job(http: httpx.AsyncClient) -> None:
    saved = await http.put("/api/agents/specs/night_watch", json={
        "spec": {"kind": "worker", "description": "Watches.", "prompt": "You watch.", "tools": ["query"]},
        "based_on": 0})
    assert saved.status_code == 200, saved.text
    job = await a_job(http, {"kind": "schedule", "schedule": {"every": "week", "on": ["monday"], "at": ["08:30"],
                                                              "timezone": "Asia/Kolkata"}}, entry="night_watch")
    assert (job["entry"], job["state"]) == ("night_watch", "on")
    assert job["next_at"]
    assert (await http.post(f"/api/standing/{job['id']}/run")).status_code == 202
    [run] = await runs_of(http, job["id"], 1)
    assert run["outcome"] == "finished"


async def test_github_wakes_a_job_once_for_each_delivery(http: httpx.AsyncClient) -> None:
    id, path, secret = await a_hook(http)
    body = json.dumps(FAILED).encode()
    ping = await http.post(path, content=b"{}", headers=github(secret, b"{}", "ping"))
    assert (ping.status_code, ping.json()["accepted"]) == (202, False)
    for _ in range(2):
        assert (await http.post(path, content=body, headers=github(secret, body))).json() == {"accepted": True}
    [run] = await runs_of(http, id, 1)
    assert run["cause"]["kind"] == "webhook"
    await asyncio.sleep(0.3)
    assert len(await runs_of(http, id, 1)) == 1


async def test_what_does_not_meet_the_address_wakes_nobody(http: httpx.AsyncClient) -> None:
    id, path, secret = await a_hook(http)
    bearer = {"authorization": f"Bearer {secret}"}
    only = {"if": "workflow_run.conclusion=success"}
    assert (await http.post(path, params=only, json=FAILED, headers=bearer)).json()["accepted"] is False
    assert (await http.get(f"/api/standing/{id}/runs")).json()["runs"] == []
    only = {"if": "workflow_run.conclusion=failure,timed_out"}
    assert (await http.post(path, params=only, json=FAILED, headers=bearer)).json()["accepted"] is True
    await runs_of(http, id, 1)


async def test_without_the_secret_nothing_is_said(http: httpx.AsyncClient) -> None:
    id, path, secret = await a_hook(http)
    body = json.dumps(FAILED).encode()
    wrong = [{}, {"authorization": "Bearer whsec_wrong"}, {"authorization": f"Basic {secret}"},
             {"x-gitlab-token": "x"}, github("whsec_wrong", body), github(secret, b"other"),
             {"webhook-id": "1", "webhook-timestamp": "1", "webhook-signature": "v1,x"}]
    for headers in wrong:
        refused = await http.post(path, content=body, headers=headers)
        assert refused.status_code == 401, headers
    nobody = await http.post("/api/hooks/no-such-job", content=body, headers={"authorization": f"Bearer {secret}"})
    assert nobody.status_code == 401
    assert nobody.json() == (await http.post(path, content=body)).json()
    assert (await http.post(path, content=b"x" * 70_000, headers={"authorization": f"Bearer {secret}"})
            ).status_code == 413
    await http.post(f"/api/standing/{id}/pause")
    paused = await http.post(path, content=body, headers={"x-gitlab-token": secret})
    assert paused.status_code == 409
    renewed = (await http.post(f"/api/standing/{id}/hook")).json()["secret"]
    assert renewed != secret
    assert (await http.post(path, content=body, headers={"x-gitlab-token": secret})).status_code == 401


def test_conditions_and_what_is_kept_of_a_call() -> None:
    sent = {"a": {"b": "x", "on": True, "n": 3}}
    assert meets(sent, [])
    assert meets(sent, ["a.b=x", "a.on=true", "a.n=3"])
    assert not meets(sent, ["a.b=x", "a.c=y"])
    assert not meets(None, ["a=1"])
    kept = without_links({"jobs": [FAILED["workflow_run"]]})
    assert kept == {"jobs": [{"name": "CI", "conclusion": "failure", "id": 7, "html_url": "https://example.org/run/7"}]}


async def test_the_morning_brief_is_there(http: httpx.AsyncClient) -> None:
    assert (await http.get("/api/brief")).json()["on"] is False
    on = await http.patch("/api/brief", json={"at": "07:30", "every": "workday"})
    assert (on.status_code, on.json()["on"]) == (200, True)
    assert (await http.delete("/api/brief")).status_code == 200
