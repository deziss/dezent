"""Dezent's own tables, in the schema `dezent` of the database that keystone uses too. The files in `migrations/` are
run once each, in the order of their numbers."""

from __future__ import annotations

from collections.abc import AsyncIterator, Sequence
from contextlib import asynccontextmanager
from importlib import resources
from typing import Any, LiteralString

from psycopg import AsyncConnection
from psycopg.rows import DictRow, dict_row
from psycopg_pool import AsyncConnectionPool

LOCK = 6_021_407_600_000_001
"""The advisory lock that lets one process at a time change the tables."""


def _migrations() -> list[tuple[int, str]]:
    files = [f for f in resources.files("dezent.migrations").iterdir() if f.name.endswith(".sql")]
    return sorted((int(f.name.split("_", 1)[0]), f.read_text(encoding="utf-8")) for f in files)


class Database:
    def __init__(self, url: str) -> None:
        self._pool: AsyncConnectionPool[AsyncConnection[DictRow]] = AsyncConnectionPool(
            url, connection_class=AsyncConnection[DictRow], min_size=1, max_size=5,
            kwargs={"row_factory": dict_row}, open=False)

    async def open(self) -> None:
        await self._pool.open(wait=True, timeout=15)
        async with self._pool.connection() as conn:
            await conn.execute("SELECT pg_advisory_xact_lock(%s)", (LOCK,))
            await conn.execute("CREATE SCHEMA IF NOT EXISTS dezent")
            await conn.execute("CREATE TABLE IF NOT EXISTS dezent.migration (nr int PRIMARY KEY, "
                               "at timestamptz NOT NULL DEFAULT now())")
            done = {row["nr"] for row in await (await conn.execute("SELECT nr FROM dezent.migration")).fetchall()}
            for nr, text in _migrations():
                if nr not in done:
                    await conn.execute(text.encode())
                    await conn.execute("INSERT INTO dezent.migration (nr) VALUES (%s)", (nr,))

    async def close(self) -> None:
        await self._pool.close()

    @asynccontextmanager
    async def connection(self) -> AsyncIterator[AsyncConnection[DictRow]]:
        """One connection; what is done with it is one transaction."""
        async with self._pool.connection() as conn:
            yield conn

    async def rows(self, sql: LiteralString, values: Sequence[Any] = ()) -> list[DictRow]:
        async with self.connection() as conn:
            return await (await conn.execute(sql, values)).fetchall()

    async def row(self, sql: LiteralString, values: Sequence[Any] = ()) -> DictRow | None:
        async with self.connection() as conn:
            return await (await conn.execute(sql, values)).fetchone()

    async def do(self, sql: LiteralString, values: Sequence[Any] = ()) -> int:
        async with self.connection() as conn:
            return (await conn.execute(sql, values)).rowcount
