"""Skills from outside: the SKILL.md parser, the GitHub reader against a fake transport, the starters, and search."""

from __future__ import annotations

from typing import Any

import httpx
import pytest
import yaml
from fastapi import FastAPI
from keystone.server.errors import Refused

from conftest import STUDIO, FakeProvider, browser, settings_for, sign_in
from dezent.asgi import load_studio
from dezent.search import search_changes
from dezent.skills import (
    FILE_MAX,
    NAME_RULE,
    TEXT_MAX,
    WHEN_MAX,
    parse_address,
    parse_skill,
    read_github,
    starters,
)

GOOD = (
    "---\nname: weekly-report\ndescription: Writes the weekly report. Use it on Fridays.\n"
    "license: MIT\n---\n\n1. Start.\n"
)


def skill(name: str = "weekly-report", when: str = "Does a thing.", body: str = "1. Do it.") -> str:
    return f"---\nname: {name}\ndescription: {when}\n---\n{body}\n"


# The parser.

def test_a_good_file_is_read_and_other_fields_are_ignored() -> None:
    parsed = parse_skill(GOOD.encode())
    when = "Writes the weekly report. Use it on Fridays."
    assert (parsed.problem, parsed.name, parsed.when, parsed.text) == (None, "weekly-report", when, "1. Start.")


def test_a_name_that_is_obviously_wrong_is_corrected_and_said_so() -> None:
    parsed = parse_skill(skill(name="Weekly Report").encode())
    assert (parsed.problem, parsed.name, parsed.renamed_from) == (None, "weekly-report", "Weekly Report")


@pytest.mark.parametrize("name", ["!!!", "x" * 70])
def test_a_name_that_cannot_be_fixed_is_a_problem(name: str) -> None:
    assert parse_skill(skill(name=name).encode()).problem is not None


def test_the_parser_never_builds_objects_from_the_yaml() -> None:
    bad = "---\nname: !!python/object/apply:os.system [echo]\ndescription: x\n---\ntext\n"
    assert parse_skill(bad.encode()).problem == "the front matter is not valid YAML"


@pytest.mark.parametrize(("raw", "problem"), [
    ("no front matter here", "there is no front matter"),
    ("---\nname: a-b\n---\ntext\n", "there is no description in the front matter"),
    ("---\ndescription: x\n---\ntext\n", "there is no name in the front matter"),
    ("---\n- a\n- b\n---\ntext\n", "the front matter is not a list of name: value lines"),
    ("---\nname: a-b\ndescription: x\n---\n\n", "there is no text after the front matter"),
])
def test_missing_parts_are_plain_problems(raw: str, problem: str) -> None:
    assert (parse_skill(raw.encode()).problem or "").startswith(problem)


def test_text_and_when_have_their_limits() -> None:
    assert "limit is 1024" in str(parse_skill(skill(when="x" * (WHEN_MAX + 1)).encode()).problem)
    assert f"limit is {TEXT_MAX}" in str(parse_skill(skill(body="x" * (TEXT_MAX + 1)).encode()).problem)


def test_a_file_that_is_not_utf8_or_too_big_is_refused() -> None:
    assert parse_skill(b"\xff\xfe---").problem == "the file is not UTF-8 text"
    assert parse_skill(b"x" * (FILE_MAX + 1)).problem is not None


def test_the_name_rule() -> None:
    assert NAME_RULE.fullmatch("a-b-1")
    assert NAME_RULE.fullmatch("a--b") is None
    assert NAME_RULE.fullmatch("-a") is None


# The addresses.

@pytest.mark.parametrize("address", [
    "http://github.com/a/b", "https://github.com.evil.example/a/b", "https://user@github.com/a/b",
    "https://github.com:444/a/b", "https://github.com/a/b?x=1", "https://github.com/a/../b",
    "https://github.com/a/b/tree/main/../x", "https://github.com/a/b/tree/main/x y", "https://github.com/a/b/blob/main/README.md",
    "https://github.com/-bad/b", "https://github.com/a", "https://github.com/a/b/pull/3", "https://example.org/a/b",
    "https://github.com/a/b/tree/./x", "https://raw.githubusercontent.com/a/b/main/x/README.md",
])
def test_hostile_or_odd_addresses_are_refused(address: str) -> None:
    with pytest.raises(Refused):
        parse_address(address)


def test_good_addresses_are_built_from_checked_parts() -> None:
    assert parse_address("https://github.com/acme/tools.git") == parse_address("https://github.com/acme/tools")
    place = parse_address("https://github.com/acme/tools/blob/main/skills/weekly/SKILL.md")
    assert (place.owner, place.repo, place.ref, place.path) == ("acme", "tools", "main", "skills/weekly")
    assert parse_address("https://raw.githubusercontent.com/acme/tools/main/x/SKILL.md").path == "x"


# The GitHub reader, with a fake transport that records every address it is asked for.

class Hub:
    """Answers like GitHub for one repository; records what was asked."""

    def __init__(self, files: dict[str, str], *, default: str = "main", truncated: bool = False,
                 status: dict[str, int] | None = None) -> None:
        self.files, self.default, self.truncated = files, default, truncated
        self.status = status or {}
        self.asked: list[tuple[str, str, bool]] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.asked.append((request.url.host, request.url.path, "authorization" in request.headers))
        path = request.url.path
        if request.url.host not in ("api.github.com", "raw.githubusercontent.com"):
            return httpx.Response(500)
        code = self.status.get(path)
        if code:
            return httpx.Response(code, headers={"x-ratelimit-remaining": "0"} if code == 403 else {})
        if path == "/repos/acme/tools":
            return httpx.Response(200, json={"default_branch": self.default})
        if path.startswith("/repos/acme/tools/git/trees/"):
            entries = [{"path": p, "type": "blob"} for p in self.files] + [{"path": "skills", "type": "tree"}]
            return httpx.Response(200, json={"truncated": self.truncated, "tree": entries})
        prefix = "/acme/tools/"
        if request.url.host == "raw.githubusercontent.com" and path.startswith(prefix):
            rest = path[len(prefix):].split("/", 1)[1]
            if rest in self.files:
                return httpx.Response(200, content=self.files[rest].encode())
        return httpx.Response(404)


async def reading(hub: Hub, address: str) -> Any:
    return await read_github(address, transport=httpx.MockTransport(hub))


async def test_a_folder_with_one_skill_is_read_and_scripts_are_left_out() -> None:
    hub = Hub({"skills/weekly/SKILL.md": skill("weekly"), "skills/weekly/scripts/run.py": "print(1)",
               "skills/weekly/references/guide.md": "x"})
    (read,) = await reading(hub, "https://github.com/acme/tools/tree/main/skills/weekly")
    assert (read.parsed.name, read.left_out) == ("weekly", ["references/guide.md", "scripts/run.py"])
    assert read.source == "https://github.com/acme/tools/tree/main/skills/weekly"
    assert all(host in ("api.github.com", "raw.githubusercontent.com") for host, _, _ in hub.asked)
    assert not any(auth for _, _, auth in hub.asked)
    assert not any("scripts" in path for _, path, _ in hub.asked)  # nothing but SKILL.md and the listing


async def test_a_repository_with_many_skills_reads_each_and_the_default_branch_is_asked() -> None:
    files = {f"s{i}/SKILL.md": skill(f"s{i}") for i in range(3)}
    reads = await reading(Hub(files, default="trunk"), "https://github.com/acme/tools")
    assert sorted(r.parsed.name for r in reads) == ["s0", "s1", "s2"]
    assert all("/trunk/" in (r.source or "") for r in reads)


async def test_more_than_twenty_skills_are_refused() -> None:
    files = {f"s{i}/SKILL.md": skill(f"s{i}") for i in range(21)}
    with pytest.raises(Refused, match="the limit is 20"):
        await reading(Hub(files), "https://github.com/acme/tools")


@pytest.mark.parametrize(("status", "words"), [
    (404, "finds nothing"), (429, "limiting requests"), (302, "not followed"), (500, "did not answer"),
])
async def test_plain_messages_for_each_kind_of_answer(status: int, words: str) -> None:
    hub = Hub({"x/SKILL.md": skill()}, status={"/repos/acme/tools/git/trees/main": status})
    with pytest.raises(Refused, match=words):
        await reading(hub, "https://github.com/acme/tools/tree/main/x")


async def test_a_truncated_listing_and_no_skill_are_refused() -> None:
    with pytest.raises(Refused, match="too many files"):
        await reading(Hub({"x/SKILL.md": skill()}, truncated=True), "https://github.com/acme/tools")
    with pytest.raises(Refused, match=r"no SKILL\.md"):
        await reading(Hub({"x/README.md": "x"}), "https://github.com/acme/tools")


async def test_a_file_over_256_kb_is_not_read() -> None:
    big = skill(body="x" * (FILE_MAX + 10))
    with pytest.raises(Refused, match="over 256 KB"):
        await reading(Hub({"x/SKILL.md": big}), "https://github.com/acme/tools/tree/main/x")


async def test_listing_paths_that_are_not_strict_are_dropped_not_used() -> None:
    hub = Hub({"x/SKILL.md": skill(), "x/a b/SKILL.md": skill("evil")})
    (read,) = await reading(hub, "https://github.com/acme/tools/tree/main/x")
    assert read.parsed.name == "weekly-report"


# The starters.

def test_the_twelve_starters_parse_within_the_limits() -> None:
    found = starters()
    assert [s["name"] for s in found] == [
        "incident-report", "runbook", "release-checklist", "architecture-decision", "test-plan", "rag-evaluation",
        "model-release", "discovery-call", "ad-brief", "video-storyboard", "narration-script", "our-product"]
    for s in found:
        assert len(s["when"]) <= WHEN_MAX
        assert 0 < len(s["text"]) <= TEXT_MAX
        words = len(s["text"].split())
        assert 150 <= words <= 450, (s["name"], words)
        assert s["template"] is (s["name"] == "our-product")


def test_the_template_has_blanks() -> None:
    text = next(s["text"] for s in starters() if s["name"] == "our-product")
    assert "[" in text
    assert "]" in text


# Search: off is the file as it stands; on adds the service and the tool.

def test_search_off_adds_nothing_and_on_adds_the_service_and_the_tool() -> None:
    file = STUDIO / "keystone.yaml"
    assert search_changes(file.parent, "") is None
    changes = search_changes(file.parent, "http://searx:8080")
    assert changes is not None
    assert changes["web"] == {"search": {"provider": "searxng", "url": "http://searx:8080"}}
    tools = changes["agents"]["assistant"]["tools"]
    assert tools[-1] == "web_search"
    base = yaml.safe_load(file.read_text(encoding="utf-8"))["agents"]["assistant"]["tools"]
    assert "web_search" not in base


def test_the_studio_loads_with_search_off_and_on(database_url: str) -> None:
    load_studio(settings_for(database_url, login="dev", search_url=""))
    load_studio(settings_for(database_url, login="dev", search_url="http://searx:8080"))


# Routes.

async def test_starters_are_for_builders_and_reading_for_any_signed_in_person(
        app: FastAPI, client: httpx.AsyncClient, provider: FakeProvider) -> None:
    assert (await client.get("/api/skills/starters")).status_code == 401
    assert (await client.post("/api/skills/read", json={"texts": [GOOD]})).status_code == 401
    await sign_in(client, provider)
    await client.post("/api/people", json={"email": "ul@example.org", "role": "user"})
    await client.post("/api/people", json={"email": "bo@example.org", "role": "builder"})
    async with browser(app) as user:
        await sign_in(user, provider, sub="ul@example.org", email="ul@example.org")
        assert (await user.get("/api/skills/starters")).status_code == 403
        answer = await user.post("/api/skills/read", json={"texts": [GOOD, "---\nname: Bad Name!!\n---\n"]})
        assert answer.status_code == 200
        first, second = answer.json()["skills"]
        assert (first["name"], first["problem"], second["name"]) == ("weekly-report", None, "")
        assert second["problem"] is not None
        assert set(first) >= {"left_out", "source", "renamed_from"}
        assert (await user.post("/api/skills/read", json={"texts": [GOOD], "address": "https://github.com/a/b"})
                ).status_code == 422
    async with browser(app) as builder:
        await sign_in(builder, provider, sub="bo@example.org", email="bo@example.org")
        assert (await builder.get("/api/skills/starters")).status_code == 200
