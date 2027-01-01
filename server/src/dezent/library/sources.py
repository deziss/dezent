"""Pictures and videos from folders on a computer, into the library.

A person connects the Files app (`dezent-files`, docs/files.md) and chooses a folder that the computer has switched on
for pictures and videos. A worker looks at each source that is on every five minutes: it asks the computer for its list,
and takes each file it has not seen yet through `Library.save`, one after another. What it has seen is noted after each
file, so a restart goes on where it stopped and takes nothing twice. It doesn't go by dates: a file that is moved into
the folder keeps its old one. Each source belongs to one person, and its items go to that person's library only.

The address and the key are the connected app's, as the engine keeps them; they are never sent to a browser or written
to a log, and the calls go through keystone's guarded client, which does not follow redirects."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
from collections.abc import AsyncIterator, Mapping
from datetime import datetime
from typing import Any, Literal
from urllib.parse import urlsplit, urlunsplit
from uuid import UUID

import httpx
from fastapi import FastAPI
from keystone.agents import Keystone
from keystone.mcp.config import McpServerConfig
from keystone.mcp.guarded import guarded_client
from keystone.server.errors import Refused
from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client
from psycopg.rows import DictRow
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field

from dezent.database import Database
from dezent.library.service import Library
from dezent.routes import Me

log = logging.getLogger("dezent.library.sources")
APP = "dezent-files"
"""The connected app that is a Files app: the name the preset gives it (web/src/studio/apps/model.ts)."""
LOOK_S = 300.0
"""Between two looks of one source."""
IDLE_S = 30.0
"""How long the worker waits when nothing is due; a source put on or looked at is taken within this."""
PAGE = 200
CAP = 10_000
"""Files counted for an estimate; past this the estimate says it is capped."""
TIMEOUT = httpx.Timeout(10.0, read=60.0)
PAGE_BYTES = 2 << 20
"""Most a page of the list may be; a page of 200 names is far less."""
PICTURES = frozenset({"jpg", "jpeg", "png", "webp"})
VIDEOS = frozenset({"mp4", "mov", "webm"})
NAME = r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"
SWITCH_HELP = "pictures and videos are off for this folder on the computer: see docs/files.md"
SWITCH_ON = "turn on pictures and videos for this folder on the computer: see docs/files.md"
NOT_REACHABLE = "the computer is not reachable; it is tried again in five minutes"
NOT_CONNECTED = "the Files app is not connected: connect it again in Apps"
KEY_REFUSED = "the computer refused the key: connect the Files app again in Apps"
QUOTA = "the library is full: remove something or ask for a bigger quota; the folder is switched off"


class SourceStop(Exception):
    """A look that can't go on. `problem` is said to the person (None: nothing to say, just later); `off` switches the
    source off, as a full library does."""

    def __init__(self, problem: str | None, *, off: bool = False) -> None:
        super().__init__(problem or "")
        self.problem, self.off = problem, off


class Answered(Exception):
    """The computer refused one file: it is counted, and the look goes on with the next one."""

    def __init__(self, status: int, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


class Later(Exception):
    """A file that can't be given now (still being written, or unreadable for the moment): the next look asks again."""


class _Gone(Exception):
    """The source was switched off or removed while it was being looked at: the look ends without a word."""


def _address(url: str, route: str) -> str:
    """The route beside the app's `/mcp` address: the same server, the same path before it."""
    parts = urlsplit(url)
    if not parts.path.endswith("/mcp"):
        raise SourceStop("the address of the Files app does not end in /mcp: connect it again in Apps")
    return urlunsplit(parts._replace(path=parts.path[: -len("/mcp")] + route))


def _may_connect(keystone: Keystone, roles: frozenset[str]) -> bool:
    """Who connects apps is set as `server.mcp_editors` in studio/keystone.yaml; the same roles may add a folder."""
    config = keystone.project.sections.get("server") if keystone.project is not None else None
    return bool(roles & set(getattr(config, "mcp_editors", None) or ()))


def _app(keystone: Keystone) -> McpServerConfig | None:
    """The connected Files app, if there is one: in use by this server and named as the preset names it."""
    if APP not in keystone.mcp.running:
        return None
    return keystone.mcp.servers.get(APP)


async def _folders(url: str, headers: Mapping[str, str]) -> list[dict[str, Any]]:
    """The folders the computer offers, as its `list_folders` tool says them. Only the names and the switch leave."""
    async with (
        streamablehttp_client(url, headers=dict(headers), timeout=10.0, httpx_client_factory=guarded_client) as (
            read,
            write,
            _,
        ),
        ClientSession(read, write) as session,
    ):
        await session.initialize()
        answer = await session.call_tool("list_folders", {})
    found = answer.structuredContent
    if answer.isError or not isinstance(found, dict):
        raise SourceStop(NOT_REACHABLE)
    return [{"name": f["name"], "send_media": bool(f["options"]["send_media"])} for f in found["folders"]]


def _answer(resp: httpx.Response) -> None:
    """The computer's refusal of a list call, as a reason the person can act on."""
    if resp.status_code == 401:
        raise SourceStop(KEY_REFUSED)
    if resp.status_code == 403:
        raise SourceStop(SWITCH_HELP)
    if resp.status_code == 404:
        raise SourceStop("this folder is not in dezent-files any more")
    raise SourceStop(NOT_REACHABLE)


def _mark(item: Mapping[str, Any]) -> str:
    """What a file looked like when it was taken: another size or time makes it a new one."""
    return f"{item['size']} {item['modified']}"


def _kind(name: str) -> Literal["picture", "video"] | None:
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    return "picture" if ext in PICTURES else "video" if ext in VIDEOS else None


class Pick(BaseModel):
    model_config = ConfigDict(extra="forbid")
    app: str = Field(default=APP, max_length=64)
    folder: str = Field(pattern=NAME)


class Add(Pick):
    on: bool = False


class Switch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    on: bool


class Sources:
    def __init__(
        self, db: Database, keystone: Keystone, library: Library, transport: httpx.AsyncBaseTransport | None = None
    ) -> None:
        self.db = db
        self.keystone = keystone
        self.library = library
        self.transport = transport
        """For tests only: what the calls to the computer go through, instead of the guarded client."""
        self._wake = asyncio.Event()
        self._worker: asyncio.Task[None] | None = None

    # --- the worker --------------------------------------------------------------------------------------------------

    async def open(self) -> None:
        self._worker = asyncio.create_task(self._work(), name="library-sources")

    async def close(self) -> None:
        if self._worker is not None:
            self._worker.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await self._worker
            self._worker = None

    def wake(self) -> None:
        self._wake.set()

    async def _work(self) -> None:
        while True:
            try:
                # Not renewed for half an hour (a big video over a slow line): of a server that stopped.
                row = await self.db.row(
                    "UPDATE dezent.library_sources SET claimed_at = now() WHERE id = ("
                    " SELECT id FROM dezent.library_sources WHERE switched_on AND due_at <= now()"
                    " AND (claimed_at IS NULL OR claimed_at < now() - interval '30 minutes')"
                    " ORDER BY due_at LIMIT 1 FOR UPDATE SKIP LOCKED)"
                    " RETURNING id, owner, app, folder, counts"
                )
            except Exception:
                log.exception("the sources could not be read")
                row = None
            if row is None:
                self._wake.clear()
                with contextlib.suppress(TimeoutError):
                    await asyncio.wait_for(self._wake.wait(), IDLE_S)
                continue
            await self._run(row)

    async def _run(self, row: DictRow) -> None:
        problem, off = None, False
        try:
            await self._look(row)
        except _Gone:
            return
        except SourceStop as stop:
            problem, off = stop.problem, stop.off
        except Exception as exc:  # the network, the protocol: the reason stays with the log, not the page
            log.warning("a look at a source failed: %s", type(exc).__name__)
            problem = NOT_REACHABLE
        finally:
            with contextlib.suppress(Exception):
                await self.db.do(
                    "UPDATE dezent.library_sources SET claimed_at = NULL, last_looked_at = now(), problem = %s,"
                    " switched_on = switched_on AND NOT %s, due_at = now() + make_interval(secs => %s) WHERE id = %s",
                    (problem, off, LOOK_S, row["id"]),
                )

    async def _look(self, row: DictRow) -> None:
        await self.keystone.refresh()
        cfg = _app(self.keystone)
        if cfg is None:
            raise SourceStop(NOT_CONNECTED)
        counts = dict(row["counts"] or {})
        known = {
            r["path"]: r["mark"]
            for r in await self.db.rows("SELECT path, mark FROM dezent.library_seen WHERE source = %s", (row["id"],))
        }
        cursor = ""
        async with self._client(cfg.headers) as http:
            while True:
                page = await self._page(http, cfg.url, row["folder"], cursor)
                for item in page["items"]:
                    if known.get(item["path"]) != _mark(item):
                        with contextlib.suppress(Later):
                            await self._take(row, http, cfg.url, item, counts)
                    cursor = item["cursor"]
                if not page["more"] or not page["items"]:
                    return

    def _client(self, headers: Mapping[str, str]) -> httpx.AsyncClient:
        if self.transport is not None:
            return httpx.AsyncClient(headers=dict(headers), timeout=TIMEOUT, transport=self.transport)
        return guarded_client(headers=dict(headers), timeout=TIMEOUT)

    async def _page(self, http: httpx.AsyncClient, url: str, folder: str, after: str) -> dict[str, Any]:
        """One page of the computer's list. Its size is limited while it is read, whatever the length says."""
        params: dict[str, str | int] = {"folder": folder, "limit": PAGE, **({"after": after} if after else {})}
        try:
            async with http.stream("GET", _address(url, "/media"), params=params) as resp:
                if resp.status_code != 200:
                    _answer(resp)
                body = bytearray()
                async for chunk in resp.aiter_bytes():
                    body += chunk
                    if len(body) > PAGE_BYTES:
                        raise SourceStop(NOT_REACHABLE)
        except httpx.HTTPError as exc:
            raise SourceStop(NOT_REACHABLE) from exc
        page: dict[str, Any] = json.loads(body)
        return page

    async def _take(
        self, row: DictRow, http: httpx.AsyncClient, url: str, item: dict[str, Any], counts: dict[str, Any]
    ) -> None:
        path = item["path"]
        name = path.rsplit("/", 1)[-1]
        try:
            _, created = await self.library.save(
                row["owner"],
                name,
                self._bytes(http, url, path),
                int(item["size"]),
                source="computer",
                source_address=f"{row['app']}: {path}",
            )
            outcome, reason = ("taken" if created else "already"), None
        except Refused as exc:
            if exc.code == "library.quota":
                raise SourceStop(QUOTA, off=True) from exc
            outcome, reason = "refused", exc.reason
        except Answered as exc:
            outcome, reason = "refused", exc.reason
        counts[outcome] = int(counts.get(outcome, 0)) + 1
        if reason is not None:
            counts["last_refused"] = f"{path}: {reason}"[:400]
        # Noted with the counts, in one statement, and only while the source is still on: a file that was refused or
        # taken is not asked for again unless it changes, and a restart goes on from here.
        kept = await self.db.row(
            "WITH one AS (UPDATE dezent.library_sources SET counts = %s, claimed_at = now()"
            " WHERE id = %s AND switched_on RETURNING id)"
            " INSERT INTO dezent.library_seen (source, path, mark) SELECT id, %s, %s FROM one"
            " ON CONFLICT (source, path) DO UPDATE SET mark = EXCLUDED.mark RETURNING source",
            (Jsonb(counts), row["id"], path, _mark(item)),
        )
        if kept is None:
            raise _Gone()

    async def _bytes(self, http: httpx.AsyncClient, url: str, path: str) -> AsyncIterator[bytes]:
        async with http.stream("GET", _address(url, "/media/file"), params={"path": path}) as resp:
            if resp.status_code != 200:
                body = (await resp.aread()).decode("utf-8", "replace").strip()[:200]
                if resp.status_code in (401, 403):
                    _answer(resp)
                if resp.status_code == 409 or resp.status_code >= 500:  # the files after it are taken all the same
                    raise Later()
                raise Answered(resp.status_code, body or "the computer refused this file")
            async for chunk in resp.aiter_bytes(64 * 1024):
                yield chunk

    # --- what the pages ask ------------------------------------------------------------------------------------------

    async def listing(self, owner: UUID) -> dict[str, Any]:
        await self.keystone.refresh()
        apps: list[dict[str, Any]] = []
        cfg = _app(self.keystone)
        if cfg is not None:
            try:
                apps.append(
                    {"app": APP, "reachable": True, "problem": None, "folders": await _folders(cfg.url, cfg.headers)}
                )
            except Exception as exc:
                log.warning("the Files app could not list its folders: %s", type(exc).__name__)
                apps.append({"app": APP, "reachable": False, "problem": NOT_REACHABLE, "folders": []})
        rows = await self.db.rows(
            "SELECT * FROM dezent.library_sources WHERE owner = %s ORDER BY added_at, folder", (owner,)
        )
        return {"apps": apps, "sources": [shown(r) for r in rows]}

    async def estimate(self, app: str, folder: str) -> dict[str, Any]:
        """What a source would take at most, before it is switched on: pictures, videos, and the model requests for the
        pictures. A video's requests depend on its length, which is not known before it is taken."""
        cfg = await self._folder(app, folder)
        pictures = videos = seen = 0
        capped = False
        cursor = ""
        async with self._client(cfg.headers) as http:
            while True:
                page = await self._page(http, cfg.url, folder, cursor)
                for item in page["items"]:
                    seen += 1
                    kind = _kind(item["path"])
                    pictures += kind == "picture"
                    videos += kind == "video"
                    cursor = item["cursor"]
                if seen >= CAP and page["more"]:
                    capped = True
                    break
                if not page["more"] or not page["items"]:
                    break
        return {
            "pictures": pictures,
            "videos": videos,
            "capped": capped,
            "requests": self.library.estimate(pictures, []),
            "note": "Each video takes model requests that depend on its length: not known until it is taken.",
        }

    async def _folder(self, app: str, folder: str) -> McpServerConfig:
        """The connected Files app, and the folder on it that has the switch on; else the reason, as a refusal."""
        await self.keystone.refresh()
        cfg = _app(self.keystone) if app == APP else None
        if cfg is None:
            raise Refused(404, "sources.app", NOT_CONNECTED)
        try:
            folders = await _folders(cfg.url, cfg.headers)
        except SourceStop as stop:
            raise Refused(409, "sources.unreachable", stop.problem or NOT_REACHABLE) from stop
        except Exception as exc:
            raise Refused(409, "sources.unreachable", NOT_REACHABLE) from exc
        for one in folders:
            if one["name"] == folder:
                if not one["send_media"]:
                    raise Refused(409, "sources.switch", SWITCH_ON)
                return cfg
        raise Refused(404, "sources.folder", f"the computer has no folder called {folder}")

    async def add(self, owner: UUID, app: str, folder: str, on: bool) -> dict[str, Any]:
        await self._folder(app, folder)
        row = await self.db.row(
            "INSERT INTO dezent.library_sources (owner, app, folder, switched_on) VALUES (%s, %s, %s, %s)"
            " ON CONFLICT (owner, app, folder) DO NOTHING RETURNING *",
            (owner, app, folder, on),
        )
        if row is None:
            raise Refused(409, "sources.exists", "this folder is added already")
        self.wake()
        return shown(row)

    async def switch(self, owner: UUID, source: UUID, on: bool) -> dict[str, Any]:
        row = await self.db.row(
            "UPDATE dezent.library_sources SET switched_on = %s, problem = NULL"
            " WHERE owner = %s AND id = %s RETURNING *",
            (on, owner, source),
        )
        if row is None:
            raise _missing()
        self.wake()
        return shown(row)

    async def look(self, owner: UUID, source: UUID) -> dict[str, Any]:
        row = await self.db.row(
            "UPDATE dezent.library_sources SET due_at = now() WHERE owner = %s AND id = %s RETURNING *", (owner, source)
        )
        if row is None:
            raise _missing()
        self.wake()
        return shown(row)

    async def remove(self, owner: UUID, source: UUID) -> None:
        """The source goes; its items stay in the library, with where they came from."""
        if await self.db.do("DELETE FROM dezent.library_sources WHERE owner = %s AND id = %s", (owner, source)) == 0:
            raise _missing()


def _missing() -> Refused:
    return Refused(404, "sources.not_found", "there is no such source")


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value is not None else None


def shown(row: DictRow) -> dict[str, Any]:
    """What a page may see of a source: no address and no key, only the folder and what happened."""
    counts = row["counts"] or {}
    return {
        "id": str(row["id"]),
        "app": row["app"],
        "folder": row["folder"],
        "on": row["switched_on"],
        "problem": row["problem"],
        "last_looked_at": _iso(row["last_looked_at"]),
        "added_at": _iso(row["added_at"]),
        "counts": {
            "taken": int(counts.get("taken", 0)),
            "already": int(counts.get("already", 0)),
            "refused": int(counts.get("refused", 0)),
            "last_refused": counts.get("last_refused"),
        },
    }


def sources_routes(api: FastAPI, sources: Sources) -> None:
    """`/api/library/sources`: for the person who is signed in only. Adding, estimating and switching on need a role
    that may connect apps."""

    def _check(me: Me, keystone: Keystone) -> None:
        if not _may_connect(keystone, me.roles):
            raise Refused(403, "sources.role", "only a person who may connect apps can add a folder from the computer")

    @api.get("/library/sources")
    async def listed(me: Me) -> dict[str, Any]:
        return await sources.listing(me.id)

    @api.post("/library/sources/estimate")
    async def estimate(body: Pick, me: Me) -> dict[str, Any]:
        _check(me, sources.keystone)
        return await sources.estimate(body.app, body.folder)

    @api.post("/library/sources", status_code=201)
    async def add(body: Add, me: Me) -> dict[str, Any]:
        _check(me, sources.keystone)
        return await sources.add(me.id, body.app, body.folder, body.on)

    @api.post("/library/sources/{source}/switch")
    async def switch(source: UUID, body: Switch, me: Me) -> dict[str, Any]:
        if body.on:
            _check(me, sources.keystone)
        return await sources.switch(me.id, source, body.on)

    @api.post("/library/sources/{source}/look", status_code=202)
    async def look(source: UUID, me: Me) -> dict[str, Any]:
        return await sources.look(me.id, source)

    @api.delete("/library/sources/{source}", status_code=204)
    async def remove(source: UUID, me: Me) -> None:
        await sources.remove(me.id, source)
