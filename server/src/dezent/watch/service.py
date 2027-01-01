"""Watching: a queue of links, each played by a browser of the person's own computer while it records picture and sound.

One watch at a time for each person, in the order asked, with a random pause of 8 to 20 seconds after each; at most
`DEZENT_BROWSERS` run at once, one worker for each. While the person has the browser in hand, their watches wait. The
recording is remuxed (the browser's WebM has no length), saved to the library, and read there. With `keep` off, the
file is deleted once it is read: the item, its details and its thumbnail stay. A failed reading keeps its file.

A restart fails what was playing (its browser is gone with it) and lets what waited go on. Nothing here signs in to a
site, gets round copy protection or a captcha, or hides that it is a program: the engine does the browsing and refuses
what it must."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import random
import time
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Protocol
from uuid import UUID

from keystone.agents import Keystone
from keystone.computer.computers import Recording
from keystone.core.errors import KeystoneError
from keystone.core.principal import Principal
from keystone.server.errors import Refused
from psycopg.rows import DictRow

from dezent.database import Database
from dezent.library import media
from dezent.library.service import Library
from dezent.settings import Settings
from dezent.watch.addresses import checked_site
from dezent.watch.store import ENDED, WatchStore

log = logging.getLogger("dezent.watch")
MOST_MINUTES = 30
DEFAULT_MINUTES = 10
MANY = 20
"""More links than this in one request need a yes to each time."""
PAUSE_S = (8.0, 20.0)
IDLE_S = 2.0
SWEEP_S = 5.0
STOP_S = 1.0
FOLDER = "watching"
GONE = "the item was removed from the library"
RESTARTED = "the server was restarted while this was playing"


class Browsers(Protocol):
    """What the engine's computers do for a watch: the same as `keystone.computers`, which the tests replace."""

    def of(self, person: Principal, thread: str | None = None) -> Any: ...

    async def watch(self, person: Principal, thread: str | None, url: str, length: float) -> Recording: ...

    def fetch(self, person: Principal, thread: str | None, recording: Recording) -> AsyncIterator[bytes]: ...

    async def stop_watch(self, person: Principal, thread: str | None) -> bool: ...

    async def forget_sign_ins(self, person: Principal) -> None: ...


class WatchProblem(KeystoneError):
    code = "watch.problem"


def person(owner: UUID) -> Principal:
    """The keystone principal of a person of this server, as the engine finds their computer by."""
    return Principal(user_id=str(owner), roles=frozenset({"user"}), channel="web")


def why(exc: BaseException) -> str:
    """What went wrong, in the words of the engine or of the library, for the person."""
    if isinstance(exc, Refused):
        return exc.reason
    if isinstance(exc, KeystoneError):
        return f"{exc.message}: {exc.fix}" if exc.fix else exc.message
    return f"{type(exc).__name__}: {exc}"[:400]


class Watch:
    def __init__(
        self,
        db: Database,
        keystone: Keystone,
        library: Library,
        settings: Settings,
        *,
        browsers: Browsers | None = None,
        rng: random.Random | None = None,
    ) -> None:
        self.on = settings.browser == "ready"
        self.browsers = settings.browsers
        self.computers: Browsers = browsers if browsers is not None else keystone.computers
        self.library = library
        self.store = WatchStore(db)
        self.rng = rng or random.Random()  # noqa: S311 - pauses between watches, not secrets
        self._wake = asyncio.Event()
        self._picking = asyncio.Lock()
        """One worker picks at a time: two could start two watches of one person."""
        self._stopping: set[asyncio.Task[None]] = set()
        self._busy: set[UUID] = set()
        self._rest: dict[UUID, float] = {}
        self._tasks: list[asyncio.Task[None]] = []

    # --- running ---------------------------------------------------------------------------------------------

    async def open(self) -> None:
        if not self.on:
            return
        failed = await self.store.end_playing(RESTARTED)
        if failed:
            log.warning("%d watch(es) were playing when the server stopped: they failed", failed)
        self._tasks = [asyncio.create_task(self._work(), name=f"watch-{n}") for n in range(self.browsers)]
        self._tasks.append(asyncio.create_task(self._sweep_forever(), name="watch-sweep"))

    async def close(self) -> None:
        tasks = [*self._tasks, *self._stopping]
        for task in tasks:
            task.cancel()
        for task in tasks:
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await task
        self._tasks = []

    def pause(self) -> float:
        return self.rng.uniform(*PAUSE_S)

    async def _work(self) -> None:
        while True:
            try:
                row = await self._next()
            except Exception:
                log.exception("the watch queue could not be read")
                await asyncio.sleep(IDLE_S)
                continue
            if row is None:
                self._wake.clear()
                with contextlib.suppress(TimeoutError):
                    await asyncio.wait_for(self._wake.wait(), IDLE_S)
                continue
            try:
                await self._play(row)
            finally:
                owner = row["owner"]
                self._busy.discard(owner)
                self._rest[owner] = time.monotonic() + self.pause()
                self._wake.set()

    async def _next(self) -> DictRow | None:
        """The first waiting watch whose person is free: none playing, none resting, none with the browser in hand."""
        async with self._picking:
            now = time.monotonic()
            for row in await self.store.waiting():
                owner = row["owner"]
                if owner in self._busy or self._rest.get(owner, 0.0) > now or self._in_hand(owner):
                    continue
                if await self.store.claim(row["id"]):
                    self._busy.add(owner)
                    return row
            return None

    def _in_hand(self, owner: UUID) -> bool:
        found = self.computers.of(person(owner), None)
        return found is not None and found.hand == "person"

    async def _play(self, row: DictRow) -> None:
        watch, owner = row["id"], row["owner"]
        if row["stop_asked"]:
            await self.store.finish(watch, "stopped")
            return
        try:
            recording = await self.computers.watch(person(owner), None, row["url"], float(row["most_seconds"]))
            saved = await self._keep(watch, owner, recording, row)
            await self.store.finish(
                watch,
                saved.status,
                problem=saved.problem,
                seconds=recording.seconds,
                stopped=recording.stopped,
                item=saved.item,
            )
        except (KeystoneError, Refused) as exc:
            await self.store.finish(watch, "failed", problem=why(exc))
        except Exception as exc:
            log.exception("watch %s failed", watch)
            await self.store.finish(watch, "failed", problem=why(exc))

    async def _keep(self, watch: UUID, owner: UUID, recording: Recording, row: DictRow) -> _Saved:
        """The recording, fetched in pieces, remuxed and saved to the library. Its files are removed after."""
        folder = self.library.folder / str(owner) / FOLDER
        folder.mkdir(parents=True, exist_ok=True)
        raw, ready = folder / f"{watch}.webm", folder / f"{watch}.ready.webm"
        try:
            size = 0
            with open(raw, "wb") as out:  # noqa: ASYNC230 - pieces of up to 64 KB, written as they come
                async for piece in self.computers.fetch(person(owner), None, recording):
                    size += len(piece)
                    if size > media.VIDEO_BYTES:
                        raise WatchProblem("the recording is larger than a video may be", fix="watch a shorter part")
                    out.write(piece)
            if size == 0:
                raise WatchProblem("nothing was recorded", fix="look at the page, and try again")
            await media.remux(raw, ready)
            site = row["site"]
            saved, created = await self.library.save(
                owner,
                f"{site}, {datetime.now(UTC):%Y-%m-%d}",
                _chunks(ready),
                ready.stat().st_size,
                source="browser",
                source_address=row["url"],
            )
            if not created:
                return _Saved("done", "the library had this recording already", saved["id"])
            return _Saved("saving", None, saved["id"])
        finally:
            raw.unlink(missing_ok=True)
            ready.unlink(missing_ok=True)

    # --- what happens to a saved recording --------------------------------------------------------------------------

    async def _sweep_forever(self) -> None:
        while True:
            await asyncio.sleep(SWEEP_S)
            try:
                await self.sweep()
            except Exception:
                log.exception("the watch recordings could not be looked at")

    async def sweep(self) -> None:
        """Those saved and read: done (their file deleted unless kept), or failed (their file kept to read again)."""
        for row in await self.store.saving():
            owner, watch = row["owner"], row["id"]
            if row["item"] is None:
                await self.store.finish(watch, "done", problem=GONE)
                continue
            item = await self.library.store.item(owner, row["item"])
            if item is None:
                await self.store.finish(watch, "done", problem=GONE)
            elif item["status"] in ("waiting", "reading"):
                continue
            elif item["status"] == "failed":
                await self.store.finish(watch, "failed", problem=item["problem"], item=item["id"])
            else:
                if not row["keep"]:
                    await self.library.drop_file(owner, item["id"])
                await self.store.finish(watch, "done", problem=item["problem"], item=item["id"])

    # --- what the routes and the tool ask --------------------------------------------------------------------------

    async def overview(self, owner: UUID) -> dict[str, Any]:
        return {
            "on": self.on,
            "sites": [_site_shown(r) for r in await self.store.agreed(owner)],
            "watches": [shown(r) for r in await self.store.recent(owner, 50)],
            "most_minutes": MOST_MINUTES,
        }

    async def missing_sites(self, owner: UUID, sites: list[str]) -> list[str]:
        """The sites, in order, that the person has not agreed to yet."""
        agreed = await self.store.agreed_among(owner, sites)
        return [s for s in dict.fromkeys(sites) if s not in agreed]

    async def agree(self, owner: UUID, site: str) -> None:
        await self.store.agree(owner, checked_site(site))

    async def unagree(self, owner: UUID, site: str) -> bool:
        return await self.store.unagree(owner, checked_site(site))

    async def start(
        self,
        owner: UUID,
        links: list[tuple[str, str]],
        *,
        minutes: int,
        keep: bool,
        by: str,
        again: bool,
    ) -> list[DictRow]:
        """One watch for each link, queued; a link the library holds already gives that item and plays nothing, unless
        `again`. The sites must be agreed to already (the caller checks, and asks)."""
        most = max(1, min(MOST_MINUTES, minutes)) * 60
        rows: list[DictRow] = []
        queued = False
        for url, site in links:
            held = None if again else await self.library.store.by_address(owner, url)
            values: dict[str, Any] = {"url": url, "site": site, "by": by, "most_seconds": most, "keep": keep}
            if held is not None:
                values |= {"status": "done", "item": held["id"], "ended_at": datetime.now(UTC)}
            else:
                values["status"] = "waiting"
                queued = True
            rows.append(await self.store.add(owner, values))
        if queued:
            self._wake.set()
        return rows

    async def stop(self, owner: UUID, watch: UUID) -> DictRow:
        """Waiting: taken out. Playing: what is there is kept, and read. Ended ones have nothing to stop."""
        found = await self.store.one(owner, watch)
        if found is None:
            raise _missing()
        if found["status"] == "waiting" and await self.store.take_out(owner, watch):
            return await self._found(owner, watch)
        if found["status"] == "playing":
            await self.store.ask_stop(owner, watch)
            try:
                heard = await self.computers.stop_watch(person(owner), None)
            except KeystoneError as exc:
                raise Refused(409, "watch.stop", why(exc)) from exc
            if not heard:  # its page is still loading: the stop is given once there is a recording to end
                task = asyncio.create_task(self._stop_soon(owner, watch), name="watch-stop")
                self._stopping.add(task)
                task.add_done_callback(self._stopping.discard)
            return await self._found(owner, watch)
        raise Refused(409, "watch.over", "it has ended already: there is nothing to stop")

    async def _stop_soon(self, owner: UUID, watch: UUID) -> None:
        while True:
            await asyncio.sleep(STOP_S)
            row = await self.store.one(owner, watch)
            if row is None or row["status"] != "playing":
                return
            with contextlib.suppress(KeystoneError):
                if await self.computers.stop_watch(person(owner), None):
                    return

    async def remove(self, owner: UUID, watch: UUID) -> None:
        found = await self.store.one(owner, watch)
        if found is None:
            raise _missing()
        if not await self.store.delete(owner, watch):
            raise Refused(409, "watch.running", "it is still going: stop it first, or wait until it is read")

    async def forget_sign_ins(self, owner: UUID) -> None:
        await self.computers.forget_sign_ins(person(owner))

    async def _found(self, owner: UUID, watch: UUID) -> DictRow:
        found = await self.store.one(owner, watch)
        assert found is not None
        return found

    async def until_settled(self, owner: UUID, watch: UUID, seconds: float, poll: float = 2.0) -> DictRow:
        """The watch once it has ended, its recording read, or once `seconds` have passed."""
        end = time.monotonic() + seconds
        while True:
            found = await self._found(owner, watch)
            if found["status"] in ENDED or time.monotonic() >= end:
                return found
            await asyncio.sleep(poll)


class _Saved:
    def __init__(self, status: str, problem: str | None, item: Any) -> None:
        self.status, self.problem, self.item = status, problem, item


def _missing() -> Refused:
    return Refused(404, "watch.not_found", "there is no such watch of yours")


def _site_shown(row: DictRow) -> dict[str, Any]:
    return {"site": row["site"], "agreed_at": row["agreed_at"].isoformat()}


def shown(row: DictRow) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "url": row["url"],
        "site": row["site"],
        "by": row["by"],
        "most_seconds": row["most_seconds"],
        "keep": row["keep"],
        "status": row["status"],
        "problem": row["problem"],
        "seconds": row["seconds"],
        "stopped": row["stopped"],
        "item": str(row["item"]) if row["item"] is not None else None,
        "made_at": row["made_at"].isoformat(),
        "ended_at": row["ended_at"].isoformat() if row["ended_at"] is not None else None,
    }


async def _chunks(path: Path) -> AsyncIterator[bytes]:
    with open(path, "rb") as file:  # noqa: ASYNC230 - pieces of 64 KB
        while piece := file.read(64 * 1024):
            yield piece
