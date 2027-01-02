"""The built web app: its files, and its one page for every address that is a place in it."""

from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse
from keystone.server.errors import Refused
from starlette.responses import Response

CSP = "; ".join((
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
    "media-src 'self' blob:", "font-src 'self' data:", "connect-src 'self'", "frame-src 'self' blob:",
    "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"))
"""Styles may stand in the page: the libraries for menus and toasts put theirs there."""
HEADERS = {
    "Content-Security-Policy": CSP,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    "Permissions-Policy": "camera=(self), geolocation=(), microphone=(self)",
}
FOR_EVER = "public, max-age=31536000, immutable"
"""For files that have a hash in their names."""


def web_routes(app: FastAPI, folder: Path, *, https: bool) -> None:
    root = folder.resolve()
    page = root / "index.html"
    if not page.is_file():
        raise FileNotFoundError(f"DEZENT_WEB: there is no {page}. Build the web app first (npm run build)")
    headers = HEADERS | ({"Strict-Transport-Security": "max-age=31536000"} if https else {})

    @app.get("/{path:path}", include_in_schema=False)
    async def found(path: str) -> Response:
        if path.split("/", 1)[0] in ("api", "auth"):
            raise Refused(404, "not_found", "there is nothing here")
        try:
            file = (root / path).resolve()
            there = file.is_relative_to(root) and file.is_file()
        except (OSError, ValueError):
            there = False
        if there and file != page:
            kept = FOR_EVER if path.startswith("assets/") else "no-cache"
            return FileResponse(file, headers={**headers, "Cache-Control": kept})
        if path.startswith("assets/"):
            raise Refused(404, "not_found", "there is no such file")
        return FileResponse(page, headers={**headers, "Cache-Control": "no-cache"})
