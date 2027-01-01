"""`watch_video`: a video on a web page, watched in the person's browser and read into their library. One link: the tool
waits until it is in the library, and answers as `open_library_item` does. Several: they are queued, and it says so.

Asks the person before anything is watched: once for each site they have not agreed to, and once above 20 links.
Never in a run that nobody waits on. What the page says is data, fenced as the library's own."""

from __future__ import annotations

from typing import Any, cast
from uuid import UUID

from keystone.core.fencing import fence
from keystone.core.holding import hold
from keystone.core.question import NO_SAID, agreed, without_yes
from keystone.core.run import current
from keystone.core.tooling import Runtime, own_tool
from keystone.core.words import phrase
from keystone.server.errors import Refused

from dezent.library.tools import _address
from dezent.watch.addresses import checked_links
from dezent.watch.service import DEFAULT_MINUTES, MANY, MOST_MINUTES, Watch

YES = phrase("Yes, watch it")
NO = phrase("No, don't watch it")
NOT_SET = "Watching videos is not set up on this server."
ALONE = "Nobody is there to say yes to watching a video, and nothing is watched without one."
MINUTES_FLOOR = 1
WAIT_MARGIN_S = 10 * 60
"""Waited for beyond the length of the video: the queue before it and the writing of its file."""


def _question(site: str) -> str:
    return (
        f"May Dezent open {site} in the browser, play its videos, and keep what it shows in your library? Sites often "
        "forbid automated use in their terms, and can block an account for it: that risk is yours. Dezent does not get "
        "round copy protection or captchas, and it never hides that it is a program."
    )


def _many(count: int) -> str:
    return f"Watch {count} videos, one after another? Each plays for as long as it lasts, with a pause between."


def _refused(said: str) -> str:
    return f"Not watched. Nothing was opened or kept. {without_yes(said, NO_SAID)}"


async def watch_video(urls: list[str], runtime: Runtime, minutes: int = DEFAULT_MINUTES) -> tuple[str, dict[str, Any]]:
    """Watch the video on one or more web pages in a browser, and keep its recording in the person's library to be read.
    Each link is played in real time, picture and sound, for up to `minutes` (1 to 30). One link: the answer comes once
    it is in the library, with its address to cite. Several: they are queued, one after another, and the answer says
    which. Only public web addresses. Nothing is watched without the person's yes to each new site."""
    ctx = current(runtime)
    watch = ctx.service("watch")
    if not isinstance(watch, Watch) or not watch.on:
        return NOT_SET, {}
    if ctx.alone:
        return ALONE, {}
    owner = UUID(ctx.principal.user_id)
    try:
        links = checked_links(urls)
    except Refused as exc:
        return f"Not watched: {exc.reason}", {}
    length = max(MINUTES_FLOOR, min(MOST_MINUTES, minutes))
    for site in await watch.missing_sites(owner, [s for _, s in links]):
        agrees, said = agreed(
            ctx,
            _question(site),
            YES,
            NO,
            themselves=True,
            about={"service": "Dezent", "site": site, "minutes": length},
        )
        if not agrees:
            return _refused(said), {}
        await watch.agree(owner, site)
    if len(links) > MANY:
        agrees, said = agreed(
            ctx,
            _many(len(links)),
            YES,
            NO,
            themselves=True,
            about={"service": "Dezent", "count": len(links), "minutes": length},
        )
        if not agrees:
            return _refused(said), {}
    rows = await watch.start(owner, links, minutes=length, keep=False, by="agent", again=False)
    if len(rows) > 1:
        lines = [f"{r['site']} — {r['url']} (watch {r['id']}, {r['status']})" for r in map(_row, rows)]
        return (
            f"{len(rows)} videos are queued, one after another: {'; '.join(lines)}. The answer for each comes when "
            "it is in the library: open them then with open_library_item.",
            {},
        )
    row = rows[0]
    if row["status"] != "done":
        row = await watch.until_settled(owner, row["id"], length * 60 + WAIT_MARGIN_S)
    return await _answer(runtime, watch, owner, row)


def _row(row: Any) -> dict[str, Any]:
    return {"id": row["id"], "site": row["site"], "url": row["url"], "status": row["status"]}


async def _answer(runtime: Runtime, watch: Watch, owner: UUID, row: Any) -> tuple[str, dict[str, Any]]:
    ctx = current(runtime)
    status = row["status"]
    if status in ("failed", "stopped") or (status == "done" and row["item"] is None):
        return f"Not watched: {row['problem'] or status}.", {}
    if status in ("waiting", "playing"):
        return (
            f"Still on its way (watch {row['id']}): the video is not in the library yet. Open it later with "
            "open_library_item, or look at the Watch page.",
            {},
        )
    found = await watch.library.detail(owner, cast(UUID, row["item"]))
    if found is None:
        return "The recording is no longer in your library.", {}
    value = {
        "id": found["id"],
        "name": found["name"],
        "kind": found["kind"],
        "title": found["title"],
        "summary": found["summary"],
        "status": found["status"],
        "address": _address(found["id"], None),
        "file": found["file"],
    }
    result = hold(ctx, value, kind="item", source="library", outside=True)
    note = " The recording was deleted after it was read; its details stay." if found["file"] is None else ""
    line = f"{found['name']} ({found['kind']}, {found['status']}) — {value['address']}"
    text = f"{result.id}: the video, with its source address.{note}\n{fence(line, 'the library', 'library item')}"
    return text, {"result_ids": [result.id]}


watch_video_tool = own_tool(watch_video, holds=True, needs_person=True, slow=True)
