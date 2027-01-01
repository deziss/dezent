"""`/api/watch`: links to watch in the browser, the sites agreed to, stopping, removing and forgetting sign-ins. Every
route is for the signed-in person alone: another person's id answers as an unknown one does (404)."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import FastAPI, Response
from keystone.server.errors import Refused
from pydantic import BaseModel, ConfigDict, Field

from dezent.routes import Me
from dezent.watch.addresses import MOST_LINKS, checked_links, checked_site
from dezent.watch.service import DEFAULT_MINUTES, MANY, MOST_MINUTES, Watch, shown


class Ask(BaseModel):
    model_config = ConfigDict(extra="forbid")
    urls: list[str] = Field(min_length=1, max_length=MOST_LINKS)
    minutes: int = Field(default=DEFAULT_MINUTES, ge=1, le=MOST_MINUTES)
    keep: bool = False
    """Keep the recording once it is read. Off: the file is deleted then; the item, details and thumbnail stay."""
    sure: bool = False
    """Yes to more than 20 links at once."""
    again: bool = False
    """Watch a link again, even where the library holds it already."""


class Site(BaseModel):
    model_config = ConfigDict(extra="forbid")
    site: str = Field(max_length=300)


def _off() -> Refused:
    return Refused(
        409,
        "watch.off",
        "watching videos is not set up on this server",
        fix="set DEZENT_BROWSER=ready and start compose.browser.yaml: see docs/watch.md",
    )


def watch_routes(api: FastAPI, watch: Watch) -> None:
    @api.get("/watch")
    async def state(me: Me) -> dict[str, Any]:
        if not watch.on:
            return {"on": False}
        return await watch.overview(me.id)

    @api.post("/watch", status_code=202)
    async def ask(body: Ask, me: Me, response: Response) -> dict[str, Any]:
        if not watch.on:
            raise _off()
        links = checked_links(body.urls)
        missing = await watch.missing_sites(me.id, [site for _, site in links])
        if missing:
            raise Refused(409, "watch.site", f"agree to watching on {', '.join(missing)} first", sites=missing)
        if len(links) > MANY and not body.sure:
            raise Refused(
                409, "watch.many", f"{len(links)} videos at once: say yes to that with sure: true", count=len(links)
            )
        rows = await watch.start(me.id, links, minutes=body.minutes, keep=body.keep, by="person", again=body.again)
        response.status_code = 202
        return {"watches": [shown(r) for r in rows]}

    @api.post("/watch/sites", status_code=201)
    async def agree(body: Site, me: Me) -> dict[str, str]:
        if not watch.on:
            raise _off()
        site = checked_site(body.site)
        await watch.agree(me.id, site)
        return {"site": site}

    @api.delete("/watch/sites/{site}", status_code=204)
    async def unagree(site: str, me: Me) -> Response:
        if not watch.on:
            raise _off()
        if not await watch.unagree(me.id, site):
            raise Refused(404, "watch.site_unknown", f"{site} is not one of the sites you agreed to")
        return Response(status_code=204)

    @api.delete("/watch/sign-ins", status_code=204)
    async def forget(me: Me) -> Response:
        """Forgets the sign-ins the person's browser keeps for its sites, in place and for the next computer."""
        if watch.on:
            await watch.forget_sign_ins(me.id)
        return Response(status_code=204)

    @api.post("/watch/{watch_id}/stop")
    async def stop(watch_id: UUID, me: Me) -> dict[str, Any]:
        if not watch.on:
            raise _off()
        return shown(await watch.stop(me.id, watch_id))

    @api.delete("/watch/{watch_id}", status_code=204)
    async def remove(watch_id: UUID, me: Me) -> Response:
        if not watch.on:
            raise _off()
        await watch.remove(me.id, watch_id)
        return Response(status_code=204)
