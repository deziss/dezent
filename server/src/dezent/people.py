"""Who may come in, and as what. Nobody is let in for having an account at the sign-in service: an admin adds each
person by their email, and the addresses of `DEZENT_ADMIN_EMAILS` are admins always."""

from __future__ import annotations

import hashlib
import re
import secrets
from collections.abc import Collection
from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import UUID

from psycopg.errors import UniqueViolation
from pydantic import BaseModel, ConfigDict

from dezent.database import Database

Role = Literal["admin", "builder", "user"]
MEANS: dict[Role, frozenset[str]] = {
    "admin": frozenset({"admin", "builder", "user"}),
    "builder": frozenset({"builder", "user"}),
    "user": frozenset({"user"}),
}
"""What each role may do: a higher one has all of those below it."""
EMAIL = re.compile(r"[^@\s,<>\"']+@[^@\s,<>\"']+")
LONGEST_EMAIL = 254
DEV_EMAIL = "dev@localhost"


class PeopleError(Exception):
    """Something about a person that can't be done. `code` is for programs, the words are for people."""

    def __init__(self, code: str, reason: str) -> None:
        super().__init__(reason)
        self.code, self.reason = code, reason


class Member(BaseModel):
    """One person of this studio."""

    model_config = ConfigDict(frozen=True, extra="ignore")

    id: UUID
    email: str
    name: str | None
    role: Role
    active: bool
    created_at: datetime
    signed_in_at: datetime | None

    @property
    def roles(self) -> frozenset[str]:
        return MEANS[self.role]


class Identity(BaseModel):
    """Somebody the sign-in service vouches for."""

    issuer: str
    subject: str
    email: str
    name: str | None = None


def _hash(token: str) -> bytes:
    return hashlib.sha256(token.encode()).digest()


def _clean(email: str) -> str:
    email = email.strip().lower()
    if len(email) > LONGEST_EMAIL or not EMAIL.fullmatch(email):
        raise PeopleError("person.email", "that is no email address")
    return email


class People:
    def __init__(self, db: Database, *, admins: Collection[str] = (), session: timedelta = timedelta(days=7)) -> None:
        self.db = db
        self.admins = frozenset(a.lower() for a in admins)
        self.session = session

    def fixed(self, member: Member) -> bool:
        """An admin by the environment: nobody can change that here."""
        return member.email in self.admins

    async def all(self) -> list[Member]:
        return [Member.model_validate(r) for r in await self.db.rows("SELECT * FROM dezent.person ORDER BY email")]

    async def one(self, id: UUID) -> Member | None:
        row = await self.db.row("SELECT * FROM dezent.person WHERE id = %s", (id,))
        return Member.model_validate(row) if row else None

    async def add(self, email: str, role: Role, *, by: UUID | None = None) -> Member:
        try:
            row = await self.db.row("INSERT INTO dezent.person (email, role, added_by) VALUES (%s, %s, %s) "
                                    "RETURNING *", (_clean(email), role, by))
        except UniqueViolation:
            raise PeopleError("person.there", "somebody with that email is here already") from None
        return Member.model_validate(row)

    async def change(self, id: UUID, *, role: Role | None = None, active: bool | None = None) -> Member:
        """A new role, or in or out. Whoever is put out is signed out at once. There is always an admin."""
        async with self.db.connection() as conn:
            # admins are locked in one order, so that two of them can't put each other out in the same moment
            await conn.execute("SELECT id FROM dezent.person WHERE role = 'admin' AND active ORDER BY id FOR UPDATE")
            row = await (await conn.execute("SELECT * FROM dezent.person WHERE id = %s FOR UPDATE", (id,))).fetchone()
            if row is None:
                raise PeopleError("person.not_found", "there is nobody with that id")
            before = Member.model_validate(row)
            after = before.model_copy(update={k: v for k, v in (("role", role), ("active", active)) if v is not None})
            stays = after.role == "admin" and after.active
            if self.fixed(before) and not stays:
                raise PeopleError("person.fixed", "DEZENT_ADMIN_EMAILS names this person: they stay an admin")
            if before.role == "admin" and before.active and not stays:
                left = await (await conn.execute("SELECT 1 FROM dezent.person WHERE role = 'admin' AND active "
                                                 "AND id <> %s LIMIT 1", (id,))).fetchone()
                if left is None:
                    raise PeopleError("person.last_admin", "somebody has to stay an admin")
            await conn.execute("UPDATE dezent.person SET role = %s, active = %s WHERE id = %s",
                               (after.role, after.active, id))
            if not after.active:
                await conn.execute("DELETE FROM dezent.session WHERE person_id = %s", (id,))
        return after

    async def arrive(self, who: Identity) -> Member:
        """The person behind a sign-in. At their first one, the address they were added by is tied to their account at
        the service; from then on it is the account that counts, and nobody else gets in with that address."""
        email = _clean(who.email)
        async with self.db.connection() as conn:
            found = await (await conn.execute(
                "SELECT * FROM dezent.person WHERE issuer = %s AND subject = %s FOR UPDATE",
                (who.issuer, who.subject))).fetchone()
            if found is None:
                if email in self.admins:
                    await conn.execute("INSERT INTO dezent.person (email, role) VALUES (%s, 'admin') "
                                       "ON CONFLICT (email) DO NOTHING", (email,))
                found = await (await conn.execute("SELECT * FROM dezent.person WHERE email = %s FOR UPDATE",
                                                  (email,))).fetchone()
                if found is None:
                    raise PeopleError("sign_in.not_invited", "nobody has added you yet")
                if found["subject"] is not None:
                    raise PeopleError("sign_in.other_account", "this address belongs to another account")
            fixed = found["email"] in self.admins
            if not found["active"] and not fixed:
                raise PeopleError("sign_in.not_invited", "you have no access any more")
            row = await (await conn.execute(
                "UPDATE dezent.person SET issuer = %s, subject = %s, name = coalesce(%s, name), signed_in_at = now(), "
                "role = CASE WHEN %s THEN 'admin' ELSE role END, active = true WHERE id = %s RETURNING *",
                (who.issuer, who.subject, who.name, fixed, found["id"]))).fetchone()
        return Member.model_validate(row)

    async def dev(self) -> Member:
        """The one person of `DEZENT_LOGIN=dev`."""
        row = await self.db.row("SELECT * FROM dezent.person WHERE email = %s AND role = 'admin' AND active",
                                (DEV_EMAIL,))
        if row is None:
            row = await self.db.row("INSERT INTO dezent.person (email, name, role) VALUES (%s, 'Developer', 'admin') "
                                    "ON CONFLICT (email) DO UPDATE SET role = 'admin', active = true RETURNING *",
                                    (DEV_EMAIL,))
        return Member.model_validate(row)

    async def open_session(self, member: Member) -> str:
        """A token for the person's browser. Only its hash is kept."""
        token = secrets.token_urlsafe(32)
        async with self.db.connection() as conn:
            await conn.execute("DELETE FROM dezent.session WHERE expires_at < now()")
            await conn.execute("INSERT INTO dezent.session (token_hash, person_id, expires_at) VALUES (%s, %s, %s)",
                               (_hash(token), member.id, datetime.now(UTC) + self.session))
        return token

    async def of_session(self, token: str) -> Member | None:
        """Whose session it is, with the role they have now."""
        row = await self.db.row(
            "SELECT p.* FROM dezent.session s JOIN dezent.person p ON p.id = s.person_id "
            "WHERE s.token_hash = %s AND s.expires_at > now() AND p.active", (_hash(token),))
        return Member.model_validate(row) if row else None

    async def end_session(self, token: str) -> None:
        await self.db.do("DELETE FROM dezent.session WHERE token_hash = %s", (_hash(token),))
