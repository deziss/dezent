"""Dezent's own routes beside keystone's, under `/api`: who one is, and the list of people."""

from __future__ import annotations

from typing import Annotated, Any
from uuid import UUID

from fastapi import Depends, FastAPI, Request, Response
from fastapi.exception_handlers import http_exception_handler
from keystone.server.errors import Refused
from pydantic import BaseModel, ConfigDict, Field

from dezent.auth import DezentAuth
from dezent.people import LONGEST_EMAIL, Member, PeopleError, Role

STATUS = {"person.not_found": 404, "person.email": 422}


class New(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str = Field(max_length=LONGEST_EMAIL)
    role: Role = "user"


class Changed(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: Role | None = None
    active: bool | None = None


async def _me(request: Request) -> Member:
    auth: DezentAuth = request.app.state.auth
    return await auth.member(request)


Me = Annotated[Member, Depends(_me)]


async def _admin(me: Me) -> Member:
    if "admin" not in me.roles:
        raise Refused(403, "auth.not_admin", "only an admin may do that")
    return me


Admin = Annotated[Member, Depends(_admin)]


def people_routes(api: FastAPI, auth: DezentAuth) -> None:
    people = auth.people

    def shown(member: Member) -> dict[str, Any]:
        return member.model_dump(mode="json") | {"fixed": people.fixed(member)}

    async def refused(request: Request, exc: Exception) -> Response:
        assert isinstance(exc, PeopleError)
        return await http_exception_handler(request, Refused(STATUS.get(exc.code, 409), exc.code, exc.reason))

    api.add_exception_handler(PeopleError, refused)

    @api.get("/me")
    async def me(person: Me) -> dict[str, Any]:
        return {"id": str(person.id), "email": person.email, "name": person.name, "role": person.role,
                "login": auth.settings.login}

    @api.get("/people")
    async def listed(_: Admin) -> dict[str, Any]:
        return {"people": [shown(m) for m in await people.all()]}

    @api.post("/people", status_code=201)
    async def add(body: New, admin: Admin) -> dict[str, Any]:
        return shown(await people.add(body.email, body.role, by=admin.id))

    @api.patch("/people/{id}")
    async def change(id: UUID, body: Changed, _: Admin) -> dict[str, Any]:
        return shown(await people.change(id, role=body.role, active=body.active))
