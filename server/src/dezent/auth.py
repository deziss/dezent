"""Who is asking, for keystone and for Dezent's own routes; and the refusal of what other pages send."""

from __future__ import annotations

from urllib.parse import urlsplit
from uuid import UUID

from fastapi import Request
from keystone.core.principal import Principal
from keystone.server.errors import Refused
from starlette.datastructures import Headers
from starlette.requests import cookie_parser
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from dezent.people import Member, People
from dezent.settings import Settings, is_local

SAFE = frozenset({"GET", "HEAD", "OPTIONS"})


def cookie_name(settings: Settings) -> str:
    """With https, a name that browsers keep only for this very host."""
    return "__Host-dezent" if settings.https else "dezent"


def principal_of(member: Member) -> Principal:
    return Principal(user_id=str(member.id), name=member.name or member.email, roles=member.roles, channel="web")


class DezentAuth:
    """keystone's auth provider. The role is read anew with each request, so a change counts at once."""

    def __init__(self, settings: Settings, people: People) -> None:
        self.settings, self.people = settings, people
        self.cookie = cookie_name(settings)

    async def member(self, request: Request) -> Member:
        if self.settings.login == "dev":
            return await self.people.dev()
        token = request.cookies.get(self.cookie)
        member = await self.people.of_session(token) if token else None
        if member is None:
            raise Refused(401, "auth.signed_out", "you are not signed in", fix="sign in at /auth/login")
        return member

    async def principal(self, request: Request) -> Principal:
        return principal_of(await self.member(request))

    async def again(self, person: Principal) -> Principal | None:
        """The person of work that goes on without them; None once they were put out."""
        try:
            member = await self.people.one(UUID(person.user_id))
        except ValueError:
            return None
        return principal_of(member) if member is not None and member.active else None


class SameOrigin:
    """ASGI middleware. A browser sends our cookie along with what other pages ask for, so a request that changes
    something, or opens a socket, must come from our own page. With `login: dev` there is no cookie to tell anybody
    apart: then the name the server is asked under must be this machine's too, or a page could give our address a name
    of its own (DNS rebinding)."""

    def __init__(self, app: ASGIApp, *, settings: Settings) -> None:
        self.app, self.origin = app, settings.url
        self.dev, self.cookie = settings.login == "dev", cookie_name(settings)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] in ("http", "websocket"):
            why = self._wrong(scope)
            if why is not None:
                if scope["type"] == "websocket":
                    await send({"type": "websocket.close", "code": 1008})
                    return
                await JSONResponse({"detail": {"code": "auth.other_page", "reason": why, "fix": None}}, 403)(
                    scope, receive, send)
                return
        await self.app(scope, receive, send)

    def _wrong(self, scope: Scope) -> str | None:
        headers = Headers(scope=scope)
        if self.dev and not is_local(urlsplit(f"//{headers.get('host', '')}").hostname or ""):
            return "DEZENT_LOGIN=dev answers only under this machine's own name"
        if scope["type"] == "http" and scope["method"] in SAFE:
            return None
        origin, site = headers.get("origin"), headers.get("sec-fetch-site")
        if origin is not None:
            return None if origin == self.origin else "this was sent by a page of another site"
        if site is not None:
            return None if site in ("same-origin", "none") else "this was sent by a page of another site"
        if not self.dev and self._signed_in(headers):
            return "a request with a session must say which page it comes from (Origin)"
        return None  # a program without a session: a signed webhook, say

    def _signed_in(self, headers: Headers) -> bool:
        # read as `request.cookies` reads them: a stricter reader could miss a session that then counts
        return any(self.cookie in cookie_parser(value) for value in headers.getlist("cookie"))
