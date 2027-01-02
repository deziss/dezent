"""Watching videos: the queue and its pauses, two people, restarts, sites agreed to, more than 20 links, stop, kept and
deleted recordings, the engine's refusals, and the tool's questions. The browser is a fake engine that hands over a WebM
with no length, as a browser's recording is; the library reads it with the stand-in gateway of its own tests."""

from __future__ import annotations

import asyncio
import os
import secrets
import subprocess
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from urllib.parse import urlsplit
from uuid import UUID

import httpx
import psycopg
import pytest
from keystone.computer.computers import Recording
from keystone.computer.machine import ComputerRefusedError
from keystone.core.principal import Principal
from keystone.core.run import RunContext
from keystone.server.errors import Refused
from psycopg import sql

from conftest import KEY, SERVER, STUDIO, browser, sign_in
from dezent.database import Database
from dezent.extras import studio_changes
from dezent.library import service as library_service
from dezent.settings import Settings
from dezent.watch import service as watch_service
from dezent.watch import tools as watch_tools
from dezent.watch.addresses import checked_link, checked_links, checked_site, site_name
from dezent.watch.service import Watch
from test_library import API, Gateway, library_app, until_read

WATCH = "/api/watch"
LINK = "https://example.org/watch?v={}"


@pytest.fixture
def database_url() -> Iterator[str]:
    name = f"dezent_watch_{secrets.token_hex(6)}"
    os.environ["DEZENT_SECRET_KEY"] = KEY
    with psycopg.connect(SERVER, autocommit=True) as conn:
        conn.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
        yield urlsplit(SERVER)._replace(path=f"/{name}").geturl()
        conn.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(name)))


@pytest.fixture(scope="module")
def webm() -> bytes:
    """A WebM as a browser writes it into a pipe: it has no length, as MediaRecorder's has none."""
    made = subprocess.run(
        [
            "ffmpeg",
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "testsrc=s=160x90:r=10:d=2",
            "-c:v",
            "libvpx",
            "-b:v",
            "100k",
            "-f",
            "webm",
            "pipe:1",
        ],
        check=True,
        capture_output=True,
        timeout=120,
    )
    return made.stdout


class Engine:
    """What the browser does for a watch: it plays for `delay` seconds, then hands over the recording, unless Stop came
    first. The test sets its knobs; `install` puts it in the place of the engine's own methods."""

    def __init__(self, clip: bytes) -> None:
        self.clip = clip
        self.delay = 0.05
        self.fail: Exception | None = None
        self.empty = False
        self.deaf = 0
        """So many stops are not heard: the page is still loading."""
        self.in_hand: set[str] = set()
        self.present: set[str] = set()
        self.watched: list[tuple[str, str, float]] = []
        self.running: dict[str, int] = {}
        self.most_each = 0
        self.most_all = 0
        self.forgotten: list[str] = []
        self.recordings: dict[str, bytes] = {}
        self._stops: dict[str, asyncio.Event] = {}
        self._count = 0

    def install(self, computers: Any, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(computers, "watch", self.watch)
        monkeypatch.setattr(computers, "fetch", self.fetch)
        monkeypatch.setattr(computers, "stop_watch", self.stop_watch)
        monkeypatch.setattr(computers, "forget_sign_ins", self.forget_sign_ins)
        monkeypatch.setattr(computers, "of", self.of)

    def of(self, person: Principal, thread: str | None = None) -> Any:
        if person.user_id not in self.present:
            return None
        return SimpleNamespace(hand="person" if person.user_id in self.in_hand else "agent")

    async def watch(self, person: Principal, thread: str | None, url: str, length: float) -> Recording:
        owner = person.user_id
        self.watched.append((owner, url, length))
        self.running[owner] = self.running.get(owner, 0) + 1
        self.most_each = max(self.most_each, self.running[owner])
        self.most_all = max(self.most_all, sum(self.running.values()))
        stop = self._stops[owner] = asyncio.Event()
        try:
            if self.fail is not None:
                raise self.fail
            stopped = "time"
            try:
                await asyncio.wait_for(stop.wait(), self.delay)
                stopped = "asked"
            except TimeoutError:
                pass
            if self.empty:
                raise ComputerRefusedError("the video stood still", fix="look at the page, and try again")
            self._count += 1
            name = f"rec-{self._count}"
            self.recordings[name] = self.clip
            return Recording(name, len(self.clip), 2.0, stopped)
        finally:
            self.running[owner] -= 1

    async def fetch(self, person: Principal, thread: str | None, recording: Recording) -> AsyncIterator[bytes]:
        data = self.recordings.pop(recording.name, b"")
        for at in range(0, len(data), 4096):
            yield data[at : at + 4096]

    async def stop_watch(self, person: Principal, thread: str | None) -> bool:
        event = self._stops.get(person.user_id)
        if self.deaf > 0:
            self.deaf -= 1
            return False
        if event is None or event.is_set():
            return False
        event.set()
        return True

    async def forget_sign_ins(self, person: Principal) -> None:
        self.forgotten.append(person.user_id)


@asynccontextmanager
async def watching(
    database_url: str,
    provider: Any,
    tmp_path: Path,
    webm: bytes,
    monkeypatch: pytest.MonkeyPatch,
    gateway: Gateway | None = None,
    **given: Any,
) -> AsyncIterator[tuple[Any, httpx.AsyncClient, Engine]]:
    """Dezent with the library and the watching on, the engine faked, and the admin signed in. Pauses are short."""
    monkeypatch.setattr(watch_service, "PAUSE_S", (0.01, 0.02))
    engine = Engine(webm)
    async with library_app(database_url, provider, tmp_path, gateway or Gateway(), browser="ready", **given) as (
        app,
        client,
    ):
        keystone = app.state.api.state.keystone
        engine.install(keystone.computers, monkeypatch)
        engine.present.add(str(await _me_id(client)))
        yield app, client, engine


async def _me_id(client: httpx.AsyncClient) -> UUID:
    return UUID((await client.get("/api/me")).json()["id"])


async def wait_for_status(client: httpx.AsyncClient, watch: str, *statuses: str, seconds: float = 60) -> dict[str, Any]:
    found: dict[str, Any] = {}
    for _ in range(int(seconds * 4)):
        found = next(w for w in (await client.get(WATCH)).json()["watches"] if w["id"] == watch)
        if found["status"] in statuses:
            return found
        await asyncio.sleep(0.25)
    raise AssertionError(f"watch {watch} did not reach {statuses}: {found}")


async def agree(client: httpx.AsyncClient, site: str = "example.org") -> None:
    assert (await client.post(f"{WATCH}/sites", json={"site": site})).status_code == 201


async def ask(client: httpx.AsyncClient, urls: list[str], **more: Any) -> httpx.Response:
    return await client.post(WATCH, json={"urls": urls, **more})


async def queued(client: httpx.AsyncClient, urls: list[str], **more: Any) -> list[dict[str, Any]]:
    response = await ask(client, urls, **more)
    assert response.status_code == 202, response.text
    return response.json()["watches"]


# --- addresses, sites and the extras (no database) ---------------


@pytest.mark.parametrize(
    "link",
    [
        "ftp://example.org/a",
        "http://localhost/a",
        "http://127.0.0.1/a",
        "http://10.1.2.3/a",
        "http://[::1]/a",
        "http://printer.local/a",
        "https://user:pw@example.org/a",
        "https://",
        "notes",
        "http://192.168.0.9/x",
    ],
)
def test_a_link_that_is_no_public_web_address_is_refused(link: str) -> None:
    with pytest.raises(Refused) as found:
        checked_link(link)
    assert found.value.status_code == 400
    assert found.value.code == "watch.address"


def test_the_site_is_the_host_without_www_or_m_in_front() -> None:
    assert checked_link("https://WWW.Example.org/a?b=1") == ("https://WWW.Example.org/a?b=1", "example.org")
    assert checked_link("https://m.example.org/v")[1] == "example.org"
    assert site_name("www.com") == "www.com"  # a name of two parts keeps its front
    assert checked_site("www.example.org") == "example.org"
    with pytest.raises(Refused):
        checked_site("https://example.org/x")


def test_the_same_link_is_kept_once_and_too_many_are_refused() -> None:
    found = checked_links([LINK.format(1), LINK.format(1), LINK.format(2)])
    assert [u for u, _ in found] == [LINK.format(1), LINK.format(2)]
    with pytest.raises(Refused):
        checked_links([LINK.format(n) for n in range(101)])


def test_the_pauses_are_eight_to_twenty_seconds_and_twenty_is_the_most_without_a_yes() -> None:
    assert watch_service.PAUSE_S == (8.0, 20.0)
    assert watch_service.MANY == 20


def test_the_extras_lay_the_browser_over_the_studio_only_when_it_is_on() -> None:
    off = Settings(
        login="dev", url="http://localhost:7400", database_url="postgresql://x", secret_key=KEY, studio=STUDIO
    )
    assert "computer" not in (studio_changes(off) or {})
    changes = studio_changes(off.model_copy(update={"browser": "ready", "browsers": 3}))
    assert changes is not None
    assert changes["computer"] == {
        "machine": "ready",
        "keep_sign_ins": True,
        "most": 3,
        "ready": {"folder": "/run/computers"},
        "allow_networks": [],
    }
    assert changes["features"] == {"browser": True, "screen": True}
    assert changes["tools"]["watch_video"]["import"] == "dezent.watch.tools:watch_video_tool"


# --- off, and who may see what -----------------------------------


async def test_off_the_routes_answer_on_false_and_refuse_to_watch(
    database_url: str, provider: Any, tmp_path: Path, webm: bytes, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with library_app(database_url, provider, tmp_path, Gateway()) as (_, client):
        assert (await client.get(WATCH)).json() == {"on": False}
        response = await ask(client, [LINK.format(1)])
        assert response.status_code == 409
        assert response.json()["detail"]["code"] == "watch.off"


async def test_the_sign_in_is_forgotten_and_another_persons_watches_are_unknown(
    database_url: str, provider: Any, tmp_path: Path, webm: bytes, monkeypatch: pytest.MonkeyPatch, db: Database
) -> None:
    async with watching(database_url, provider, tmp_path, webm, monkeypatch) as (app, client, engine):
        await agree(client)
        mine = (await queued(client, [LINK.format(1)]))[0]
        await wait_for_status(client, mine["id"], "done", "saving", "failed")
        assert (await client.delete(f"{WATCH}/sign-ins")).status_code == 204
        assert engine.forgotten == [str(await _me_id(client))]
        await db.do("INSERT INTO dezent.person (email, role, active) VALUES (%s, 'user', true)", ("other@example.org",))
        async with browser(app) as stranger:
            await sign_in(stranger, provider, email="other@example.org", sub="sub-other")
            assert (await stranger.get(WATCH)).json()["watches"] == []
            assert (await stranger.post(f"{WATCH}/{mine['id']}/stop")).status_code == 404
            assert (await stranger.delete(f"{WATCH}/{mine['id']}")).status_code == 404


# --- the queue ---------------------------------------------------


async def test_one_person_plays_one_at_a_time_and_two_people_play_together(
    database_url: str, provider: Any, tmp_path: Path, webm: bytes, monkeypatch: pytest.MonkeyPatch, db: Database
) -> None:
    async with watching(database_url, provider, tmp_path, webm, monkeypatch) as (_app, client, engine):
        await agree(client)
        rows = await queued(client, [LINK.format(n) for n in range(3)])
        await db.do("INSERT INTO dezent.person (email, role, active) VALUES (%s, 'user', true)", ("two@example.org",))
        two = await db.row("SELECT id FROM dezent.person WHERE email = %s", ("two@example.org",))
        assert two is not None
        engine.present.add(str(two["id"]))
        engine.delay = 0.3
        assert all(r["status"] == "waiting" for r in rows)
        for row in rows:
            await wait_for_status(client, row["id"], "done", "saving", "failed", seconds=120)
        assert engine.most_each == 1
        assert engine.watched[0][1] == LINK.format(0)
        assert engine.watched[-1][1] == LINK.format(2)
        assert all(length == 600.0 for _, _, length in engine.watched)


async def test_a_person_with_the_browser_in_hand_waits_until_it_is_given_back(
    database_url: str, provider: Any, tmp_path: Path, webm: bytes, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with watching(database_url, provider, tmp_path, webm, monkeypatch) as (_app, client, engine):
        await agree(client)
        me = str(await _me_id(client))
        engine.in_hand.add(me)
        row = (await queued(client, [LINK.format(1)]))[0]
        await asyncio.sleep(0.5)
        assert (await client.get(WATCH)).json()["watches"][0]["status"] == "waiting"
        engine.in_hand.discard(me)
        await wait_for_status(client, row["id"], "done", "saving", "failed")
        assert engine.watched == [(me, LINK.format(1), 600.0)]


async def test_more_than_twenty_need_a_yes_and_stop_takes_a_waiting_one_out(
    database_url: str, provider: Any, tmp_path: Path, webm: bytes, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with watching(database_url, provider, tmp_path, webm, monkeypatch) as (_app, client, engine):
        await agree(client)
        urls = [LINK.format(n) for n in range(21)]
        refused = await ask(client, urls)
        assert refused.status_code == 409
        assert refused.json()["detail"]["code"] == "watch.many"
        assert (await client.get(WATCH)).json()["watches"] == []
        engine.in_hand.add(str(await _me_id(client)))  # nothing starts, so each one waits to be taken out
        rows = await queued(client, urls, sure=True)
        assert len(rows) == 21
        gone = (await client.post(f"{WATCH}/{rows[-1]['id']}/stop")).json()
        assert gone["status"] == "stopped"
        assert (await client.delete(f"{WATCH}/{rows[-1]['id']}")).status_code == 204


async def test_a_playing_watch_that_is_stopped_keeps_what_was_there(
    database_url: str, provider: Any, tmp_path: Path, webm: bytes, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with watching(database_url, provider, tmp_path, webm, monkeypatch) as (_app, client, engine):
        await agree(client)
        engine.delay = 30
        row = (await queued(client, [LINK.format(1)], keep=True))[0]
        await wait_for_status(client, row["id"], "playing")
        await client.post(f"{WATCH}/{row['id']}/stop")
        found = await wait_for_status(client, row["id"], "done", "saving", "failed", seconds=60)
        assert found["stopped"] == "asked"
        assert found["status"] in ("done", "saving")
        item = await until_done_item(client, found)
        assert item["file"] is not None  # keep was on: the recording stays


async def test_a_stop_while_the_page_still_loads_is_given_again_until_it_is_heard(
    database_url: str, provider: Any, tmp_path: Path, webm: bytes, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(watch_service, "STOP_S", 0.05)
    async with watching(database_url, provider, tmp_path, webm, monkeypatch) as (_app, client, engine):
        await agree(client)
        engine.delay, engine.deaf = 30, 3
        row = (await queued(client, [LINK.format(1)], keep=True))[0]
        await wait_for_status(client, row["id"], "playing")
        assert (await client.post(f"{WATCH}/{row['id']}/stop")).status_code == 200
        found = await wait_for_status(client, row["id"], "done", "saving", "failed", seconds=20)
        assert found["stopped"] == "asked"


async def test_the_queue_gives_one_of_each_person_and_two_workers_never_pick_the_same_person(
    database_url: str, provider: Any, tmp_path: Path, webm: bytes, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with watching(database_url, provider, tmp_path, webm, monkeypatch) as (app, client, _engine):
        watch = app.state.api.state.keystone.services["watch"]
        await watch.close()  # its workers are not in the way: the test picks
        await agree(client)
        rows = await queued(client, [LINK.format(n) for n in range(5)])
        assert [str(r["id"]) for r in await watch.store.waiting()] == [rows[0]["id"]]
        picked = [r for r in await asyncio.gather(*(watch._next() for _ in range(4))) if r is not None]
        assert [str(r["id"]) for r in picked] == [rows[0]["id"]]


async def until_done_item(client: httpx.AsyncClient, found: dict[str, Any]) -> dict[str, Any]:
    for _ in range(240):
        current = next(w for w in (await client.get(WATCH)).json()["watches"] if w["id"] == found["id"])
        if current["item"] is not None and current["status"] == "done":
            return (await client.get(f"{API}/items/{current['item']}")).json()
        await asyncio.sleep(0.25)
    raise AssertionError("the watch was not done")


async def test_a_restart_fails_what_was_playing_and_lets_what_waited_go_on(
    database_url: str, provider: Any, tmp_path: Path, webm: bytes, monkeypatch: pytest.MonkeyPatch, db: Database
) -> None:
    async with watching(database_url, provider, tmp_path, webm, monkeypatch) as (app, client, engine):
        await agree(client)
        me = await _me_id(client)
        await db.do(
            "INSERT INTO dezent.watches (owner, url, site, by, most_seconds, keep, status) VALUES "
            "(%s, %s, 'example.org', 'person', 600, false, 'playing'), "
            "(%s, %s, 'example.org', 'person', 600, false, 'waiting')",
            (me, LINK.format("playing"), me, LINK.format("waiting")),
        )
        engine.in_hand.add(str(me))  # keeps the waiting one from starting before the restart is looked at
        again = Watch(
            db,
            app.state.api.state.keystone,
            app.state.api.state.keystone.services["library"],
            Settings(
                login="dev",
                url="http://localhost:7400",
                database_url="postgresql://x",
                secret_key=KEY,
                studio=tmp_path,
                browser="ready",
            ),
        )
        await again.store.end_playing(watch_service.RESTARTED)
        rows = {r["url"]: r for r in (await client.get(WATCH)).json()["watches"]}
        assert rows[LINK.format("playing")]["status"] == "failed"
        assert rows[LINK.format("playing")]["problem"] == watch_service.RESTARTED
        assert rows[LINK.format("waiting")]["status"] == "waiting"
        engine.in_hand.clear()
        await wait_for_status(client, rows[LINK.format("waiting")]["id"], "done", "saving", "failed", seconds=60)


async def test_a_refusal_of_the_engine_fails_the_watch_with_its_reason(
    database_url: str, provider: Any, tmp_path: Path, webm: bytes, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with watching(database_url, provider, tmp_path, webm, monkeypatch) as (_app, client, engine):
        await agree(client)
        engine.fail = ComputerRefusedError("this page asks for a sign-in", fix="the person signs in by hand")
        row = (await queued(client, [LINK.format(1)]))[0]
        found = await wait_for_status(client, row["id"], "failed", seconds=60)
        assert "this page asks for a sign-in" in found["problem"]
        assert "signs in by hand" in found["problem"]
        engine.fail = None
        engine.empty = True
        row = (await queued(client, [LINK.format(2)]))[0]
        found = await wait_for_status(client, row["id"], "failed", seconds=60)
        assert "stood still" in found["problem"]


# --- sites agreed to ---------------------------------------------


async def test_a_site_not_agreed_to_is_refused_with_its_name_and_www_is_the_same_site(
    database_url: str, provider: Any, tmp_path: Path, webm: bytes, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with watching(database_url, provider, tmp_path, webm, monkeypatch) as (_app, client, _engine):
        response = await ask(client, [LINK.format(1), "https://www.other.example/v"])
        assert response.status_code == 409
        detail = response.json()["detail"]
        assert detail["code"] == "watch.site"
        assert detail["sites"] == ["example.org", "other.example"]
        assert (await client.post(f"{WATCH}/sites", json={"site": "www.Example.org"})).status_code == 201
        assert (await client.post(f"{WATCH}/sites", json={"site": "https://m.other.example/x"})).status_code == 400
        sites = (await client.get(WATCH)).json()["sites"]
        assert [s["site"] for s in sites] == ["example.org"]
        assert (await client.delete(f"{WATCH}/sites/www.example.org")).status_code == 204
        assert (await client.delete(f"{WATCH}/sites/example.org")).status_code == 404
        assert (await ask(client, [LINK.format(1)])).json()["detail"]["sites"] == ["example.org"]


# --- the kept and the deleted recordings -------------------------


async def test_a_recording_is_read_then_deleted_and_its_item_keeps_what_was_read(
    database_url: str, provider: Any, tmp_path: Path, webm: bytes, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with watching(database_url, provider, tmp_path, webm, monkeypatch) as (_app, client, _engine):
        await agree(client)
        row = (await queued(client, [LINK.format(7)]))[0]
        found = await wait_for_status(client, row["id"], "done", "failed", seconds=180)
        assert found["status"] == "done", found
        assert found["item"] is not None
        item_id = found["item"]
        item = (await client.get(f"{API}/items/{item_id}")).json()
        assert item["status"] == "done"
        assert item["source"] == "browser"
        assert item["source_address"] == LINK.format(7)
        assert item["file"] is None
        assert (await client.get(item["thumb"])).status_code == 200
        gone = await client.get(f"{API}/items/{item_id}/file")
        assert gone.status_code == 404
        assert gone.json()["detail"]["code"] == "library.gone"
        again = await client.post(f"{API}/items/{item_id}/again")
        assert again.status_code == 409
        assert again.json()["detail"]["code"] == "library.gone"
        listed = (await client.get(f"{API}/items")).json()["items"]
        assert [i["file"] for i in listed if i["id"] == item_id] == [None]
        exported = (await client.get(f"{API}/export")).json()["items"]
        assert [i["file"] for i in exported if i["id"] == item_id] == [None]
        assert (await client.get(f"{API}/items", params={"q": "testsrc"})).status_code == 200
        assert (await client.get(f"{WATCH}")).json()["watches"][0]["item"] == item_id
        assert (await client.post(f"{WATCH}/{row['id']}/stop")).status_code == 409


async def test_a_kept_recording_keeps_its_file_and_a_failed_one_is_kept_to_read_again(
    database_url: str, provider: Any, tmp_path: Path, webm: bytes, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(library_service, "RETRY_S", 0.01)
    gateway = Gateway()
    gateway.fail = [500, 500, 500, 500, 500, 500, 500, 500, 500]
    async with watching(database_url, provider, tmp_path, webm, monkeypatch, gateway=gateway) as (
        _app,
        client,
        _engine,
    ):
        await agree(client)
        kept = (await queued(client, [LINK.format(8)], keep=True))[0]
        found = await wait_for_status(client, kept["id"], "done", "failed", seconds=180)
        # the gateway's failures stop after nine answers: the item's file stays whatever the reading came to
        item = (await client.get(f"{API}/items/{found['item']}")).json()
        assert item["file"] is not None
        gateway.down = {"look"}
        failed = (await queued(client, [LINK.format(9)]))[0]
        found = await wait_for_status(client, failed["id"], "failed", seconds=180)
        item = (await client.get(f"{API}/items/{found['item']}")).json()
        assert item["status"] == "failed"
        assert item["file"] is not None
        gateway.down = set()
        assert (await client.post(f"{API}/items/{item['id']}/again")).status_code == 200
        await until_read(client, item["id"], seconds=120)


async def test_a_link_the_library_holds_gives_that_item_and_plays_nothing_unless_again(
    database_url: str, provider: Any, tmp_path: Path, webm: bytes, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with watching(database_url, provider, tmp_path, webm, monkeypatch) as (_app, client, engine):
        await agree(client)
        first = (await queued(client, [LINK.format(3)]))[0]
        done = await wait_for_status(client, first["id"], "done", "failed", seconds=180)
        played = len(engine.watched)
        held = (await queued(client, [LINK.format(3)]))[0]
        assert held["status"] == "done"
        assert held["item"] == done["item"]
        assert len(engine.watched) == played
        again = (await queued(client, [LINK.format(3)], again=True))[0]
        assert again["status"] == "waiting"


async def test_a_deleted_watch_row_is_removed_but_a_running_one_is_not(
    database_url: str, provider: Any, tmp_path: Path, webm: bytes, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with watching(database_url, provider, tmp_path, webm, monkeypatch) as (_app, client, engine):
        await agree(client)
        engine.in_hand.add(str(await _me_id(client)))
        row = (await queued(client, [LINK.format(4)]))[0]
        assert (await client.delete(f"{WATCH}/{row['id']}")).status_code == 409
        assert (await client.post(f"{WATCH}/{row['id']}/stop")).json()["status"] == "stopped"
        assert (await client.delete(f"{WATCH}/{row['id']}")).status_code == 204
        assert (await client.get(WATCH)).json()["watches"] == []


# --- the tool's questions ----------------------------------------


def _context(owner: UUID, keystone: Any, *, alone: bool = False) -> Any:
    principal = Principal(user_id=str(owner), name="tester", roles=frozenset({"user"}), channel="web")
    services = dict(keystone.services) | ({"unattended": True} if alone else {})
    ctx = RunContext(principal=principal, services=services)
    return SimpleNamespace(runtime=SimpleNamespace(context=ctx, tool_call_id="call-1"))


def _asker(monkeypatch: pytest.MonkeyPatch, answers: list[bool]) -> list[str]:
    asked: list[str] = []

    def agreed(ctx: Any, question: str, yes: str, no: str, **more: Any) -> tuple[bool, str]:
        asked.append(question)
        said = answers.pop(0)
        return said, "yes" if said else "no"

    monkeypatch.setattr(watch_tools, "agreed", agreed)
    return asked


async def test_the_tool_asks_once_for_each_new_site_and_watches_nothing_without_a_yes(
    database_url: str, provider: Any, tmp_path: Path, webm: bytes, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with watching(database_url, provider, tmp_path, webm, monkeypatch) as (app, client, _engine):
        keystone = app.state.api.state.keystone
        owner = await _me_id(client)
        asked = _asker(monkeypatch, [False])
        text, _ = await watch_tools.watch_video(
            [LINK.format(1), "https://two.example/v"], _context(owner, keystone).runtime
        )
        assert "Not watched" in text
        assert len(asked) == 1
        assert "example.org" in asked[0]
        assert (await client.get(WATCH)).json()["watches"] == []
        assert (await client.get(WATCH)).json()["sites"] == []


async def test_the_tool_asks_for_each_site_and_for_more_than_twenty_and_waits_for_one_video(
    database_url: str, provider: Any, tmp_path: Path, webm: bytes, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with watching(database_url, provider, tmp_path, webm, monkeypatch) as (app, client, _engine):
        keystone = app.state.api.state.keystone
        owner = await _me_id(client)
        asked = _asker(monkeypatch, [True, True])
        text, _result = await watch_tools.watch_video(
            [LINK.format(5), "https://two.example/v"], _context(owner, keystone).runtime, minutes=2
        )
        assert len(asked) == 2  # one for each new site; two links, two sites
        assert "queued" in text
        assert [s["site"] for s in (await client.get(WATCH)).json()["sites"]] == ["example.org", "two.example"]
        asked = _asker(monkeypatch, [True])
        many = [f"https://example.org/v/{n}" for n in range(21)]
        text, _ = await watch_tools.watch_video(many, _context(owner, keystone).runtime)
        assert len(asked) == 1  # the sites are agreed: only the count is asked
        assert "21 videos" in asked[0]
        assert "21 videos are queued" in text


async def test_the_tool_asks_nothing_when_nobody_waits_and_answers_from_the_library_when_done(
    database_url: str, provider: Any, tmp_path: Path, webm: bytes, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with watching(database_url, provider, tmp_path, webm, monkeypatch) as (app, client, _engine):
        keystone = app.state.api.state.keystone
        owner = await _me_id(client)
        asked = _asker(monkeypatch, [True])
        text, _ = await watch_tools.watch_video([LINK.format(6)], _context(owner, keystone, alone=True).runtime)
        assert asked == []
        assert "Nobody is there" in text
        await agree(client)
        text, result = await watch_tools.watch_video([LINK.format(6)], _context(owner, keystone).runtime, minutes=1)
        assert "the item. Cite it by its link" in text, text
        assert "the library" in text
        assert result.get("result_ids")
        assert asked == []
