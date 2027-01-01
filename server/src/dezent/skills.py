"""Skills that come from outside: one parser for SKILL.md, the reader of GitHub addresses, and the starter skills.

Reading keeps nothing. A skill read here goes to the person as text to look at; it is added only when they press Add,
through the routes of keystone (team skills) or of Dezent's personal skills. Scripts that come with a skill are never
fetched and never run: they are listed as `left_out`.
"""

from __future__ import annotations

import asyncio
import json
import re
from collections.abc import Iterable
from dataclasses import dataclass, field
from functools import cache
from pathlib import Path
from typing import Any, Self
from urllib.parse import urlsplit

import httpx
import yaml
from fastapi import FastAPI, Request
from keystone.server.capabilities import AGENT_EDITING, require
from keystone.server.errors import Refused
from pydantic import BaseModel, ConfigDict, Field, model_validator

from dezent.auth import DezentAuth

NAME_RULE = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
"""The Agent Skills rule for a name: letters a to z, digits and single hyphens, no hyphen at either end."""
NAME_MAX = 64
WHEN_MAX = 1024
TEXT_MAX = 20_000
FILE_MAX = 256 * 1024
"""Bytes of one SKILL.md, from GitHub or pasted."""
SKILLS_MAX = 20
"""Skills read at once."""
TIME_MAX = 15.0
"""Seconds for one reading from GitHub, in all."""
FRONT = re.compile(r"\A---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|\Z)", re.DOTALL)
STARTERS = Path(__file__).parent / "starter_skills"
GITHUB = "https://github.com"
GITHUB_API = "https://api.github.com"
GITHUB_RAW = "https://raw.githubusercontent.com"
OWNER = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})")
REPO = re.compile(r"[A-Za-z0-9._-]{1,100}")
SEGMENT = re.compile(r"[A-Za-z0-9._-]{1,200}")
"""A part of a path or a ref: no spaces, no slashes, and never `.` or `..`."""


@dataclass(frozen=True)
class Parsed:
    """One SKILL.md, read. `problem` says why it can't be added; the other fields are then what was read."""

    name: str
    when: str
    text: str
    renamed_from: str | None = None
    problem: str | None = None


@dataclass
class Read:
    """One skill read from a GitHub folder or pasted: what the answer of `POST /skills/read` shows."""

    parsed: Parsed
    source: str | None
    left_out: list[str] = field(default_factory=list)


def normal_name(raw: str) -> str:
    """The name as the rule wants it, where that is obvious: `Weekly Report` becomes `weekly-report`."""
    low = re.sub(r"[\s_]+", "-", raw.strip().lower())
    return re.sub(r"-{2,}", "-", re.sub(r"[^a-z0-9-]", "", low)).strip("-")


def parse_skill(raw: bytes | str) -> Parsed:
    """SKILL.md: YAML front matter with `name` and `description` (kept as `when`), then the text. Other fields are
    ignored. The YAML is read with `safe_load`, so nothing in a file can build an object."""
    if isinstance(raw, bytes):
        if len(raw) > FILE_MAX:
            return Parsed("", "", "", problem=f"the file is {len(raw) // 1024} KB; the limit is 256 KB")
        try:
            raw = raw.decode("utf-8")
        except UnicodeDecodeError:
            return Parsed("", "", "", problem="the file is not UTF-8 text")
    body = raw.removeprefix("\ufeff")
    found = FRONT.match(body)
    if found is None:
        return Parsed("", "", "", problem="there is no front matter: the file must start with a line of three dashes, "
                                          "then name and description, then three dashes again")
    try:
        meta = yaml.safe_load(found.group(1))
    except yaml.YAMLError:
        return Parsed("", "", "", problem="the front matter is not valid YAML")
    if not isinstance(meta, dict):
        return Parsed("", "", "", problem="the front matter is not a list of name: value lines")
    name, when = meta.get("name"), meta.get("description")
    if not isinstance(name, str) or not name.strip():
        return Parsed("", "", "", problem="there is no name in the front matter")
    if not isinstance(when, str) or not when.strip():
        return Parsed("", "", "", problem="there is no description in the front matter")
    when = when.strip()
    text = body[found.end() :].strip()
    fixed = name.strip() if NAME_RULE.fullmatch(name.strip()) else normal_name(name)
    renamed = name.strip() if fixed != name.strip() else None
    problem = None
    if not fixed or not NAME_RULE.fullmatch(fixed) or len(fixed) > NAME_MAX:
        problem = (f"the name `{name.strip()}` can't be used: 1 to 64 letters, digits or single hyphens, "
                   "such as weekly-report")
    elif len(when) > WHEN_MAX:
        problem = f"the description is {len(when)} characters; the limit is {WHEN_MAX}"
    elif not text:
        problem = "there is no text after the front matter"
    elif len(text) > TEXT_MAX:
        problem = f"the text is {len(text)} characters; the limit is {TEXT_MAX}"
    return Parsed(fixed, when, text, renamed, problem)


@dataclass(frozen=True)
class Place:
    owner: str
    repo: str
    ref: str | None
    path: str
    """A folder in the repository, or '' for its root. Never ends with a slash."""


def _segments(text: str, rule: re.Pattern[str]) -> bool:
    return rule.fullmatch(text) is not None and text not in (".", "..")


def parse_address(address: str) -> Place:
    """Only https://github.com/{owner}/{repo}[/tree|blob/{ref}/{path}] and raw.githubusercontent.com addresses. Every
    part is checked, and the address is built again from those parts; the one the person typed is never called."""
    bad = Refused(422, "skills.address", "use an address such as https://github.com/owner/repo/tree/main/skills/name")
    try:
        at = urlsplit(address.strip())
        port = at.port
    except ValueError as exc:
        raise bad from exc
    if at.scheme != "https" or port is not None or at.username or at.password or at.query or at.fragment:
        raise bad
    parts = [p for p in at.path.split("/") if p]
    host = (at.hostname or "").lower()
    blob = False
    if host == "raw.githubusercontent.com":
        if len(parts) < 4:
            raise bad
        owner, repo, ref, rest = parts[0], parts[1], parts[2], parts[3:]
        blob = True
    elif host == "github.com":
        if len(parts) < 2:
            raise bad
        owner, repo, rest = parts[0], parts[1], parts[2:]
        ref = None
        if rest:
            if rest[0] not in ("tree", "blob") or len(rest) < 3:
                raise bad
            blob = rest[0] == "blob"
            ref, rest = rest[1], rest[2:]
    else:
        raise bad
    if repo.endswith(".git"):
        repo = repo[:-4]
    if not OWNER.fullmatch(owner) or not _segments(repo, REPO) or (ref is not None and not _segments(ref, SEGMENT)):
        raise bad
    if not all(_segments(p, SEGMENT) for p in rest):
        raise bad
    if blob:  # a link to a file: only a SKILL.md is read, and its folder is the skill
        if not rest or rest[-1] != "SKILL.md":
            raise bad
        rest = rest[:-1]
    return Place(owner, repo, ref, "/".join(rest))


class _Over(Exception):
    """Internal: a reply was larger than allowed."""


async def _get(client: httpx.AsyncClient, url: str, *, limit: int) -> bytes:
    async with client.stream("GET", url) as res:
        if res.status_code in (301, 302, 303, 307, 308):
            raise Refused(502, "skills.redirect", "GitHub sent the address on, and it is not followed")
        if res.status_code == 404:
            raise Refused(404, "skills.not_found", "GitHub finds nothing at this address: check that the repository "
                                                   "is public and the path is right")
        limited = res.headers.get("x-ratelimit-remaining") == "0"
        if res.status_code == 429 or (res.status_code == 403 and limited):
            raise Refused(429, "skills.rate_limited", "GitHub is limiting requests for now: try again in an hour")
        if res.status_code != 200:
            raise Refused(502, "skills.github", f"GitHub did not answer as expected (status {res.status_code})")
        body = bytearray()
        async for chunk in res.aiter_bytes():
            body.extend(chunk)
            if len(body) > limit:
                raise Refused(422, "skills.too_big", "a file is over 256 KB: it is not read")
        return bytes(body)


def _folders(files: Iterable[str], place: Place) -> list[str]:
    """The skill folders under the place: its own if it has a SKILL.md, else every one below it."""
    files = list(files)
    own = f"{place.path}/SKILL.md" if place.path else "SKILL.md"
    if own in files:
        return [place.path]
    prefix = f"{place.path}/" if place.path else ""
    found = set()
    for f in files:
        if not f.startswith(prefix) or not f.endswith("SKILL.md"):
            continue
        head = f[len(prefix) : -len("SKILL.md")]
        if head in ("", ):
            found.add(place.path)
        elif head.endswith("/"):
            found.add(f"{prefix}{head[:-1]}")
    return sorted(found)


async def read_github(address: str, *, transport: httpx.AsyncBaseTransport | None = None) -> list[Read]:
    """The skills of a GitHub folder, read as text. Nothing is kept, and no other file is fetched."""
    place = parse_address(address)
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "dezent-skills"}
    try:
        async with asyncio.timeout(TIME_MAX):
            async with httpx.AsyncClient(transport=transport, follow_redirects=False, headers=headers,
                                         timeout=TIME_MAX, trust_env=False) as client:
                ref = place.ref
                if ref is None:
                    info = _json(await _get(client, f"{GITHUB_API}/repos/{place.owner}/{place.repo}",
                                            limit=FILE_MAX * 4))
                    ref = str(info.get("default_branch") or "")
                    if not _segments(ref, SEGMENT):
                        raise Refused(502, "skills.github", "GitHub did not say which branch is the default")
                tree = _json(await _get(client, f"{GITHUB_API}/repos/{place.owner}/{place.repo}/git/trees/{ref}"
                                                f"?recursive=1", limit=8 * 1024 * 1024))
                if tree.get("truncated") is True:
                    raise Refused(422, "skills.too_many", "GitHub lists too many files in this repository: give a "
                                                          "smaller folder")
                files = _blobs(tree)
                folders = _folders(files, place)
                if not folders:
                    raise Refused(404, "skills.none", "there is no SKILL.md in this folder")
                if len(folders) > SKILLS_MAX:
                    raise Refused(422, "skills.too_many", f"there are {len(folders)} skills here; the limit is "
                                                          f"{SKILLS_MAX} at once: give a smaller folder")
                out: list[Read] = []
                for folder in folders:
                    inside = f"{folder}/" if folder else ""
                    url = f"{GITHUB_RAW}/{place.owner}/{place.repo}/{ref}/{inside}SKILL.md"
                    parsed = parse_skill(await _get(client, url, limit=FILE_MAX))
                    where = f"{GITHUB}/{place.owner}/{place.repo}/tree/{ref}"
                    source = f"{where}/{folder}" if folder else where
                    out.append(Read(parsed, source, _left_out(files, folder, folders)))
                return out
    except TimeoutError as exc:
        raise Refused(504, "skills.slow", "GitHub took longer than 15 seconds: try again, or give a smaller "
                                          "folder") from exc


def _blobs(tree: dict[str, Any]) -> list[str]:
    """The files of a tree listing. A path with a part that is not strictly allowed is dropped, not used."""
    out = []
    for item in tree.get("tree", []):
        path = item.get("path") if isinstance(item, dict) and item.get("type") == "blob" else None
        if isinstance(path, str) and all(_segments(p, SEGMENT) for p in path.split("/")):
            out.append(path)
    return out


def _json(body: bytes) -> dict[str, Any]:
    try:
        data = json.loads(body)
    except ValueError as exc:
        raise Refused(502, "skills.github", "GitHub did not answer with JSON") from exc
    if not isinstance(data, dict):
        raise Refused(502, "skills.github", "GitHub did not answer as expected")
    return data


def _left_out(files: list[str], folder: str, folders: list[str]) -> list[str]:
    """Files of the folder that are not read: scripts and the rest. Folders of skills inside it are left to them."""
    prefix = f"{folder}/" if folder else ""
    inner = [f"{f}/" for f in folders if f != folder and f.startswith(prefix)]
    return sorted(
        f[len(prefix) :] for f in files
        if f.startswith(prefix) and f != f"{prefix}SKILL.md" and not any(f.startswith(i) for i in inner))


@cache
def starters() -> tuple[dict[str, Any], ...]:
    """The skills that ship with Dezent, parsed once. A starter that doesn't parse stops the server from starting."""
    out: list[dict[str, Any]] = []
    for file in sorted(STARTERS.glob("*/SKILL.md")):
        parsed = parse_skill(file.read_bytes())
        meta = _front(file.read_text(encoding="utf-8"))
        if parsed.problem is not None or parsed.name != file.parent.name:
            raise RuntimeError(f"starter skill {file} is not sound: {parsed.problem or 'its name is not its folder'}")
        template = str((meta.get("metadata") or {}).get("template", "")).lower() == "true"
        out.append({"name": parsed.name, "when": parsed.when, "text": parsed.text, "template": template})
    order = ["incident-report", "runbook", "release-checklist", "architecture-decision", "test-plan", "rag-evaluation",
             "model-release", "discovery-call", "ad-brief", "video-storyboard", "narration-script", "our-product"]
    return tuple(sorted(out, key=lambda s: order.index(s["name"]) if s["name"] in order else len(order)))


def _front(raw: str) -> dict[str, Any]:
    found = FRONT.match(raw.removeprefix("\ufeff"))
    meta = yaml.safe_load(found.group(1)) if found else None
    return meta if isinstance(meta, dict) else {}


class ReadIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    texts: list[str] | None = Field(default=None, max_length=SKILLS_MAX)
    address: str | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def _one_way(self) -> Self:
        if (self.texts is None) == (self.address is None):
            raise ValueError("give texts or an address, not both")
        return self


def _shown(read: Read) -> dict[str, Any]:
    p = read.parsed
    return {"name": p.name, "when": p.when, "text": p.text, "source": read.source, "left_out": read.left_out,
            "problem": p.problem, "renamed_from": p.renamed_from}


def skill_routes(app: FastAPI, api: FastAPI, auth: DezentAuth) -> None:
    """Dezent's skill routes. They sit on the outer app, ahead of `/api`: keystone has `GET /skills/{id}` there, which
    would take `/skills/starters` for a skill's id. Only the starters need a capability; reading needs a person."""

    async def may_edit(request: Request) -> None:
        person = await auth.principal(request)
        await api.state.keystone.refresh()
        require(api, AGENT_EDITING, person)

    @app.get("/api/skills/starters")
    async def starter(request: Request) -> dict[str, Any]:
        await may_edit(request)
        return {"skills": [dict(s) for s in starters()]}

    @app.post("/api/skills/read")
    async def read(body: ReadIn, request: Request) -> dict[str, Any]:
        """Reads only: what is sent is text to look at. Nothing is kept."""
        await auth.principal(request)
        if body.address is not None:
            reads = await read_github(body.address)
        else:
            reads = [Read(parse_skill(t.encode("utf-8", "surrogatepass")), None) for t in body.texts or []]
        return {"skills": [_shown(r) for r in reads]}
