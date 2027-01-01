"""Web search and media, each on only when `.env` names its service.

keystone refuses a search without an address and warns about a tool that no service stands behind. So neither is written
into keystone.yaml: with a service named, the project is loaded with these changes added to it; with none, the project
is exactly as the file says.
"""

from __future__ import annotations

from typing import Any

import yaml

from dezent.settings import Settings

ASSISTANT = "assistant"
VISION_MODEL = "library-vision"
"""The model that reads the library's pictures, when `DEZENT_VISION_MODEL` names one: the same server and key."""
"""The agent everybody talks to; it gets the tool of each service that is on."""
FAL, SPEECH = "fal.ai", "speech server"
"""The services by the names a person reads in the question before something is made."""


def studio_changes(settings: Settings) -> dict[str, Any] | None:
    """What `load_project` adds to keystone.yaml for the services that are named; None where there are none."""
    changes: dict[str, Any] = {}
    tools: list[str] = []
    if settings.search_url:
        changes["web"] = {"search": {"provider": "searxng", "url": settings.search_url}}
        tools.append("web_search")
    if media := _media(settings):
        changes["media"] = media
        tools.append("make_media")
    if settings.browser == "ready":
        # Only watching: the browser is the one of `watch_video`. No agent has `computer:`, so none gets the engine's
        # own browsing, terminal or desktop tools; the person's live screen needs the features the web app reads.
        changes["computer"] = {
            "machine": "ready", "keep_sign_ins": True, "most": settings.browsers,
            "ready": {"folder": settings.browser_folder}, "allow_networks": list(settings.browser_networks),
        }
        changes["features"] = {"browser": True, "screen": True}
        changes["tools"] = {"watch_video": {"import": "dezent.watch.tools:watch_video_tool"}}
        tools.append("watch_video")
    if settings.vision_model:
        changes["models"] = {VISION_MODEL: {
            "provider": "openai", "model": settings.vision_model, "base_url": settings.model_base_url,
            "api_key": "env:DEZENT_MODEL_API_KEY:-none", "requests_per_minute": "env:DEZENT_MODEL_RPM:-"}}
    if not changes:
        return None
    data = yaml.safe_load((settings.studio / "keystone.yaml").read_text(encoding="utf-8")) or {}
    there = data["agents"][ASSISTANT]["tools"]
    return {**changes, "agents": {ASSISTANT: {"tools": [*there, *(t for t in tools if t not in there)]}}}


def _media(settings: Settings) -> dict[str, Any] | None:
    """fal.ai makes every kind, and a speech server of one's own the voices, in its place where there are both. The
    project is told where a key stands, not the key: it may be shown or written down."""
    providers: dict[str, Any] = {}
    kinds: dict[str, Any] = {}
    if settings.fal_key.get_secret_value():
        providers[FAL] = {"kind": "fal", "api_key": "env:DEZENT_FAL_KEY"}
        kinds |= {
            "picture": {"provider": FAL, "model": settings.picture_model, "edit_model": settings.picture_edit_model},
            "video": {"provider": FAL, "model": settings.video_model, "image_model": settings.video_image_model},
            "voice": {"provider": FAL, "model": settings.voice_model},
            "music": {"provider": FAL, "model": settings.music_model},
            "sound": {"provider": FAL, "model": settings.sound_model}}
    if settings.speech_url:
        key = {"api_key": "env:DEZENT_SPEECH_KEY"} if settings.speech_key.get_secret_value() else {}
        providers[SPEECH] = {"kind": "openai", "base_url": settings.speech_url, **key}
        kinds["voice"] = {"provider": SPEECH, "model": settings.speech_model, "voice": settings.speech_voice}
    return {"providers": providers, "kinds": kinds} if providers else None
