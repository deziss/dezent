"""`/tests`: for those who may build agents."""

from __future__ import annotations

from typing import Annotated, Any
from uuid import UUID

from fastapi import Body, Depends, FastAPI, Request, Response
from fastapi.exception_handlers import http_exception_handler
from keystone.server.errors import Refused
from psycopg.rows import DictRow
from pydantic import BaseModel, ConfigDict, Field

from dezent.bench.running import Bench, Wanted
from dezent.bench.suites import Doc, TestsError, read_doc
from dezent.people import Member
from dezent.routes import Me

STATUS = {"test.not_found": 404, "test.invalid": 422}


async def _builder(me: Me) -> Member:
    if "builder" not in me.roles:
        raise Refused(403, "auth.not_builder", "only a builder may do that")
    return me


Builder = Annotated[Member, Depends(_builder)]


class Start(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sides: list[Wanted] = Field(min_length=1, max_length=2)


def _head(row: DictRow, me: Member) -> dict[str, Any]:
    counts = {(c["side"], c["outcome"]): c["n"] for c in row["counts"]}
    sides = []
    for i, side in enumerate(row["sides"]):
        passed, failed = counts.get((i, "passed"), 0), counts.get((i, "failed"), 0)
        sides.append({k: v for k, v in side.items() if k != "hash"} | {
            "passed": passed, "failed": failed,
            "unknown": counts.get((i, "invalid"), 0) + counts.get((i, "skipped"), 0),
            "rate": passed / (passed + failed) if passed + failed else None})
    return {"id": row["id"], "suite": row["suite_id"], "suite_version": row["suite_version"], "status": row["status"],
            "error": row["error"], "started_at": row["started_at"], "ended_at": row["ended_at"],
            "done": sum(counts.values()), "total": row["total"], "sides": sides, "mine": row["started_by"] == me.id}


def _suite(row: DictRow, last: DictRow | None, me: Member) -> dict[str, Any]:
    return {"id": row["id"], **row["doc"], "version": row["version"], "changed_at": row["changed_at"],
            "mine": row["changed_by"] == me.id, "last": _head(last, me) if last else None}


def bench_routes(api: FastAPI, bench: Bench) -> None:
    store = bench.store

    async def refused(request: Request, exc: Exception) -> Response:
        assert isinstance(exc, TestsError)
        more: dict[str, Any] = {} if exc.problems is None else {"problems": exc.problems}
        return await http_exception_handler(request, Refused(STATUS.get(exc.code, 409), exc.code, exc.reason, **more))

    api.add_exception_handler(TestsError, refused)

    def taken(given: dict[str, Any]) -> Doc:
        doc = read_doc(given)
        if not bench.known(doc.agent):
            raise TestsError("test.invalid", "the suite was not saved: 1 problem(s)", [
                {"where": "agent", "message": f"there is no agent '{doc.agent}'"}])
        return doc

    async def shown(row: DictRow, me: Member) -> dict[str, Any]:
        runs = await store.runs(row["id"])
        return _suite(row, runs[0] if runs else None, me)

    @api.get("/tests")
    async def listed(me: Builder, agent: str | None = None) -> dict[str, Any]:
        last = await store.last()
        return {"suites": [_suite(row, last.get(row["id"]), me) | {"cases": len(row["doc"]["cases"])}
                           for row in await store.suites(agent)]}

    @api.post("/tests", status_code=201)
    async def add(body: Annotated[dict[str, Any], Body()], me: Builder) -> dict[str, Any]:
        return await shown(await store.add(taken(body), me.id), me)

    @api.get("/tests/{id}")
    async def one(id: UUID, me: Builder) -> dict[str, Any]:
        return await shown(await store.suite(id), me)

    @api.put("/tests/{id}")
    async def change(id: UUID, body: Annotated[dict[str, Any], Body()], me: Builder) -> dict[str, Any]:
        based_on = body.pop("based_on", None)
        if type(based_on) is not int:
            raise TestsError("test.invalid", "the suite was not saved: 1 problem(s)", [
                {"where": "based_on", "message": "say which version you changed"}])
        return await shown(await store.change(id, taken(body), based_on, me.id), me)

    @api.delete("/tests/{id}", status_code=204)
    async def remove(id: UUID, _: Builder) -> None:
        await bench.stop_suite(id)
        await store.remove(id)

    @api.post("/tests/{id}/runs", status_code=202)
    async def start(id: UUID, body: Start, me: Builder) -> dict[str, Any]:
        run = await bench.start(await store.suite(id), body.sides, me)
        return _head(await store.run(run), me)

    @api.get("/tests/{id}/runs")
    async def runs(id: UUID, me: Builder) -> dict[str, Any]:
        await store.suite(id)
        return {"runs": [_head(row, me) for row in await store.runs(id)]}

    @api.get("/tests/runs/{run}")
    async def detail(run: UUID, me: Builder) -> dict[str, Any]:
        row = await store.run(run)
        cases, results = await store.results(run)
        by: dict[tuple[str, int], list[Any]] = {}
        for one in results:
            by.setdefault((one["case_id"], one["side"]), []).append(one["doc"])
        return _head(row, me) | {"agent": row["agent"], "comparison": row["comparison"], "cases": [
            case | {"sides": [by.get((case["id"], i), []) for i in range(len(row["sides"]))]} for case in cases]}

    @api.post("/tests/runs/{run}/stop")
    async def stop(run: UUID, me: Builder) -> dict[str, Any]:
        await store.run(run)
        await bench.stop(run)
        return _head(await store.run(run), me)
