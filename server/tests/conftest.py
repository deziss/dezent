"""A database of its own for each run, a sign-in service that signs real tokens, and the whole app over both."""

from __future__ import annotations

import json
import os
import secrets
import time
from collections.abc import AsyncIterator, Callable, Iterator
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import httpx
import jwt
import psycopg
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import FastAPI, Form, Request
from fastapi.responses import StreamingResponse
from keystone.testing.serving import running
from psycopg import sql

from dezent.asgi import create
from dezent.database import Database
from dezent.oidc import challenge
from dezent.settings import Settings

SERVER = os.environ.get("DEZENT_TEST_DATABASE_URL", "postgresql://dezent:dezent@127.0.0.1:7432/dezent")
STUDIO = Path(__file__).parents[2] / "studio"
URL = "http://localhost:7400"
CLIENT, SECRET = "dezent-client", "s3cret/with:signs"
KEY = "k" * 40
ADMIN = "boss@example.org"


@pytest.fixture(scope="session")
def database_url() -> Iterator[str]:
    name = f"dezent_test_{secrets.token_hex(6)}"
    with psycopg.connect(SERVER, autocommit=True) as conn:
        conn.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
        url = urlsplit(SERVER)._replace(path=f"/{name}").geturl()
        os.environ["DEZENT_DATABASE_URL"] = url  # the studio's keystone.yaml reads both there
        os.environ["DEZENT_SECRET_KEY"] = KEY
        yield url
        conn.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(name)))


def rsa_key() -> rsa.RSAPrivateKey:
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


@dataclass
class FakeProvider:
    """What a test changes here, the next sign-in gets."""

    url: str = ""
    keys: dict[str, rsa.RSAPrivateKey] = field(default_factory=lambda: {"k1": rsa_key()})
    claims: dict[str, Any] = field(default_factory=dict)
    more: dict[str, Any] | None = None
    sign: Callable[[dict[str, Any]], str] | None = None
    begun: dict[str, dict[str, str]] = field(default_factory=dict)

    def reset(self) -> None:
        self.claims, self.more, self.sign = {}, None, None
        self.begun.clear()

    def signed(self, claims: dict[str, Any], kid: str = "k1", key: rsa.RSAPrivateKey | None = None) -> str:
        return jwt.encode(claims, key or self.keys[kid], algorithm="RS256", headers={"kid": kid})

    def app(self) -> FastAPI:
        app = FastAPI()

        @app.get("/.well-known/openid-configuration")
        async def about() -> dict[str, str]:
            return {"issuer": self.url, "authorization_endpoint": f"{self.url}/authorize",
                    "token_endpoint": f"{self.url}/token", "jwks_uri": f"{self.url}/keys",
                    "userinfo_endpoint": f"{self.url}/userinfo"}

        @app.get("/keys")
        async def keys() -> dict[str, Any]:
            return {"keys": [jwt.algorithms.RSAAlgorithm.to_jwk(k.public_key(), as_dict=True)
                             | {"kid": kid, "use": "sig", "alg": "RS256"} for kid, k in self.keys.items()]}

        @app.post("/token")
        async def token(request: Request, code: str = Form(), code_verifier: str = Form(),
                        redirect_uri: str = Form()) -> dict[str, str]:
            begun = self.begun.pop(code)
            assert challenge(code_verifier) == begun["code_challenge"]
            assert redirect_uri == begun["redirect_uri"] == f"{URL}/auth/callback"
            given = httpx.BasicAuth("dezent-client", "s3cret%2Fwith%3Asigns")
            expected = next(given.auth_flow(httpx.Request("GET", self.url))).headers["Authorization"]
            assert request.headers["authorization"] == expected
            now = int(time.time())
            claims = {"iss": self.url, "aud": CLIENT, "sub": "sub-boss", "iat": now, "exp": now + 300,
                      "nonce": begun["nonce"], "email": ADMIN, "email_verified": True, "name": "The Boss"}
            claims = {k: v for k, v in (claims | self.claims).items() if v is not None}
            return {"id_token": (self.sign or self.signed)(claims), "access_token": "at", "token_type": "Bearer"}

        @app.get("/userinfo")
        async def userinfo() -> dict[str, Any]:
            return self.more or {}

        return app


@pytest.fixture(scope="session")
async def _provider() -> AsyncIterator[FakeProvider]:
    fake = FakeProvider()
    async with running(fake.app()) as url:
        fake.url = url
        yield fake


@pytest.fixture
def provider(_provider: FakeProvider) -> FakeProvider:
    _provider.reset()
    return _provider


def settings_for(database_url: str, **given: Any) -> Settings:
    return Settings(**{"url": URL, "database_url": database_url, "secret_key": KEY, "studio": STUDIO,
                       "admin_emails": ADMIN, **given})


def calling_model(tool: str, arguments: dict[str, Any] | None = None) -> FastAPI:
    """A model server: it calls one tool once in a chat, then repeats what it said."""
    app = FastAPI()

    @app.post("/v1/chat/completions")
    async def complete(request: Request) -> Any:
        asked = await request.json()
        messages = asked["messages"]
        results = [str(m["content"]) for m in messages if m["role"] == "tool"]
        offered = [t["function"]["name"] for t in asked.get("tools", [])]
        named = next((name for name in offered if tool in name), None)
        message: dict[str, Any] = {"role": "assistant", "content": f"The tool said: {results[-1] if results else '-'}"}
        reason = "stop"
        if named and not results:
            function = {"name": named, "arguments": json.dumps(arguments or {})}
            called = {"index": 0, "id": f"call_{uuid4().hex}", "type": "function", "function": function}
            message = {"role": "assistant", "content": None, "tool_calls": [called]}
            reason = "tool_calls"
        head = {"id": "x", "created": 1, "model": asked["model"]}
        usage = {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15}
        if not asked.get("stream"):
            return {**head, "object": "chat.completion", "usage": usage,
                    "choices": [{"index": 0, "message": message, "finish_reason": reason}]}

        def lines() -> Iterator[str]:
            chunk = {**head, "object": "chat.completion.chunk"}
            for delta, end in ((message, None), ({}, reason)):
                choice = {"index": 0, "delta": delta, "finish_reason": end}
                yield f"data: {json.dumps({**chunk, 'choices': [choice]})}\n\n"
            yield f"data: {json.dumps({**chunk, 'choices': [], 'usage': usage})}\n\ndata: [DONE]\n\n"

        return StreamingResponse(lines(), media_type="text/event-stream")

    return app


@pytest.fixture(scope="session")
def web_folder(tmp_path_factory: pytest.TempPathFactory) -> Path:
    folder = tmp_path_factory.mktemp("web")
    (folder / "assets").mkdir()
    (folder / "index.html").write_text("<!doctype html><title>Dezent</title>")
    (folder / "assets" / "app-1a2b.js").write_text("1")
    (folder.parent / "outside.txt").write_text("not for the web")
    return folder


@pytest.fixture(scope="session")
async def app(database_url: str, _provider: FakeProvider, web_folder: Path) -> AsyncIterator[FastAPI]:
    made = create(settings_for(database_url, oidc_issuer=_provider.url, oidc_client_id=CLIENT,
                               oidc_client_secret=SECRET, web=web_folder))
    async with made.router.lifespan_context(made):
        yield made


@pytest.fixture(scope="session")
async def dev_app(database_url: str) -> AsyncIterator[FastAPI]:
    made = create(settings_for(database_url, login="dev"))
    async with made.router.lifespan_context(made):
        yield made


@pytest.fixture
async def db(database_url: str) -> AsyncIterator[Database]:
    found = Database(database_url)
    await found.open()
    await found.do("TRUNCATE dezent.person CASCADE")
    yield found
    await found.close()


@asynccontextmanager
async def browser(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    """Keeps cookies and names its origin, as a browser does."""
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app), base_url=URL, headers={"Origin": URL}) as client:
        yield client


@pytest.fixture
async def client(app: FastAPI, db: Database) -> AsyncIterator[httpx.AsyncClient]:
    async with browser(app) as made:
        yield made


@pytest.fixture
async def dev(dev_app: FastAPI, db: Database) -> AsyncIterator[httpx.AsyncClient]:
    async with browser(dev_app) as made:
        yield made


async def begin(client: httpx.AsyncClient, provider: FakeProvider, next: str = "/") -> dict[str, str]:
    """To the provider and through it; what comes back to Dezent."""
    answer = await client.get("/auth/login", params={"next": next})
    assert answer.status_code == 303
    asked = {k: v[0] for k, v in parse_qs(urlsplit(answer.headers["location"]).query).items()}
    code = secrets.token_hex(8)
    provider.begun[code] = asked
    return {"code": code, "state": asked["state"]}


async def sign_in(client: httpx.AsyncClient, provider: FakeProvider, next: str = "/", **claims: Any) -> str:
    """Where it ends."""
    provider.claims = {**provider.claims, **claims}
    answer = await client.get("/auth/callback", params=await begin(client, provider, next))
    assert answer.status_code == 303
    return str(answer.headers["location"])
