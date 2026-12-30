"""Runs of tests as background work: one or two versions of an agent, side by side. Nothing an agent would change is
done (`keystone.evals.Drafted`); people's own questions to the model go first."""

from __future__ import annotations

import asyncio
import logging
from typing import Any
from uuid import UUID

from keystone.agents import Keystone
from keystone.core.check import flatten
from keystone.core.errors import Location, NotFoundError, Problem
from keystone.core.specdoc import spec_hash
from keystone.core.specs import AgentSpec
from keystone.core.specstore import SpecRefusedError
from keystone.evals import Drafted, Evaluation, Results, Run, compare, run_sides
from keystone.server.drafts import read_draft
from psycopg.rows import DictRow
from pydantic import BaseModel, ConfigDict

from dezent.auth import principal_of
from dezent.bench.store import Store
from dezent.bench.suites import Doc, TestsError
from dezent.people import Member

log = logging.getLogger("dezent.bench")
MOST = 2
"""Runs of suites at once, whoever started them."""
PARALLEL = 3
"""Questions that one of them asks at once."""


class Wanted(BaseModel):
    """One side: a saved version, a draft, or, with neither, the version in use."""

    model_config = ConfigDict(extra="forbid")
    version: int | None = None
    spec: dict[str, Any] | None = None


def one_run(run: Run) -> dict[str, Any]:
    """What is kept and shown of one run of a case."""
    tools = run.chat.of("tool")
    waits = {a.tool for t in run.chat.turns for a in t.approvals} | {"ask_user"}
    return {"number": run.number, "outcome": run.outcome, "why": run.why,
            "findings": [{"check": f.check, "ok": f.ok, "said": f.said} for f in run.findings],
            "turns": [{"asked": t.asked, "text": t.text} for t in run.chat.turns],
            "would": [{"tool": s.name, "args": s.args, "asks": s.name in waits} for s in tools if s.noted],
            "tools": [s.model_dump(mode="json", include={"name", "args", "failed", "given", "returned"}, fallback=repr)
                      for s in tools if not s.noted],
            "seconds": round(run.chat.seconds, 3), "tokens": run.chat.tokens}


def _ended(side: dict[str, Any], found: Results) -> dict[str, Any]:
    came = found.summary()
    return side | {"ok": came.ok, "seconds": came.seconds, "tokens": came.tokens}


def _compared(sides: list[dict[str, Any]], found: dict[str, Results]) -> dict[str, Any] | None:
    if len(sides) < 2:
        return None
    both = compare(found["0"], found["1"]).all
    return None if both is None else {"better": both.better, "worse": both.worse, "sure": both.sure,
                                      "needed": both.needed}


class Bench:
    def __init__(self, keystone: Keystone, store: Store) -> None:
        self.keystone, self.store = keystone, store
        self._going: dict[UUID, asyncio.Task[None]] = {}
        self._starting = asyncio.Lock()
        keystone.before_save.append(self._untested)

    async def open(self) -> None:
        await self.store.end_all("the server was started anew")

    async def close(self) -> None:
        for task in (going := list(self._going.values())):
            task.cancel()
        await asyncio.gather(*going, return_exceptions=True)
        await self.store.end_all("the server was shut down")

    async def _untested(self, spec: AgentSpec) -> list[Problem]:
        lacking = await self.store.lacking(spec.name, spec_hash(flatten([spec])[spec.name]))
        return [Problem(code="tests.not_passed", message=f"this version has not passed the tests '{name}'",
                        fix="run them against it, then save", location=Location(path=f"agents.{spec.name}"))
                for name in lacking]

    def known(self, agent: str) -> bool:
        return agent in self.keystone.agents

    async def _side(self, agent: str, wanted: Wanted, person: Member) -> tuple[Drafted, dict[str, Any]]:
        ks, who = self.keystone, principal_of(person)
        if not self.known(agent):
            raise NotFoundError(f"no agent named '{agent}'")
        if wanted.spec is not None:
            spec, problems = read_draft(ks, agent, wanted.spec)
            if spec is not None:
                problems = await ks.problems_with(spec)
            if spec is None or problems:
                raise SpecRefusedError(f"the draft was not tested: {len(problems)} problem(s)", problems=problems)
            source, version, label = "draft", None, "Draft"
        elif wanted.version is not None:
            spec = await ks.registry.readable(agent, wanted.version)
            source, version, label = "version", wanted.version, f"Version {wanted.version}"
        else:
            spec, version = ks.agents[agent], ks.registry.current(agent).version
            source, label = "live", "In use"
        made = await Drafted.of(ks, spec, who, label)
        return made, {"label": label, "source": source, "version": version, "hash": made.hash, "ok": None,
                      "seconds": None, "tokens": None}

    async def start(self, suite: DictRow, wanted: list[Wanted], person: Member) -> UUID:
        await self.keystone.refresh()
        doc = Doc.model_validate(suite["doc"])
        made = [await self._side(doc.agent, one, person) for one in wanted]
        async with self._starting:
            if len(self._going) >= MOST:
                raise TestsError("test.busy", f"{MOST} runs of tests are under way already")
            id = await self.store.begin(suite, [about for _, about in made], [
                {"id": c.id, "about": c.about, "critical": c.critical, "ask": c.ask} for c in doc.cases],
                len(doc.cases) * doc.runs * len(made), person.id)
            task = asyncio.create_task(self._work(id, doc, made), name=f"tests {id}")
            self._going[id] = task
        task.add_done_callback(lambda _: self._going.pop(id, None))
        return id

    async def stop(self, id: UUID) -> None:
        if (task := self._going.get(id)) is not None:
            task.cancel()
            await asyncio.wait([task], timeout=15)
        await self.store.end(id, "stopped")  # one that was cancelled before it began said nothing

    async def stop_suite(self, suite: UUID) -> None:
        for run in await self.store.runs(suite):
            await self.stop(run["id"])

    async def _work(self, id: UUID, doc: Doc, made: list[tuple[Drafted, dict[str, Any]]]) -> None:
        ended: asyncio.Queue[tuple[str, Run] | None] = asyncio.Queue()
        sides = {str(i): Evaluation.of(self.keystone, target=target) for i, (target, _) in enumerate(made)}

        async def write() -> None:
            while (one := await ended.get()) is not None:
                await self.store.keep(id, int(one[0]), one_run(one[1]), one[1].case)

        writing = asyncio.create_task(write())
        try:
            found = await run_sides(doc.suite(), sides, parallel=PARALLEL,
                                    told=lambda side, run: ended.put_nowait((side, run)))
            ended.put_nowait(None)
            await writing
            abouts = [_ended(about, found[str(i)]) for i, (_, about) in enumerate(made)]
            await self.store.end(id, "done", sides=abouts, comparison=_compared(abouts, found))
        except asyncio.CancelledError:
            ended.put_nowait(None)
            await asyncio.wait([writing], timeout=5)
            await self.store.end(id, "stopped")
        except Exception:
            log.exception("tests %s broke", id)
            await self.store.end(id, "failed", error="something broke on the server; its log says what")
        finally:
            writing.cancel()
