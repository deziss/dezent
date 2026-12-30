from __future__ import annotations

from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from pydantic import ValidationError

from conftest import URL, FakeProvider, settings_for, sign_in

EVIL = "https://evil.example"
OIDC = {"oidc_issuer": "https://id.example", "oidc_client_id": "a", "oidc_client_secret": "b"}


async def test_other_pages_change_nothing(client: httpx.AsyncClient, provider: FakeProvider) -> None:
    await sign_in(client, provider)
    body = {"email": "a@b.org", "role": "admin"}
    for headers in ({"Origin": EVIL}, {"Origin": "null"}, {"Origin": "http://localhost:7401"}):
        answer = await client.post("/api/people", json=body, headers=headers)
        assert answer.status_code == 403
        assert answer.json()["detail"]["code"] == "auth.other_page"
    del client.headers["origin"]
    for headers in ({"Sec-Fetch-Site": "cross-site"}, {"Sec-Fetch-Site": "same-site"}, {}):
        assert (await client.post("/api/people", json=body, headers=headers)).status_code == 403
        assert (await client.post("/auth/logout", headers=headers)).status_code == 403
    assert (await client.post("/api/people", json=body, headers={"Sec-Fetch-Site": "same-origin"})).status_code == 201


async def test_a_session_is_seen_behind_a_malformed_cookie(client: httpx.AsyncClient, provider: FakeProvider) -> None:
    await sign_in(client, provider)
    token = client.cookies["dezent"]
    client.cookies.clear()
    del client.headers["origin"]
    cookie = {"Cookie": f'a b="x; dezent={token}'}
    assert (await client.get("/api/me", headers=cookie)).status_code == 200
    assert (await client.post("/auth/logout", headers=cookie)).status_code == 403


async def test_a_program_without_a_session_reaches_the_hooks(client: httpx.AsyncClient) -> None:
    del client.headers["origin"]
    answer = await client.post("/api/hooks/none", json={})
    assert answer.status_code != 403


async def _socket(app: FastAPI, origin: str | None, host: str = "localhost:7400") -> list[dict[str, Any]]:
    sent: list[dict[str, Any]] = []
    headers = [(b"host", host.encode())] + ([(b"origin", origin.encode())] if origin else [])

    async def receive() -> dict[str, Any]:
        return {"type": "websocket.connect"}

    async def send(message: Any) -> None:
        sent.append(message)

    await app({"type": "websocket", "path": "/api/nothing", "raw_path": b"/api/nothing", "root_path": "",
               "query_string": b"", "headers": headers, "scheme": "ws", "subprotocols": []}, receive, send)
    return sent


async def test_other_pages_open_no_socket(app: FastAPI, dev_app: FastAPI) -> None:
    for one in (app, dev_app):
        assert await _socket(one, EVIL) == [{"type": "websocket.close", "code": 1008}]
        assert (await _socket(one, URL))[0].get("code") != 1008  # let through, and there is nothing at that address


async def test_dev_answers_only_under_this_machines_name(dev: httpx.AsyncClient) -> None:
    assert (await dev.get("/api/me")).json()["login"] == "dev"
    for host in ("evil.example", "evil.example:7400", "localhost.evil.example", "10.0.0.4:7400"):
        for path in ("/api/me", "/auth/about"):
            assert (await dev.get(path, headers={"Host": host})).status_code == 403
    for host in ("localhost:7400", "127.0.0.1:7400", "[::1]:7400"):
        assert (await dev.get("/api/me", headers={"Host": host})).status_code == 200
    assert (await dev.post("/api/people", json={"email": "a@b"}, headers={"Origin": EVIL})).status_code == 403


async def test_dev_needs_no_sign_in(dev: httpx.AsyncClient) -> None:
    assert (await dev.get("/auth/about")).json() == {"login": "dev"}
    assert (await dev.get("/auth/login", params={"next": "/runs"})).headers["location"] == "/runs"
    assert (await dev.get("/api/capabilities")).status_code == 200


async def test_the_web_app(client: httpx.AsyncClient) -> None:
    for path in ("/", "/agents/assistant", "/login?why=failed"):
        page = await client.get(path)
        assert "<title>Dezent" in page.text
        assert page.headers["cache-control"] == "no-cache"
        assert "script-src 'self';" in page.headers["content-security-policy"]
    assert "immutable" in (await client.get("/assets/app-1a2b.js")).headers["cache-control"]
    for path in ("/assets/gone.js", "/api/nothing", "/auth/nothing"):
        gone = await client.get(path)
        assert gone.status_code == 404, path
        assert set(gone.json()["detail"]) == {"code", "reason", "fix"}
    for path in ("/%2e%2e/outside.txt", "/..%2foutside.txt", "/assets/..%2f..%2foutside.txt", "/%00"):
        assert "not for the web" not in (await client.get(path)).text


@pytest.mark.parametrize("given", [
    pytest.param({"login": "dev", "host": "0.0.0.0"}, id="dev for the network"),
    pytest.param({"login": "dev", "url": "https://dezent.example"}, id="dev under a public name"),
    pytest.param({}, id="no provider"),
    pytest.param({**OIDC, "url": "http://dezent.example"}, id="http in public"),
    pytest.param({**OIDC, "oidc_issuer": "http://id.example"}, id="issuer over http"),
    pytest.param({**OIDC, "url": "https://dezent.example/sub"}, id="no origin"),
    pytest.param({**OIDC, "secret_key": "short"}, id="short key"),
])
def test_unsafe_settings_do_not_start(given: dict[str, Any]) -> None:
    with pytest.raises(ValidationError) as refused:
        settings_for("postgresql://x", **given)
    assert "short" not in str(refused.value)


def test_a_missing_web_app_is_told(database_url: str, tmp_path: Path) -> None:
    from dezent.asgi import create

    with pytest.raises(FileNotFoundError, match="npm run build"):
        create(settings_for(database_url, login="dev", web=tmp_path))


async def test_whether_it_is_up_names_no_agents(client: httpx.AsyncClient) -> None:
    answer = await client.get("/api/health")
    assert (answer.status_code, answer.json()) == (200, {"status": "ok"})
