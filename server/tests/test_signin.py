from __future__ import annotations

import base64
import hmac
import json
import time
from typing import Any

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from fastapi import FastAPI

from conftest import ADMIN, CLIENT, FakeProvider, begin, browser, rsa_key, sign_in
from dezent.database import Database
from dezent.signin import local_path

FAILED = "/login?why=failed"


async def test_a_sign_in_ends_where_it_began(client: httpx.AsyncClient, provider: FakeProvider) -> None:
    assert (await client.get("/api/me")).status_code == 401
    assert await sign_in(client, provider, "/runs?day=1") == "/runs?day=1"
    me = (await client.get("/api/me")).json()
    assert me.pop("id")
    assert me == {"email": ADMIN, "name": "The Boss", "role": "admin", "login": "oidc"}


async def test_cookies_are_kept_from_scripts_and_the_token_from_the_database(
        client: httpx.AsyncClient, provider: FakeProvider, db: Database) -> None:
    back = await begin(client, provider)
    answer = await client.get("/auth/callback", params=back)
    given = next(c for c in answer.headers.get_list("set-cookie") if c.startswith("dezent="))
    assert "HttpOnly" in given
    assert "SameSite=lax" in given
    [row] = await db.rows("SELECT token_hash FROM dezent.session")
    assert client.cookies["dezent"].encode() not in bytes(row["token_hash"])


async def test_signing_out_ends_the_session_itself(client: httpx.AsyncClient, provider: FakeProvider) -> None:
    await sign_in(client, provider)
    token = client.cookies["dezent"]
    assert (await client.post("/auth/logout")).status_code == 204
    client.cookies.set("dezent", token, domain="localhost.local")
    assert (await client.get("/api/me", headers={"Cookie": f"dezent={token}"})).status_code == 401


async def test_a_session_ends_in_time(client: httpx.AsyncClient, provider: FakeProvider, db: Database) -> None:
    await sign_in(client, provider)
    await db.do("UPDATE dezent.session SET expires_at = now() - interval '1 second'")
    answer = await client.get("/api/me")
    assert answer.status_code == 401
    assert answer.json()["detail"]["code"] == "auth.signed_out"


@pytest.mark.parametrize(("claims", "why"), [
    pytest.param({"exp": int(time.time()) - 600, "iat": int(time.time()) - 900}, "expired", id="expired"),
    pytest.param({"exp": None}, "exp", id="never expires"),
    pytest.param({"aud": "another-app"}, "udience", id="wrong audience"),
    pytest.param({"aud": [CLIENT, "another-app"]}, "another app", id="several audiences, no azp"),
    pytest.param({"azp": "another-app"}, "another app", id="made for another app"),
    pytest.param({"iss": "https://elsewhere.example"}, "ssuer", id="wrong issuer"),
    pytest.param({"nonce": "of-another-sign-in"}, "another sign-in", id="wrong nonce"),
    pytest.param({"nonce": None}, "another sign-in", id="no nonce"),
    pytest.param({"email_verified": False}, "not verified", id="unverified email"),
    pytest.param({"email_verified": None}, "not verified", id="nothing said of the email"),
    pytest.param({"sub": None}, "sub", id="no subject"),
])
async def test_a_token_that_does_not_hold_is_refused(client: httpx.AsyncClient, provider: FakeProvider,
                                                     claims: dict[str, Any], why: str,
                                                     caplog: pytest.LogCaptureFixture) -> None:
    assert await sign_in(client, provider, **claims) == FAILED
    assert why in caplog.messages[-1]
    assert (await client.get("/api/me")).status_code == 401


def hs256(claims: dict[str, Any], secret: bytes) -> str:
    """By hand: PyJWT itself won't take a public key for a secret."""
    parts = [json.dumps(p).encode() for p in ({"alg": "HS256", "kid": "k1"}, claims)]
    said = b".".join(base64.urlsafe_b64encode(p).rstrip(b"=") for p in parts)
    seal = base64.urlsafe_b64encode(hmac.digest(secret, said, "sha256")).rstrip(b"=")
    return (said + b"." + seal).decode()


async def test_forged_tokens_are_refused(client: httpx.AsyncClient, provider: FakeProvider,
                                         caplog: pytest.LogCaptureFixture) -> None:
    public = provider.keys["k1"].public_key().public_bytes(Encoding.PEM, PublicFormat.SubjectPublicKeyInfo)
    forgeries = {
        "another key under a known name": (lambda c: provider.signed(c, key=rsa_key()), "Signature verification"),
        "a key nobody knows": (lambda c: provider.signed(c, kid="k9", key=rsa_key()), "doesn't have"),
        "no signature": (lambda c: jwt.encode(c, None, algorithm="none", headers={"kid": "k1"}), "alg"),
        "the public key as a secret": (lambda c: hs256(c, public), "alg"),
        "no token at all": (lambda c: "rubbish", "segments"),
    }
    for name, (sign, why) in forgeries.items():
        provider.sign = sign
        assert await sign_in(client, provider) == FAILED, name
        assert why in caplog.messages[-1], name


async def test_a_new_key_of_the_provider_is_found(app: FastAPI, client: httpx.AsyncClient, provider: FakeProvider,
                                                  monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("dezent.oidc.KEYS_AGAIN_S", 0)
    provider.keys["k2"] = rsa_key()
    provider.sign = lambda c: provider.signed(c, kid="k2")
    assert await sign_in(client, provider) == "/"


async def test_the_address_may_come_from_userinfo(client: httpx.AsyncClient, provider: FakeProvider) -> None:
    provider.claims = {"email": None, "email_verified": None}
    provider.more = {"sub": "somebody-else", "email": ADMIN, "email_verified": True}
    assert await sign_in(client, provider) == FAILED
    provider.more["sub"] = "sub-boss"
    assert await sign_in(client, provider) == "/"


async def test_who_was_not_invited_stays_out(client: httpx.AsyncClient, provider: FakeProvider, db: Database) -> None:
    assert await sign_in(client, provider, email="x@example.org", sub="x") == "/login?why=not_invited"
    assert await db.rows("SELECT 1 FROM dezent.person") == []


async def test_an_address_belongs_to_the_first_account(app: FastAPI, client: httpx.AsyncClient,
                                                       provider: FakeProvider) -> None:
    assert await sign_in(client, provider) == "/"
    async with browser(app) as other:
        assert await sign_in(other, provider, sub="another") == "/login?why=other_account"
        # and the account counts, not the address it has today
        assert await sign_in(other, provider, sub="sub-boss", email="new@example.org") == "/"
        assert (await other.get("/api/me")).json()["email"] == ADMIN


async def test_a_sign_in_that_is_not_ours(app: FastAPI, client: httpx.AsyncClient, provider: FakeProvider) -> None:
    back = await begin(client, provider)
    async with browser(app) as victim:  # somebody is sent another person's way back
        assert (await victim.get("/auth/callback", params=back)).headers["location"] == "/login?why=expired"
        await begin(victim, provider)
        assert (await victim.get("/auth/callback", params=back)).headers["location"] == FAILED
    denied = await client.get("/auth/callback", params={"error": "access_denied", "state": back["state"]})
    assert denied.headers["location"] == FAILED


@pytest.mark.parametrize("next", ["https://evil.example", "//evil.example", "/\\evil.example", "/\t/evil.example",
                                  "javascript:alert(1)", "evil", "", "/a\r\nSet-Cookie: x=1"])
async def test_the_way_back_stays_here(client: httpx.AsyncClient, provider: FakeProvider, next: str) -> None:
    assert local_path(next) == "/"
    assert await sign_in(client, provider, next) == "/"
