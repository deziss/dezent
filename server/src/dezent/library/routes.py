"""`/api/library`: a person's pictures and videos. Every route is for the signed-in person alone: another person's id
answers exactly as an unknown one does (404)."""

from __future__ import annotations

import json
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import Body, FastAPI, Query, Request, Response
from fastapi.responses import FileResponse, PlainTextResponse
from keystone.server.errors import Refused
from pydantic import BaseModel, ConfigDict, Field, field_validator

from dezent.library import media
from dezent.library.service import Library
from dezent.routes import Me

Kind = Literal["picture", "video"]
Status = Literal["waiting", "reading", "done", "partly", "failed"]
SAFE_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox",
    "Cache-Control": "private, max-age=3600",
}
WIPE = "delete all"
FORMULAS = ("=", "+", "-", "@", "\t", "\r")


class Wipe(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirm: str

    @field_validator("confirm")
    @classmethod
    def _sure(cls, given: str) -> str:
        if given != WIPE:
            raise ValueError(f'say "{WIPE}" to remove the whole library')
        return given


class Estimate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    pictures: int = Field(default=0, ge=0, le=100_000)
    videos: list[Annotated[float, Field(ge=0, le=media.SECONDS)]] = Field(default_factory=list, max_length=5000)
    """The length of each video, in seconds."""


def _missing() -> Refused:
    return Refused(404, "library.not_found", "there is no such item in your library")


def _cell(value: Any) -> str:
    text = "" if value is None else ";".join(map(str, value)) if isinstance(value, list) else str(value)
    return "'" + text if text.startswith(FORMULAS) else text


def library_routes(api: FastAPI, library: Library) -> None:
    @api.post("/library/items")
    async def upload(
        request: Request, response: Response, me: Me, name: Annotated[str, Query(max_length=400)] = "untitled"
    ) -> dict[str, Any]:
        """The raw file in the body. 201 when it is new; 200 with the item that is there when it was sent before."""
        declared = request.headers.get("content-length")
        row, created = await library.save(
            me.id, name, request.stream(), int(declared) if declared and declared.isdigit() else None
        )
        if not created:
            response.status_code = 200
        else:
            response.status_code = 201
        return library.shown(row)

    @api.get("/library/items")
    async def listed(
        me: Me,
        q: Annotated[str | None, Query(max_length=500)] = None,
        kind: Kind | None = None,
        status: Status | None = None,
        tag: Annotated[str | None, Query(max_length=60)] = None,
        cursor: Annotated[str | None, Query(max_length=12)] = None,
        limit: Annotated[int, Query(ge=1, le=100)] = 50,
    ) -> dict[str, Any]:
        return await library.listing(me.id, q=q, kind=kind, status=status, tag=tag, cursor=cursor, limit=limit)

    @api.post("/library/estimate")
    async def estimate(body: Estimate, _: Me) -> dict[str, int]:
        return {"requests": library.estimate(body.pictures, body.videos)}

    @api.get("/library/export")
    async def export(me: Me, format: Literal["json", "csv"] = "json") -> Response:
        rows = [library.shown(row) | {"details": row["details"] or {}} for row in await library.store.all_items(me.id)]
        if format == "json":
            return Response(
                content=json.dumps({"items": rows}, ensure_ascii=False, default=str),
                media_type="application/json",
                headers={"Content-Disposition": 'attachment; filename="library.json"'},
            )
        columns = [
            "id",
            "name",
            "kind",
            "status",
            "seconds",
            "added_at",
            "title",
            "summary",
            "tags",
            "source",
            "problem",
        ]
        lines = [",".join(columns)]
        for r in rows:
            lines.append(",".join('"' + _cell(r.get(c)).replace('"', '""') + '"' for c in columns))
        return PlainTextResponse(
            "\n".join(lines) + "\n",
            media_type="text/csv",
            headers={"Content-Disposition": 'attachment; filename="library.csv"'},
        )

    @api.get("/library/items/{item}")
    async def one(item: UUID, me: Me) -> dict[str, Any]:
        found = await library.detail(me.id, item)
        if found is None:
            raise _missing()
        return found

    @api.get("/library/items/{item}/file")
    async def file(item: UUID, me: Me) -> FileResponse:
        found = await library.file(me.id, item)
        if found is None:
            raise _missing()
        path, media_type = found
        return FileResponse(path, media_type=media_type, headers=SAFE_HEADERS)

    @api.get("/library/items/{item}/thumb")
    async def thumb(item: UUID, me: Me) -> FileResponse:
        path = await library.thumb(me.id, item)
        if path is None:
            raise _missing()
        return FileResponse(path, media_type="image/jpeg", headers=SAFE_HEADERS)

    @api.post("/library/items/{item}/again")
    async def again(item: UUID, me: Me) -> dict[str, bool]:
        if await library.again(me.id, item):
            return {"again": True}
        if await library.store.item(me.id, item) is None:
            raise _missing()
        raise Refused(409, "library.reading", "the item is being read now: wait until it is done")

    @api.delete("/library/items/{item}", status_code=204)
    async def remove(item: UUID, me: Me) -> Response:
        if not await library.delete(me.id, item):
            raise _missing()
        return Response(status_code=204)

    @api.delete("/library/items")
    async def wipe(me: Me, body: Annotated[Wipe, Body()]) -> dict[str, int]:
        return {"deleted": await library.delete_all(me.id)}
