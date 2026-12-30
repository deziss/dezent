"""Signing in at an OpenID Connect provider: the code flow with PKCE, and a careful look at the ID token."""

from __future__ import annotations

import base64
import hashlib
import hmac
import time
from typing import Any
from urllib.parse import quote, urlencode

import httpx
import jwt
from pydantic import SecretStr

from dezent.people import Identity

ALGORITHMS = ("RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512", "EdDSA")
"""Signatures with a public key only: never `none`, nor HS*, which a client's secret could forge."""
KEPT_S = 3600.0
KEYS_AGAIN_S = 30.0
"""An unknown key has the provider's keys read again, at most this often."""
LEEWAY_S = 30


class SignInError(Exception):
    """The sign-in can't be trusted, or the provider doesn't answer. The words are for the log."""


def challenge(verifier: str) -> str:
    return base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()


class Provider:
    def __init__(self, issuer: str, client_id: str, secret: SecretStr, redirect_uri: str, *,
                 trust_email: bool = False, http: httpx.AsyncClient | None = None) -> None:
        self.issuer, self.client_id, self.secret = issuer, client_id, secret
        self.redirect_uri, self.trust_email = redirect_uri, trust_email
        self.http = http or httpx.AsyncClient(timeout=10)
        self._about: dict[str, Any] = {}
        self._about_at = 0.0
        self._keys: dict[str | None, jwt.PyJWK] = {}
        self._keys_at = 0.0

    async def close(self) -> None:
        await self.http.aclose()

    async def _json(self, request: httpx.Request) -> dict[str, Any]:
        try:
            answer = await self.http.send(request)
            answer.raise_for_status()
            found = answer.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise SignInError(f"{request.url.copy_with(query=None)}: {exc.__class__.__name__}") from exc
        if not isinstance(found, dict):
            raise SignInError(f"{request.url.copy_with(query=None)} answered with no object")
        return found

    async def about(self) -> dict[str, Any]:
        """What the provider says of itself."""
        if not self._about or time.monotonic() - self._about_at > KEPT_S:
            found = await self._json(self.http.build_request(
                "GET", f"{self.issuer.rstrip('/')}/.well-known/openid-configuration"))
            if found.get("issuer") != self.issuer:
                raise SignInError(f"the provider calls itself {found.get('issuer')!r}; DEZENT_OIDC_ISSUER must be the "
                                  "same to the letter")
            if not all(isinstance(found.get(k), str) for k in ("authorization_endpoint", "token_endpoint", "jwks_uri")):
                raise SignInError("the provider names no address to sign in at")
            self._about, self._about_at = found, time.monotonic()
        return self._about

    async def address(self, *, state: str, nonce: str, verifier: str) -> str:
        """Where the person signs in."""
        at = str((await self.about())["authorization_endpoint"])
        return f"{at}{'&' if '?' in at else '?'}" + urlencode({
            "response_type": "code", "client_id": self.client_id, "redirect_uri": self.redirect_uri,
            "scope": "openid email profile", "state": state, "nonce": nonce,
            "code_challenge": challenge(verifier), "code_challenge_method": "S256"})

    async def identity(self, *, code: str, verifier: str, nonce: str) -> Identity:
        """Who signed in, once everything about it holds."""
        about = await self.about()
        form = {"grant_type": "authorization_code", "code": code, "redirect_uri": self.redirect_uri,
                "code_verifier": verifier}
        secret, headers = self.secret.get_secret_value(), {"Accept": "application/json"}
        if "client_secret_basic" in about.get("token_endpoint_auth_methods_supported", ["client_secret_basic"]):
            both = f"{quote(self.client_id, safe='')}:{quote(secret, safe='')}"
            headers["Authorization"] = f"Basic {base64.b64encode(both.encode()).decode()}"
        else:
            form |= {"client_id": self.client_id, "client_secret": secret}
        given = await self._json(self.http.build_request("POST", about["token_endpoint"], data=form, headers=headers))
        claims = await self._claims(given.get("id_token"), nonce)
        if not claims.get("email"):
            claims = {**await self._more(about, given.get("access_token"), claims["sub"]), **claims}
        email, verified = claims.get("email"), claims.get("email_verified")
        if not isinstance(email, str) or not email:
            raise SignInError("the provider tells no email address")
        if not (verified in (True, "true") or (verified is None and self.trust_email)):
            raise SignInError("the provider has not verified the email address")
        name = claims.get("name")
        return Identity(issuer=self.issuer, subject=claims["sub"], email=email,
                        name=name[:200] if isinstance(name, str) and name else None)

    async def _more(self, about: dict[str, Any], token: object, subject: str) -> dict[str, Any]:
        """What the provider tells of the person beside the token."""
        if not isinstance(token, str) or not isinstance(about.get("userinfo_endpoint"), str):
            return {}
        found = await self._json(self.http.build_request("GET", about["userinfo_endpoint"],
                                                         headers={"Authorization": f"Bearer {token}"}))
        if found.get("sub") != subject:
            raise SignInError("the provider answered about somebody else")
        return found

    async def _key(self, kid: str | None) -> jwt.PyJWK:
        age = time.monotonic() - self._keys_at
        if not self._keys or age > KEPT_S or (kid not in self._keys and age > KEYS_AGAIN_S):
            found = await self._json(self.http.build_request("GET", (await self.about())["jwks_uri"]))
            keys: dict[str | None, jwt.PyJWK] = {}
            for one in found.get("keys", []):
                if one.get("use", "sig") == "sig" and one.get("kty") != "oct":
                    try:
                        keys[one.get("kid")] = jwt.PyJWK(one)
                    except jwt.PyJWTError:
                        continue  # a kind of key we don't know
            self._keys, self._keys_at = keys, time.monotonic()
        if kid is None and len(self._keys) == 1:
            return next(iter(self._keys.values()))
        if kid not in self._keys:
            raise SignInError("the token is signed with a key the provider doesn't have")
        return self._keys[kid]

    async def _claims(self, token: object, nonce: str) -> dict[str, Any]:
        if not isinstance(token, str):
            raise SignInError("the provider gave no ID token")
        try:
            key = await self._key(jwt.get_unverified_header(token).get("kid"))
            claims: dict[str, Any] = jwt.decode(
                token, key, algorithms=[a for a in ALGORITHMS if a == key.algorithm_name], audience=self.client_id,
                issuer=self.issuer, leeway=LEEWAY_S, options={"require": ["exp", "iat", "aud", "iss", "sub"]})
        except jwt.PyJWTError as exc:
            raise SignInError(f"the ID token does not hold: {exc}") from exc
        if not hmac.compare_digest(str(claims.get("nonce", "")).encode(), nonce.encode()):
            raise SignInError("the ID token belongs to another sign-in")
        several = isinstance(claims["aud"], list) and len(claims["aud"]) > 1
        if (several or "azp" in claims) and claims.get("azp") != self.client_id:
            raise SignInError("the ID token was made for another app")
        return claims
