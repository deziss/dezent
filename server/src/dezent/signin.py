"""The routes under `/auth`: to the sign-in service, back from it, and out."""

from __future__ import annotations

import base64
import hmac
import json
import logging
import secrets
from urllib.parse import urlencode

from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives.hashes import SHA256
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from fastapi import APIRouter, Request, Response
from fastapi.responses import RedirectResponse

from dezent.auth import cookie_name
from dezent.oidc import Provider, SignInError
from dezent.people import People, PeopleError
from dezent.settings import Settings

log = logging.getLogger("dezent.signin")
UNDER_WAY = "dezent_login"
"""The cookie of a sign-in that has begun."""
MINUTES_10 = 600


def local_path(given: str | None) -> str:
    """Where to go after the sign-in: a place in this app and nowhere else."""
    fine = given and given.startswith("/") and not given.startswith("//") and "\\" not in given and given.isprintable()
    return given if given and fine else "/"


def _box(key: str) -> Fernet:
    made = HKDF(algorithm=SHA256(), length=32, salt=None, info=b"dezent sign-in").derive(key.encode())
    return Fernet(base64.urlsafe_b64encode(made))


def sign_in_routes(settings: Settings, people: People, provider: Provider | None) -> APIRouter:
    router, box = APIRouter(prefix="/auth"), _box(settings.secret_key.get_secret_value())
    session = cookie_name(settings)

    def failed(why: str) -> Response:
        answer = RedirectResponse(f"/login?{urlencode({'why': why})}", 303)
        answer.delete_cookie(UNDER_WAY, path="/auth", secure=settings.https, httponly=True, samesite="lax")
        return answer

    @router.get("/about")
    async def about() -> dict[str, str]:
        return {"login": settings.login}

    @router.get("/login")
    async def login(next: str | None = None) -> Response:
        if provider is None:
            return RedirectResponse(local_path(next), 303)
        begun = {"state": secrets.token_urlsafe(32), "nonce": secrets.token_urlsafe(32),
                 "verifier": secrets.token_urlsafe(64)}
        try:
            answer = RedirectResponse(await provider.address(**begun), 303)
        except SignInError as exc:
            log.error("nobody can sign in: %s", exc)
            return failed("failed")
        sealed = box.encrypt(json.dumps({**begun, "next": local_path(next)}).encode()).decode()
        answer.set_cookie(UNDER_WAY, sealed, max_age=MINUTES_10, path="/auth", secure=settings.https, httponly=True,
                          samesite="lax")
        return answer

    @router.get("/callback")
    async def callback(request: Request, code: str = "", state: str = "") -> Response:
        if provider is None:
            return RedirectResponse("/", 303)
        try:
            begun = json.loads(box.decrypt(request.cookies.get(UNDER_WAY, ""), ttl=MINUTES_10))
        except InvalidToken:
            return failed("expired")
        if not code or not hmac.compare_digest(state.encode(), begun["state"].encode()):
            return failed("failed")
        try:
            who = await provider.identity(code=code, verifier=begun["verifier"], nonce=begun["nonce"])
            token = await people.open_session(await people.arrive(who))
        except SignInError as exc:
            log.warning("a sign-in was refused: %s", exc)
            return failed("failed")
        except PeopleError as exc:
            return failed(exc.code.removeprefix("sign_in.") if exc.code.startswith("sign_in.") else "failed")
        answer = RedirectResponse(begun["next"], 303)
        answer.delete_cookie(UNDER_WAY, path="/auth", secure=settings.https, httponly=True, samesite="lax")
        answer.set_cookie(session, token, max_age=settings.session_days * 86_400, path="/", secure=settings.https,
                          httponly=True, samesite="lax")
        return answer

    @router.post("/logout", status_code=204)
    async def logout(request: Request) -> Response:
        token = request.cookies.get(session)
        if token:
            await people.end_session(token)
        answer = Response(status_code=204)
        answer.delete_cookie(session, path="/", secure=settings.https, httponly=True, samesite="lax")
        return answer

    return router
