"""The watch tables: what was asked for and in which state, and the sites a person agreed to. Every query names the
owner, except the queue, which the one worker of this server reads."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any
from uuid import UUID

from psycopg.rows import DictRow

from dezent.database import Database

ROW = (
    "id, owner, url, site, by, most_seconds, keep, status, problem, seconds, stopped, stop_asked, item, made_at, "
    "ended_at"
)
ENDED = ("done", "failed", "stopped")
"""The states a watch stays in once nothing more is done for it."""


class WatchStore:
    def __init__(self, db: Database) -> None:
        self.db = db

    async def add(self, owner: UUID, values: dict[str, Any]) -> DictRow:
        cols = ", ".join(values)
        marks = ", ".join(f"%({k})s" for k in values)
        sql = f"INSERT INTO dezent.watches (owner, {cols}) VALUES (%(owner)s, {marks}) RETURNING {ROW}"
        row = await self.db.row(sql, {**values, "owner": owner})  # type: ignore[arg-type]
        assert row is not None
        return row

    async def one(self, owner: UUID, watch: UUID) -> DictRow | None:
        return await self.db.row(f"SELECT {ROW} FROM dezent.watches WHERE owner = %s AND id = %s", (owner, watch))

    async def recent(self, owner: UUID, limit: int) -> list[DictRow]:
        return await self.db.rows(
            f"SELECT {ROW} FROM dezent.watches WHERE owner = %s ORDER BY made_at DESC, id LIMIT %s", (owner, limit)
        )

    async def waiting(self) -> list[DictRow]:
        """The next waiting watch of each person, the one asked for first in front: nobody's long list is in the way of
        somebody else's."""
        return await self.db.rows(
            f"SELECT * FROM (SELECT DISTINCT ON (owner) {ROW} FROM dezent.watches WHERE status = 'waiting' "
            "ORDER BY owner, made_at, id) next ORDER BY made_at, id"
        )

    async def saving(self) -> list[DictRow]:
        return await self.db.rows(f"SELECT {ROW} FROM dezent.watches WHERE status = 'saving' ORDER BY made_at")

    async def claim(self, watch: UUID) -> bool:
        return (
            await self.db.do(
                "UPDATE dezent.watches SET status = 'playing' WHERE id = %s AND status = 'waiting'", (watch,)
            )
            == 1
        )

    async def finish(
        self,
        watch: UUID,
        status: str,
        *,
        problem: str | None = None,
        seconds: float | None = None,
        stopped: str | None = None,
        item: UUID | None = None,
    ) -> None:
        """Sets the state; the end is noted when it is an ended state. Nothing else of the row is changed."""
        await self.db.do(
            "UPDATE dezent.watches SET status = %s, problem = %s, seconds = COALESCE(%s, seconds), "
            "stopped = COALESCE(%s, stopped), item = COALESCE(%s, item), "
            "ended_at = CASE WHEN %s THEN now() ELSE ended_at END WHERE id = %s",
            (status, problem, seconds, stopped, item, status in ENDED, watch),
        )

    async def end_playing(self, problem: str) -> int:
        """At a start: what was playing when the server stopped has failed; its recording is gone with the browser."""
        return await self.db.do(
            "UPDATE dezent.watches SET status = 'failed', problem = %s, ended_at = now() WHERE status = 'playing'",
            (problem,),
        )

    async def take_out(self, owner: UUID, watch: UUID) -> bool:
        return (
            await self.db.do(
                "UPDATE dezent.watches SET status = 'stopped', ended_at = now() "
                "WHERE owner = %s AND id = %s AND status = 'waiting'",
                (owner, watch),
            )
            == 1
        )

    async def ask_stop(self, owner: UUID, watch: UUID) -> bool:
        return (
            await self.db.do(
                "UPDATE dezent.watches SET stop_asked = true WHERE owner = %s AND id = %s AND status = 'playing'",
                (owner, watch),
            )
            == 1
        )

    async def delete(self, owner: UUID, watch: UUID) -> bool:
        return (
            await self.db.do(
                "DELETE FROM dezent.watches WHERE owner = %s AND id = %s AND status IN ('done', 'failed', 'stopped')",
                (owner, watch),
            )
            == 1
        )

    async def agreed(self, owner: UUID) -> list[DictRow]:
        return await self.db.rows(
            "SELECT site, agreed_at FROM dezent.watch_sites WHERE owner = %s ORDER BY site", (owner,)
        )

    async def agree(self, owner: UUID, site: str) -> None:
        await self.db.do(
            "INSERT INTO dezent.watch_sites (owner, site) VALUES (%s, %s) ON CONFLICT (owner, site) DO NOTHING",
            (owner, site),
        )

    async def unagree(self, owner: UUID, site: str) -> bool:
        return await self.db.do("DELETE FROM dezent.watch_sites WHERE owner = %s AND site = %s", (owner, site)) == 1

    async def agreed_among(self, owner: UUID, sites: Sequence[str]) -> set[str]:
        rows = await self.db.rows(
            "SELECT site FROM dezent.watch_sites WHERE owner = %s AND site = ANY(%s)", (owner, list(sites))
        )
        return {str(r["site"]) for r in rows}
