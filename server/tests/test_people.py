from __future__ import annotations

import asyncio
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI

from conftest import ADMIN, FakeProvider, browser, sign_in
from dezent.auth import DezentAuth, principal_of
from dezent.database import Database
from dezent.people import People, PeopleError


async def test_people_are_added_changed_and_put_out(app: FastAPI, client: httpx.AsyncClient,
                                                    provider: FakeProvider) -> None:
    await sign_in(client, provider)
    made = await client.post("/api/people", json={"email": " Ann@Example.org ", "role": "builder"})
    assert made.status_code == 201
    ann = made.json()
    assert set(ann) == {"id", "email", "name", "role", "active", "fixed", "created_at", "signed_in_at"}
    assert (ann["email"], ann["role"], ann["fixed"], ann["signed_in_at"]) == ("ann@example.org", "builder", False, None)

    async with browser(app) as hers:
        assert await sign_in(hers, provider, sub="ann", email="ANN@example.org", name="Ann") == "/"
        assert (await hers.get("/api/me")).json()["role"] == "builder"
        assert (await hers.get("/api/capabilities")).status_code == 200
        refused = await hers.get("/api/people")
        assert refused.status_code == 403
        assert refused.json()["detail"]["code"] == "auth.not_admin"
        assert (await hers.patch(f"/api/people/{ann['id']}", json={"role": "admin"})).status_code == 403

        await client.patch(f"/api/people/{ann['id']}", json={"role": "user"})
        assert (await hers.get("/api/me")).json()["role"] == "user"  # at once, in the same session

        await client.patch(f"/api/people/{ann['id']}", json={"active": False})
        assert (await hers.get("/api/me")).status_code == 401
        assert (await hers.get("/api/capabilities")).status_code == 401
        assert await sign_in(hers, provider) == "/login?why=not_invited"
        await client.patch(f"/api/people/{ann['id']}", json={"active": True})
        assert (await hers.get("/api/me")).status_code == 401  # the old session stays ended

    listed = (await client.get("/api/people")).json()["people"]
    assert [(p["email"], p["fixed"]) for p in listed] == [("ann@example.org", False), (ADMIN, True)]


async def test_what_can_not_be_done_says_why(client: httpx.AsyncClient, provider: FakeProvider) -> None:
    await sign_in(client, provider)
    me = (await client.get("/api/me")).json()["id"]
    for request, status, code in (
            (client.post("/api/people", json={"email": ADMIN, "role": "user"}), 409, "person.there"),
            (client.post("/api/people", json={"email": "nobody", "role": "user"}), 422, "person.email"),
            (client.post("/api/people", json={"email": "a@b", "role": "king"}), 422, None),
            (client.patch(f"/api/people/{uuid4()}", json={"role": "user"}), 404, "person.not_found"),
            (client.patch(f"/api/people/{me}", json={"role": "user"}), 409, "person.fixed"),
            (client.patch(f"/api/people/{me}", json={"active": False}), 409, "person.fixed")):
        answer = await request
        assert answer.status_code == status
        detail = answer.json()["detail"]
        assert set(detail) >= {"code", "reason", "fix"}
        assert code is None or detail["code"] == code


async def test_there_is_always_an_admin(db: Database) -> None:
    people = People(db)
    one, two = await people.add("one@x.org", "admin"), await people.add("two@x.org", "admin")
    # both at the same moment: one of them has to stay
    done = await asyncio.gather(people.change(one.id, role="user"), people.change(two.id, active=False),
                                return_exceptions=True)
    [error] = [d for d in done if isinstance(d, BaseException)]
    assert isinstance(error, PeopleError)
    assert error.code == "person.last_admin"


async def test_work_without_the_person_ends_once_they_are_out(app: FastAPI, db: Database) -> None:
    auth: DezentAuth = app.state.api.state.auth
    await auth.people.add("other@x.org", "admin")
    ann = await auth.people.add("ann@x.org", "builder")
    before = principal_of(ann)
    assert before.roles == {"builder", "user"}
    assert before.token is None
    await auth.people.change(ann.id, role="user")
    again = await auth.again(before)
    assert again is not None
    assert again.roles == {"user"}
    await auth.people.change(ann.id, active=False)
    assert await auth.again(before) is None


async def test_an_admin_of_the_environment_always_gets_back_in(client: httpx.AsyncClient, provider: FakeProvider,
                                                               db: Database) -> None:
    await db.do("INSERT INTO dezent.person (email, role, active) VALUES (%s, 'user', false)", (ADMIN,))
    assert await sign_in(client, provider) == "/"
    assert (await client.get("/api/me")).json()["role"] == "admin"


async def test_the_tables_are_made_once_by_many(database_url: str) -> None:
    many = [Database(database_url) for _ in range(4)]
    await asyncio.gather(*(d.open() for d in many))
    assert [r["nr"] for r in await many[0].rows("SELECT nr FROM dezent.migration ORDER BY nr")] == [1, 2, 3, 4, 5, 6]
    await asyncio.gather(*(d.close() for d in many))


@pytest.mark.parametrize("email", ["", "a", "a@", "@b", "a b@c", "a@b@c", "<a@b>", "a@" + "b" * 300])
async def test_no_address(db: Database, email: str) -> None:
    with pytest.raises(PeopleError, match="no email"):
        await People(db).add(email, "user")
