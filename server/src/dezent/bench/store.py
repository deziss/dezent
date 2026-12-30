"""Suites, their runs and what came of them, in Dezent's own tables."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from psycopg.errors import UniqueViolation
from psycopg.rows import DictRow
from psycopg.types.json import Jsonb

from dezent.bench.suites import Doc, TestsError, cleaned
from dezent.database import Database

KEPT = 50
"""Runs of a suite that are kept; the oldest go first."""
HEADS = """
SELECT r.id, r.suite_id, r.suite_version, r.agent, r.status, r.error, r.started_at, r.ended_at, r.started_by, r.total,
       r.sides, r.comparison, coalesce(c.counts, '[]') AS counts
FROM dezent.test_run r LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('side', side, 'outcome', outcome, 'n', n)) AS counts
    FROM (SELECT side, outcome, count(*) AS n FROM dezent.test_result WHERE run_id = r.id GROUP BY side, outcome) x
) c ON true
"""


class Store:
    def __init__(self, db: Database) -> None:
        self.db = db

    async def suites(self, agent: str | None = None) -> list[DictRow]:
        return await self.db.rows("SELECT * FROM dezent.test_suite WHERE %s::text IS NULL OR agent = %s "
                                  "ORDER BY lower(doc->>'name'), id", (agent, agent))

    async def suite(self, id: UUID) -> DictRow:
        row = await self.db.row("SELECT * FROM dezent.test_suite WHERE id = %s", (id,))
        if row is None:
            raise TestsError("test.not_found", "there are no such tests")
        return row

    async def add(self, doc: Doc, by: UUID) -> DictRow:
        row = await self.db.row("INSERT INTO dezent.test_suite (agent, required, doc, changed_by) "
                                "VALUES (%s, %s, %s, %s) RETURNING *",
                                (doc.agent, doc.required, Jsonb(doc.as_json()), by))
        assert row is not None
        return row

    async def change(self, id: UUID, doc: Doc, based_on: int, by: UUID) -> DictRow:
        row = await self.db.row(
            "UPDATE dezent.test_suite SET agent = %s, required = %s, doc = %s, changed_by = %s, changed_at = now(), "
            "version = version + 1 WHERE id = %s AND version = %s RETURNING *",
            (doc.agent, doc.required, Jsonb(doc.as_json()), by, id, based_on))
        if row is None:
            await self.suite(id)
            raise TestsError("test.changed", "somebody saved these tests since you opened them")
        return row

    async def remove(self, id: UUID) -> None:
        if not await self.db.do("DELETE FROM dezent.test_suite WHERE id = %s", (id,)):
            raise TestsError("test.not_found", "there are no such tests")

    async def begin(self, suite: DictRow, sides: list[dict[str, Any]], cases: list[dict[str, Any]], total: int,
                    by: UUID) -> UUID:
        async with self.db.connection() as conn:
            try:
                row = await (await conn.execute(
                    "INSERT INTO dezent.test_run (suite_id, suite_version, agent, started_by, total, cases, sides) "
                    "VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING id",
                    (suite["id"], suite["version"], suite["agent"], by, total, Jsonb(cases), Jsonb(sides)))).fetchone()
            except UniqueViolation as exc:
                raise TestsError("test.busy", "these tests are running already") from exc
            assert row is not None
            await conn.execute(
                "DELETE FROM dezent.test_run WHERE suite_id = %s AND status <> 'running' AND id NOT IN (SELECT id FROM "
                "dezent.test_run WHERE suite_id = %s ORDER BY started_at DESC LIMIT %s)",
                (suite["id"], suite["id"], KEPT))
            id: UUID = row["id"]
            return id

    async def keep(self, run: UUID, side: int, doc: dict[str, Any], case: str) -> None:
        """One run of a case. Its suite may have been deleted meanwhile: then there is nothing to keep it for."""
        await self.db.do(
            "INSERT INTO dezent.test_result (run_id, side, case_id, number, outcome, doc) "
            "SELECT id, %s, %s, %s, %s, %s FROM dezent.test_run WHERE id = %s",
            (side, case, doc["number"], doc["outcome"], Jsonb(cleaned(doc)), run))

    async def end(self, run: UUID, status: str, *, error: str | None = None, sides: list[dict[str, Any]] | None = None,
                  comparison: dict[str, Any] | None = None) -> None:
        await self.db.do(
            "UPDATE dezent.test_run SET status = %s, error = %s, ended_at = now(), sides = coalesce(%s, sides), "
            "comparison = %s WHERE id = %s AND status = 'running'",
            (status, cleaned(error), Jsonb(sides) if sides else None, Jsonb(comparison) if comparison else None, run))

    async def end_all(self, why: str) -> None:
        """Whatever still runs by the table's word does not: the process that did it is gone."""
        await self.db.do("UPDATE dezent.test_run SET status = 'stopped', error = %s, ended_at = now() "
                         "WHERE status = 'running'", (why,))

    async def runs(self, suite: UUID) -> list[DictRow]:
        return await self.db.rows(HEADS + "WHERE r.suite_id = %s ORDER BY r.started_at DESC LIMIT %s", (suite, KEPT))

    async def last(self) -> dict[UUID, DictRow]:
        """The newest run of each suite."""
        newest = "SELECT DISTINCT ON (suite_id) id FROM dezent.test_run ORDER BY suite_id, started_at DESC"
        rows = await self.db.rows(HEADS + "WHERE r.id IN (" + newest + ")")
        return {row["suite_id"]: row for row in rows}

    async def run(self, id: UUID) -> DictRow:
        row = await self.db.row(HEADS + "WHERE r.id = %s", (id,))
        if row is None:
            raise TestsError("test.not_found", "there is no such run of tests")
        return row

    async def results(self, run: UUID) -> tuple[list[dict[str, Any]], list[DictRow]]:
        """The cases as they were when the run began, and each run of them so far."""
        row = await self.db.row("SELECT cases FROM dezent.test_run WHERE id = %s", (run,))
        rows = await self.db.rows("SELECT side, case_id, doc FROM dezent.test_result WHERE run_id = %s "
                                  "ORDER BY side, case_id, number", (run,))
        return (row["cases"] if row else []), rows

    async def lacking(self, agent: str, hash: str) -> list[str]:
        """The names of the required suites that this version of the agent has not passed, as they are written now."""
        rows = await self.db.rows(
            "SELECT s.doc->>'name' AS name FROM dezent.test_suite s WHERE s.agent = %s AND s.required AND NOT EXISTS ("
            "SELECT FROM dezent.test_run r, jsonb_array_elements(r.sides) side WHERE r.suite_id = s.id "
            "AND r.suite_version = s.version AND r.status = 'done' AND side->>'hash' = %s AND (side->>'ok')::boolean) "
            "ORDER BY 1", (agent, hash))
        return [row["name"] for row in rows]
