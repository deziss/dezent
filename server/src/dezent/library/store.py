"""The library's tables: items (one row a picture or video, per person and file) and pieces (what was read from it, each
with its second). Every query names the owner; nothing here reads another person's rows."""

from __future__ import annotations

import json
from collections.abc import Iterable, Sequence
from typing import Any
from uuid import UUID

from psycopg.rows import DictRow
from psycopg.types.json import Jsonb

from dezent.database import Database

STALE = "5 minutes"
"""A claim that no step has renewed for this long belongs to a server that stopped: the item goes on elsewhere."""
ITEM = (
    "id, owner, sha256, name, kind, media_type, bytes, width, height, seconds, added_at, source, source_address, "
    "status, problem, progress, attempts, retry_at, title, summary, details, tags, read_with, path"
)


class Store:
    def __init__(self, db: Database) -> None:
        self.db = db

    async def add_item(self, owner: UUID, row: dict[str, Any]) -> DictRow | None:
        """The new item, or None when this person already has the same file (the caller then asks for it)."""
        cols = ", ".join(row)
        marks = ", ".join(f"%({k})s" for k in row)
        sql = (
            f"INSERT INTO dezent.library_items (owner, {cols}) VALUES (%(owner)s, {marks}) "
            "ON CONFLICT (owner, sha256) DO NOTHING RETURNING " + ITEM
        )
        async with self.db.connection() as conn:
            return await (await conn.execute(sql, {**row, "owner": owner})).fetchone()

    async def item(self, owner: UUID, item: UUID) -> DictRow | None:
        return await self.db.row(f"SELECT {ITEM} FROM dezent.library_items WHERE owner = %s AND id = %s", (owner, item))

    async def by_ids(self, owner: UUID, ids: Sequence[UUID]) -> list[DictRow]:
        return await self.db.rows(
            f"SELECT {ITEM} FROM dezent.library_items WHERE owner = %s AND id = ANY(%s)", (owner, [str(i) for i in ids])
        )

    async def by_hash(self, owner: UUID, sha256: str) -> DictRow | None:
        return await self.db.row(
            f"SELECT {ITEM} FROM dezent.library_items WHERE owner = %s AND sha256 = %s", (owner, sha256)
        )

    async def used(self, owner: UUID) -> int:
        row = await self.db.row(
            "SELECT COALESCE(SUM(bytes), 0) AS n FROM dezent.library_items WHERE owner = %s", (owner,)
        )
        return int(row["n"]) if row else 0

    async def counts(self, owner: UUID) -> dict[str, int]:
        rows = await self.db.rows(
            "SELECT status, COUNT(*) AS n FROM dezent.library_items WHERE owner = %s GROUP BY status", (owner,)
        )
        found = dict.fromkeys(("waiting", "reading", "done", "partly", "failed"), 0)
        found.update({r["status"]: int(r["n"]) for r in rows})
        return found

    async def items(
        self, owner: UUID, *, kind: str | None, status: str | None, tag: str | None, offset: int, limit: int
    ) -> list[DictRow]:
        where, values = _filters(owner, kind, status, tag)
        return await self.db.rows(
            f"SELECT {ITEM} FROM dezent.library_items WHERE {where} ORDER BY added_at DESC, id LIMIT %s OFFSET %s",
            [*values, limit, offset],
        )

    async def all_items(self, owner: UUID) -> list[DictRow]:
        return await self.db.rows(
            f"SELECT {ITEM} FROM dezent.library_items WHERE owner = %s ORDER BY added_at, id", (owner,)
        )

    async def pieces(self, item: UUID, limit: int = 300) -> list[DictRow]:
        return await self.db.rows(
            "SELECT step, n, at_seconds, what, text FROM dezent.library_pieces WHERE item = %s "
            "ORDER BY at_seconds NULLS FIRST, step, n LIMIT %s",
            (item, limit),
        )

    async def reading_text(self, item: UUID) -> tuple[list[str], list[str]]:
        """What the readings and the speech of an item say, in order; the input of the whole."""
        rows = await self.db.rows(
            "SELECT what, at_seconds, text FROM dezent.library_pieces WHERE item = %s AND text <> '' "
            "AND (what IN ('seen', 'spoken') OR (what = 'text' AND at_seconds IS NOT NULL)) "
            "ORDER BY at_seconds NULLS FIRST, step, n",
            (item,),
        )
        spoken = [_timed(r) for r in rows if r["what"] == "spoken"]
        return [_timed(r) for r in rows if r["what"] != "spoken"], spoken

    async def details(self, item: UUID) -> list[tuple[float | None, str]]:
        """Every detail read from the pictures or frames of an item, in the order of the item."""
        rows = await self.db.rows(
            "SELECT at_seconds, text FROM dezent.library_pieces WHERE item = %s AND what = 'text' "
            "ORDER BY at_seconds NULLS FIRST, split_part(step, ':', 2)::int, n",
            (item,),
        )
        return [(r["at_seconds"], r["text"]) for r in rows]

    async def steps_done(self, item: UUID) -> set[str]:
        rows = await self.db.rows("SELECT DISTINCT step FROM dezent.library_pieces WHERE item = %s", (item,))
        return {r["step"] for r in rows}

    async def add_pieces(self, item: UUID, step: str, rows: Sequence[tuple[int, float | None, str, str]]) -> None:
        """Pieces of one step: (n, at_seconds, what, text). A piece that is there already stays as it was."""
        if not rows:
            return
        sql = (
            "INSERT INTO dezent.library_pieces (item, step, n, at_seconds, what, text) VALUES (%s, %s, %s, %s, %s, %s) "
            "ON CONFLICT (item, step, n) DO NOTHING"
        )
        async with self.db.connection() as conn, conn.cursor() as cur:
            await cur.executemany(sql, [(item, step, n, at, what, text[:4000]) for n, at, what, text in rows])

    async def unembedded(self, item: UUID, limit: int) -> list[DictRow]:
        """Pieces without a vector. A detail of a picture gets none: it stands in the reading, which has one."""
        return await self.db.rows(
            "SELECT step, n, text FROM dezent.library_pieces WHERE item = %s AND vector IS NULL "
            "AND text <> '' AND (what <> 'text' OR at_seconds IS NOT NULL) ORDER BY step, n LIMIT %s",
            (item, limit),
        )

    async def set_vectors(self, item: UUID, done: Iterable[tuple[str, int, bytes]]) -> None:
        sql = "UPDATE dezent.library_pieces SET vector = %s WHERE item = %s AND step = %s AND n = %s"
        async with self.db.connection() as conn, conn.cursor() as cur:
            await cur.executemany(sql, [(v, item, s, n) for s, n, v in done])

    async def claim(self) -> DictRow | None:
        """The next item to read, marked as taken by this call. Two servers never take the same one."""
        sql = (
            f"UPDATE dezent.library_items SET status = 'reading', claimed_at = now(), attempts = attempts + 1 "
            f"WHERE id = (SELECT id FROM dezent.library_items WHERE (status = 'waiting' AND retry_at <= now()) "
            f"OR (status = 'reading' AND claimed_at < now() - interval '{STALE}') "
            "ORDER BY added_at, id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING " + ITEM
        )
        return await self.db.row(sql)

    async def renew(self, item: UUID, progress: int) -> bool:
        return (
            await self.db.do(
                "UPDATE dezent.library_items SET claimed_at = now(), progress = %s "
                "WHERE id = %s AND status = 'reading'",
                (progress, item),
            )
            == 1
        )

    async def alive(self, item: UUID) -> None:
        """Says that the item is still being read here, during a step that takes long."""
        await self.db.do(
            "UPDATE dezent.library_items SET claimed_at = now() WHERE id = %s AND status = 'reading'", (item,)
        )

    async def give_back(self, item: UUID) -> None:
        """This server stops: the item waits for the next one, and the try is not counted."""
        await self.db.do(
            "UPDATE dezent.library_items SET status = 'waiting', claimed_at = NULL, attempts = attempts - 1 "
            "WHERE id = %s AND status = 'reading'",
            (item,),
        )

    async def unreadable(self, item: UUID, mark: str) -> int:
        row = await self.db.row(
            "SELECT COUNT(*) AS n FROM dezent.library_pieces WHERE item = %s AND what = 'seen' AND text = %s",
            (item, mark),
        )
        return int(row["n"]) if row else 0

    async def finish(self, item: UUID, values: dict[str, Any]) -> bool:
        """Sets what reading produced, if the item is still being read by the caller (not taken or deleted since)."""
        names = list(values)
        sets = ", ".join(f"{k} = %s" for k in names)
        params = [Jsonb(v) if k in ("details", "read_with") else v for k, v in values.items()]
        return (
            await self.db.do(
                f"UPDATE dezent.library_items SET {sets}, claimed_at = NULL WHERE id = %s AND status = 'reading'",
                [*params, item],
            )
            == 1
        )

    async def retry_later(self, item: UUID, problem: str, seconds: float) -> None:
        await self.db.do(
            "UPDATE dezent.library_items SET status = 'waiting', problem = %s, claimed_at = NULL, "
            "retry_at = now() + make_interval(secs => %s) WHERE id = %s",
            (problem, seconds, item),
        )

    async def fail(self, item: UUID, problem: str) -> None:
        await self.db.do(
            "UPDATE dezent.library_items SET status = 'failed', problem = %s, claimed_at = NULL WHERE id = %s",
            (problem, item),
        )

    async def again(self, owner: UUID, item: UUID, *, fresh: bool) -> bool:
        """Read it once more. `fresh` drops what was read before; otherwise the steps that are there stay."""
        async with self.db.connection() as conn:
            taken = (
                await conn.execute(
                    "UPDATE dezent.library_items SET status = 'waiting', attempts = 0, progress = 0, problem = NULL, "
                    "retry_at = now(), claimed_at = NULL WHERE owner = %s AND id = %s AND status <> 'reading'",
                    (owner, item),
                )
            ).rowcount == 1
            if taken and fresh:
                await conn.execute("DELETE FROM dezent.library_pieces WHERE item = %s", (item,))
            return taken

    async def by_address(self, owner: UUID, address: str) -> DictRow | None:
        """The newest item that was watched from this address (`watch`), if the library holds one that could be read."""
        return await self.db.row(
            f"SELECT {ITEM} FROM dezent.library_items WHERE owner = %s AND source = 'browser' "
            "AND source_address = %s AND status <> 'failed' ORDER BY added_at DESC LIMIT 1",
            (owner, address),
        )

    async def drop_path(self, owner: UUID, item: UUID) -> None:
        """The file is gone; the item stays, with its details and thumbnail."""
        await self.db.do("UPDATE dezent.library_items SET path = NULL WHERE owner = %s AND id = %s", (owner, item))

    async def delete(self, owner: UUID, item: UUID) -> tuple[bool, str | None]:
        """Whether the item was there, and the file it had (None once its file was dropped)."""
        row = await self.db.row(
            "DELETE FROM dezent.library_items WHERE owner = %s AND id = %s RETURNING path", (owner, item)
        )
        return row is not None, (str(row["path"]) if row and row["path"] is not None else None)

    async def delete_all(self, owner: UUID) -> list[str]:
        async with self.db.connection() as conn:
            rows = await (
                await conn.execute("DELETE FROM dezent.library_items WHERE owner = %s RETURNING path", (owner,))
            ).fetchall()
        return [str(r["path"]) for r in rows if r["path"] is not None]

    async def search_words(
        self,
        owner: UUID,
        query: str,
        *,
        kind: str | None,
        status: str | None,
        tag: str | None,
        limit: int,
        any_word: bool = False,
    ) -> list[DictRow]:
        """Pieces with all words of the question, or with any of them."""
        where, values = _filters(owner, kind, status, tag, alias="i")
        asked = (
            "replace(plainto_tsquery('simple', %s)::text, '&', '|')::tsquery"
            if any_word
            else "websearch_to_tsquery('simple', %s)"
        )
        return await self.db.rows(
            "SELECT p.item, p.step, p.n, p.at_seconds, p.what, p.text, "
            f"ts_rank(p.words, {asked}) AS rank "
            "FROM dezent.library_pieces p JOIN dezent.library_items i ON i.id = p.item "
            f"WHERE {where} AND p.words @@ {asked} ORDER BY rank DESC LIMIT %s",
            [query, *values, query, limit],
        )

    async def vectors(self, owner: UUID, *, kind: str | None, status: str | None, tag: str | None) -> list[DictRow]:
        where, values = _filters(owner, kind, status, tag, alias="i")
        return await self.db.rows(
            "SELECT p.item, p.step, p.n, p.at_seconds, p.what, p.text, p.vector "
            "FROM dezent.library_pieces p JOIN dezent.library_items i ON i.id = p.item "
            f"WHERE {where} AND p.vector IS NOT NULL",
            values,
        )


def _filters(
    owner: UUID, kind: str | None, status: str | None, tag: str | None, alias: str = ""
) -> tuple[str, list[Any]]:
    a = f"{alias}." if alias else ""
    where: list[str] = [f"{a}owner = %s"]
    values: list[Any] = [owner]
    if kind:
        where.append(f"{a}kind = %s")
        values.append(kind)
    if status:
        where.append(f"{a}status = %s")
        values.append(status)
    if tag:
        where.append(f"%s = ANY({a}tags)")
        values.append(tag)
    return " AND ".join(where), values


def _timed(row: DictRow) -> str:
    at = row["at_seconds"]
    when = f"[{int(at)} s] " if at is not None else ""
    return f"{when}{row['text']}"


def dumps(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False)
