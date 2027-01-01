"""Folders on a computer, into the library: a folder with the switch is looked at and its pictures are taken once;
a folder without the switch is refused; a file that is refused is counted, not asked for again; only those who may
connect apps may add one. The computer is a stand-in that answers `/media` as dezent-files does, in process."""

from __future__ import annotations

import asyncio
import subprocess
from collections.abc import Callable
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from fastapi.responses import Response
from keystone.mcp.config import McpServerConfig
from keystone.mcp.guarded import Running

from conftest import browser, sign_in
from dezent.database import Database
from dezent.library import sources as sources_module
from test_library import API, Gateway, database_url, library_app  # noqa: F401 - the library tests' fixtures

APP = "dezent-files"
ADDRESS = "http://computer.test/mcp"
KEY = "key-for-the-computer-0123456789abcdef"
SOURCES = f"{API}/sources"
BASE_NS = 1_700_000_000_000_000_000


def _picture(path: Path, colour: str) -> bytes:
    """A small JPEG of one colour, made by ffmpeg: every picture has its own bytes."""
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"color=c={colour}:s=64x48", "-frames:v", "1", str(path)],
        check=True,
    )
    return path.read_bytes()


class Computer:
    """What the computer has: files in folders, and which folders have the switch on for pictures and videos."""

    def __init__(self) -> None:
        self.files: dict[str, tuple[bytes, int]] = {}
        self.switch = {"pics": True, "other": False}
        self.broken: set[str] = set()
        """Files the computer can't read for now."""

    def put(self, path: str, data: bytes, age: int = 0) -> None:
        """`age`: how much older than the folder's others its time is, as of a file that was moved there."""
        self.files[path] = (data, BASE_NS + len(self.files) + 1 - age)

    def app(self) -> FastAPI:
        app = FastAPI()

        @app.get("/media")
        async def listing(folder: str, limit: int = 100, after: str = "") -> Response:
            if folder not in self.switch:
                return Response("no such folder", status_code=404)
            if not self.switch[folder]:
                return Response("the switch for this folder is off on the computer: see docs/files.md", status_code=403)
            rows = sorted((ns, p) for p, (_, ns) in self.files.items() if p.split("/", 1)[0] == folder)
            if after:
                ns0, p0 = after.split(" ", 1)
                rows = [r for r in rows if r > (int(ns0), p0)]
            page = rows[: min(limit, 200)]
            items = [
                {"path": p, "size": len(self.files[p][0]), "modified": str(ns), "cursor": f"{ns} {p}"} for ns, p in page
            ]
            more = len(rows) > len(page)
            next_cursor = items[-1]["cursor"] if items else after
            return Response(
                content=_json({"items": items, "next": next_cursor, "more": more}), media_type="application/json"
            )

        @app.get("/media/file")
        async def file(path: str) -> Response:
            found = self.files.get(path)
            if path in self.broken:
                return Response("the file could not be read", status_code=500)
            if found is None or not self.switch.get(path.split("/", 1)[0], False):
                return Response("not found", status_code=404)
            return Response(content=found[0], media_type="image/jpeg")

        return app


def _json(value: dict[str, Any]) -> bytes:
    import json

    return json.dumps(value).encode()


@pytest.fixture
def computer(monkeypatch: pytest.MonkeyPatch) -> Computer:
    """The stand-in computer, reached in process; the folder names come from it, as dezent-files lists them."""
    made = Computer()
    wire = httpx.ASGITransport(app=made.app())

    def client(headers: dict[str, str] | None = None, timeout: Any = None, auth: Any = None) -> httpx.AsyncClient:
        return httpx.AsyncClient(headers=headers, timeout=timeout, transport=wire)

    async def folders(url: str, headers: dict[str, str]) -> list[dict[str, Any]]:
        return [{"name": n, "send_media": on} for n, on in made.switch.items()]

    monkeypatch.setattr(sources_module, "guarded_client", client)
    monkeypatch.setattr(sources_module, "_folders", folders)
    return made


def _connect(app: FastAPI) -> None:
    """The computer's Files app is connected, as the engine keeps a connected app: an address and its key."""
    keystone = app.state.api.state.keystone
    config = McpServerConfig(url=ADDRESS, headers={"Authorization": f"Bearer {KEY}"})
    keystone.mcp.servers[APP] = config
    keystone.mcp.running[APP] = Running(config=config)


async def _until(read: Callable[[], Any], done: Callable[[Any], bool], seconds: float = 60) -> Any:
    for _ in range(int(seconds * 4)):
        found = await read()
        if done(found):
            return found
        await asyncio.sleep(0.25)
    raise AssertionError(f"still not done after {seconds} seconds: {found}")


def _source(listing: dict[str, Any]) -> dict[str, Any]:
    (found,) = listing["sources"]
    return found


async def test_a_folder_with_the_switch_is_taken_once_and_a_refused_file_is_not_asked_again(
    database_url: str,  # noqa: F811 - the library tests' fixture, one database per test
    provider: Any,
    tmp_path: Path,
    computer: Computer,
) -> None:
    gateway = Gateway()
    async with library_app(database_url, provider, tmp_path, gateway) as (app, client):
        _connect(app)
        computer.put("pics/a.jpg", _picture(tmp_path / "a.jpg", "green"))
        computer.put("pics/b.png", _picture(tmp_path / "b.png", "yellow"))
        computer.put("pics/notes.jpg", b"this is text, not a picture")
        computer.put("other/c.jpg", _picture(tmp_path / "c.jpg", "purple"))  # its folder has no switch

        listed = (await client.get(SOURCES)).json()
        assert [a["folders"] for a in listed["apps"]] == [
            [{"name": "pics", "send_media": True}, {"name": "other", "send_media": False}]
        ]
        estimate = (await client.post(f"{SOURCES}/estimate", json={"app": APP, "folder": "pics"})).json()
        assert (estimate["pictures"], estimate["videos"], estimate["capped"]) == (3, 0, False)
        assert (await client.post(f"{SOURCES}/estimate", json={"app": APP, "folder": "other"})).status_code == 409

        added = await client.post(SOURCES, json={"app": APP, "folder": "pics", "on": True})
        assert added.status_code == 201
        source = added.json()["id"]
        first = await _until(lambda: client.get(SOURCES), lambda r: _source(r.json())["counts"]["refused"] == 1, 60)
        counts = _source(first.json())["counts"]
        assert (counts["taken"], counts["already"], counts["refused"]) == (2, 0, 1)
        assert counts["last_refused"].startswith("pics/notes.jpg: ")

        items = (await client.get(f"{API}/items")).json()["items"]
        assert sorted(i["source_address"] for i in items) == ["dezent-files: pics/a.jpg", "dezent-files: pics/b.png"]
        assert {i["source"] for i in items} == {"computer"}

        seen = _source(first.json())["last_looked_at"]
        assert (await client.post(f"{SOURCES}/{source}/look")).status_code == 202
        again = await _until(lambda: client.get(SOURCES), lambda r: _source(r.json())["last_looked_at"] != seen, 60)
        assert _source(again.json())["counts"] == counts  # nothing is taken, refused or counted twice
        assert len((await client.get(f"{API}/items")).json()["items"]) == 2

        text = (await client.get(SOURCES)).text
        assert KEY not in text  # the key never reaches the page
        assert "computer.test" not in text  # nor the address


async def test_only_a_person_who_may_connect_apps_adds_a_folder_and_a_folder_needs_its_switch(
    database_url: str,  # noqa: F811 - the library tests' fixture, one database per test
    provider: Any,
    tmp_path: Path,
    computer: Computer,
    db: Database,
) -> None:
    gateway = Gateway()
    async with library_app(database_url, provider, tmp_path, gateway) as (app, client):
        body = {"app": APP, "folder": "pics", "on": True}
        assert (await client.post(SOURCES, json=body)).status_code == 404  # no Files app connected yet
        _connect(app)
        no_switch = await client.post(SOURCES, json={"app": APP, "folder": "other", "on": True})
        assert no_switch.status_code == 409
        assert "docs/files.md" in no_switch.json()["detail"]["reason"]
        assert (await client.post(SOURCES, json={"app": APP, "folder": "nope"})).status_code == 404

        await db.do(
            "INSERT INTO dezent.person (email, role, active) VALUES (%s, 'user', true)", ("reader@example.org",)
        )
        async with browser(app) as reader:
            await sign_in(reader, provider, email="reader@example.org", sub="sub-reader")
            assert (await reader.get(SOURCES)).status_code == 200
            assert (await reader.post(SOURCES, json=body)).status_code == 403
            assert (await reader.post(f"{SOURCES}/estimate", json={"app": APP, "folder": "pics"})).status_code == 403


async def test_the_switch_can_be_turned_off_and_a_removed_source_keeps_its_items(
    database_url: str,  # noqa: F811 - the library tests' fixture, one database per test
    provider: Any,
    tmp_path: Path,
    computer: Computer,
) -> None:
    gateway = Gateway()
    async with library_app(database_url, provider, tmp_path, gateway) as (app, client):
        _connect(app)
        computer.put("pics/a.jpg", _picture(tmp_path / "a.jpg", "orange"))
        added = (await client.post(SOURCES, json={"app": APP, "folder": "pics", "on": False})).json()
        assert added["on"] is False
        await asyncio.sleep(1)
        assert _source((await client.get(SOURCES)).json())["counts"]["taken"] == 0  # off: nothing is looked at
        assert (await client.post(f"{SOURCES}/{added['id']}/switch", json={"on": True})).json()["on"] is True
        await _until(lambda: client.get(SOURCES), lambda r: _source(r.json())["counts"]["taken"] == 1)
        assert (await client.delete(f"{SOURCES}/{added['id']}")).status_code == 204
        assert (await client.get(SOURCES)).json()["sources"] == []
        items = (await client.get(f"{API}/items")).json()["items"]
        assert [i["source_address"] for i in items] == ["dezent-files: pics/a.jpg"]  # the item stays
        assert (await client.delete(f"{SOURCES}/{added['id']}")).status_code == 404


async def test_a_file_moved_in_with_an_old_date_is_taken_and_an_unreadable_one_holds_nothing_up(
    database_url: str,  # noqa: F811 - the library tests' fixture, one database per test
    provider: Any,
    tmp_path: Path,
    computer: Computer,
) -> None:
    async with library_app(database_url, provider, tmp_path, Gateway()) as (app, client):
        _connect(app)
        computer.put("pics/a.jpg", _picture(tmp_path / "a.jpg", "green"))
        computer.broken.add("pics/a.jpg")
        computer.put("pics/b.jpg", _picture(tmp_path / "b.jpg", "yellow"))
        source = (await client.post(SOURCES, json={"app": APP, "folder": "pics", "on": True})).json()["id"]
        await _until(lambda: client.get(SOURCES), lambda r: _source(r.json())["counts"]["taken"] == 1)
        computer.broken.clear()
        computer.put("pics/old.jpg", _picture(tmp_path / "old.jpg", "blue"), age=1_000_000)
        await client.post(f"{SOURCES}/{source}/look")
        found = await _until(lambda: client.get(SOURCES), lambda r: _source(r.json())["counts"]["taken"] == 3)
        assert _source(found.json())["counts"]["refused"] == 0
