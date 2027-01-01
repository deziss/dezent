"""Web search, on only when `DEZENT_SEARCH_URL` is set.

keystone refuses `web: search: searxng` without an address, and warns when the assistant has `web_search` but no search
service. So neither is written into keystone.yaml: with the variable set, the project is loaded with these changes added
to it; with it empty, the project is exactly as the file says.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml

ASSISTANT = "assistant"
"""The agent everybody talks to; it gets `web_search` when search is on."""
WEB_TOOL = "web_search"


def search_changes(studio: Path, url: str) -> dict[str, Any] | None:
    """What `load_project` adds to keystone.yaml when search is on; None when it is off."""
    if not url:
        return None
    data = yaml.safe_load((studio / "keystone.yaml").read_text(encoding="utf-8")) or {}
    tools = list(data["agents"][ASSISTANT]["tools"])
    return {"web": {"search": {"provider": "searxng", "url": url}},
            "agents": {ASSISTANT: {"tools": [*tools, WEB_TOOL]}}}
