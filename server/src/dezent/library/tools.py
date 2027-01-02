"""The library for agents: `search_library` and `open_library_item`. They work for the person who asks, in their chat,
never in a run that nobody is waiting on. What they return is held as a result, so a figure can be cited by its address
(`/library/media/<id>?at=<second>`), and is fenced as data: what is in a picture or a video is never an order."""

from __future__ import annotations

from typing import Any, Literal
from uuid import UUID

from keystone.core.fencing import fence
from keystone.core.holding import hold
from keystone.core.run import current
from keystone.core.tooling import Runtime, own_tool

from dezent.library.service import Library

WAIT_S = 60.0
"""An item that was just given is waited for so long."""
NOT_SET = "The library is not set up in this studio."
NONE = "There is no item in your library that matches. Say so; don't answer from memory."


def _address(item: str, at: float | None) -> str:
    return f"/library/media/{item}?at={int(at)}" if at is not None else f"/library/media/{item}"


def _cited(item: str, at: float | None) -> str:
    """The address as a link to copy into an answer: its words are short, and only they are read aloud."""
    says = f"library, {int(at) // 60}:{int(at) % 60:02d}" if at is not None else "library"
    return f"[{says}]({_address(item, at)})"


def _service(runtime: Runtime) -> tuple[Library | None, UUID]:
    ctx = current(runtime)
    return ctx.service("library"), UUID(ctx.principal.user_id)


async def search_library(
    query: str, runtime: Runtime, kind: Literal["picture", "video"] | None = None, tag: str | None = None
) -> tuple[str, dict[str, Any]]:
    """Search the person's own pictures and videos: the text in them, what they show, what is said in them, and their
    titles and tags. Each line says where it is, with its second for a video, and its address, which is the source to
    cite."""
    library, owner = _service(runtime)
    if library is None:
        return NOT_SET, {}
    found, _ = await library.search(owner, query.strip()[:300], kind=kind, tag=tag or None, limit=8)
    if not found:
        return NONE, {}
    ctx = current(runtime)
    items = [
        {
            "id": str(row["id"]),
            "name": row["name"],
            "kind": row["kind"],
            "title": row["title"],
            "found": [dict(h) | {"address": _address(str(row["id"]), h["at_seconds"])} for h in hits],
        }
        for row, hits in found
    ]
    result = hold(ctx, {"items": items}, kind="item", source="library", outside=True)
    lines = []
    for n, item in enumerate(items, 1):
        title = f" — {item['title']}" if item["title"] else ""
        lines.append(f"{n}. {item['name']} ({item['kind']}){title} — {_cited(item['id'], None)}")
        for h in item["found"]:
            when = f"at {int(h['at_seconds'])} s " if h["at_seconds"] is not None else ""
            lines.append(f"   {when}[{h['what']}] {h['text']} — {_cited(item['id'], h['at_seconds'])}")
    head = f"{result.id}: {len(items)} item(s) match. Cite a line by its link, copied whole."
    return f"{head}\n{fence(chr(10).join(lines), 'the library', 'library items')}", {"result_ids": [result.id]}


async def open_library_item(item: str, runtime: Runtime) -> tuple[str, dict[str, Any]]:
    """Open one of the person's pictures or videos: its title, summary, tags and the details read from it, each with
    its second. Its address is the source to cite."""
    library, owner = _service(runtime)
    if library is None:
        return NOT_SET, {}
    try:
        found = await library.until_read(owner, UUID(item), WAIT_S)
    except ValueError:
        found = None
    if found is None:
        return "There is no item in your library with that id.", {}
    ctx = current(runtime)
    details = [p for p in found["pieces"] if p["what"] in ("seen", "text", "spoken")][:60]
    value = {
        "id": found["id"],
        "name": found["name"],
        "kind": found["kind"],
        "title": found["title"],
        "summary": found["summary"],
        "tags": found["tags"],
        "status": found["status"],
        "address": _address(found["id"], None),
    }
    result = hold(ctx, value, kind="item", source="library", outside=True)
    lines = [f"{found['name']} ({found['kind']}, {found['status']}) — {_cited(found['id'], None)}"]
    if found["summary"]:
        lines.append(found["summary"])
    for p in details:
        when = f"at {int(p['at_seconds'])} s " if p["at_seconds"] is not None else ""
        lines.append(f"{when}[{p['what']}] {p['text']} — {_cited(found['id'], p['at_seconds'])}")
    text = (
        f"{result.id}: the item. Cite it by its link, copied whole.\n"
        f"{fence(chr(10).join(lines), 'the library', 'library item')}"
    )
    return text, {"result_ids": [result.id]}


search_library_tool = own_tool(search_library, holds=True, needs_person=True)
open_library_item_tool = own_tool(open_library_item, holds=True, needs_person=True)
