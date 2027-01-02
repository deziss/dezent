"""Web search, media, mail, calendar and Telegram, each on only when `.env` names its service.

keystone refuses a search without an address and warns about a tool that no service stands behind. So neither is written
into keystone.yaml: with a service named, the project is loaded with these changes added to it; with none, the project
is exactly as the file says.
"""

from __future__ import annotations

import re
from typing import Any

import yaml
from keystone.voice import words

from dezent.settings import Settings

ASSISTANT = "assistant"
VISION_MODEL = "library-vision"
"""The model that reads the library's pictures, when `DEZENT_VISION_MODEL` names one: the same server and key."""
"""The agent everybody talks to; it gets the tool of each service that is on."""
RESEARCH_SECONDS = 1000
"""The most a deep research may take, its answer included. The research itself ends after two to three minutes; a report
written from it took another eight, and with less time it was made and then not handed over."""
QUESTION_SECONDS = 1200
"""The most any question may take: more than a deep research, so that its answer is still given."""
FAL, SPEECH = "fal.ai", "speech server"
"""The services by the names a person reads in the question before something is made."""

HINDI = {
    "working": ["एक क्षण।", "अभी देखते हैं।", "ज़रा रुकिए।"],
    "still": ["अभी काम चल रहा है।", "इसमें थोड़ा और समय लगेगा।"],
    "asking": "अब {member} इस पर काम कर रहा है।",
    "stopped": "ठीक है, काम रोक दिया।",
    "noted": "ठीक है, इसका ध्यान रखा जाएगा।",
    "failed": "यह नहीं हो पाया। कारण चैट में लिखा है।",
    "corrected": "एक सुधार है।",
    "not_here": "आपके फ़ैसले का इंतज़ार है। कृपया चैट में देखें।",
    "typed": "पासवर्ड जैसी चीज़ केवल आप लिख सकते हैं। कृपया चैट में लिखें।",
    "either": "या",
    "stop": ["रुको", "रुकिए", "बस", "रहने दो", "stop"],
    "listening": ["हाँ", "ठीक है", "अच्छा", "हम्म", "ओके", "धन्यवाद"],
}
"""What a call says by itself in Hindi; keystone has such lines for English, German, French and Spanish."""


def studio_changes(settings: Settings) -> dict[str, Any] | None:
    """What `load_project` adds to keystone.yaml for the services that are named; None where there are none."""
    changes: dict[str, Any] = {}
    tools: list[str] = []
    assistant: dict[str, Any] = {}
    features: dict[str, bool] = {}
    models: dict[str, Any] = {}
    if settings.search_url:
        changes["web"] = {"search": {"provider": "searxng", "url": settings.search_url}}
        tools.append("web_search")
        # the button Deep research; a page that lets no plain reader in is left out, as no agent has a browser
        assistant["research"] = {"seconds": RESEARCH_SECONDS}
        assistant["limits"] = {"wall_seconds": QUESTION_SECONDS}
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
        features |= {"browser": True, "screen": True}
        changes["tools"] = {"watch_video": {"import": "dezent.watch.tools:watch_video_tool"}}
        tools.append("watch_video")
    if voice := _voice(settings):
        changes["voice"] = voice
        features |= {"voice": True, "calls": "calls" in voice}
    if settings.telegram_token.get_secret_value():
        changes["chat_apps"] = {"apps": {"telegram": {"token": "env:DEZENT_TELEGRAM_TOKEN"}}}
    if accounts := _accounts(settings):
        changes["connectors"] = {"providers": accounts}
        if "mail" in accounts:
            features["mail"] = True
            tools += ["search_mail", "read_mail", *(["draft_mail"] if settings.mail_smtp else [])]
        if "calendar" in accounts:
            features["calendar"] = True
            tools += ["calendar_events", "free_times", "draft_event"]
    if settings.vision_model:
        models[VISION_MODEL] = {
            "provider": "openai", "model": settings.vision_model, "base_url": settings.model_base_url,
            "api_key": "env:DEZENT_MODEL_API_KEY:-none", "requests_per_minute": "env:DEZENT_MODEL_RPM:-"}
    if "qwen" in settings.model.lower():
        # without it a low effort changes nothing: the servers of other models may refuse the switch
        models["main"] = {"effort_params": {"low": {"extra_body": {
            "chat_template_kwargs": {"enable_thinking": False}}}}}
    changes |= {name: given for name, given in (("features", features), ("models", models)) if given}
    if not changes:
        return None
    if not (tools or assistant):
        return changes
    data = yaml.safe_load((settings.studio / "keystone.yaml").read_text(encoding="utf-8")) or {}
    there = data["agents"][ASSISTANT]["tools"]
    return {**changes, "agents": {ASSISTANT: {
        **assistant, "tools": [*there, *(t for t in tools if t not in there)]}}}


def _accounts(settings: Settings) -> dict[str, Any]:
    """The kinds of account each person may connect, with their own name and password."""
    accounts: dict[str, Any] = {}
    if settings.mail_imap:
        accounts["mail"] = {"kind": "imap", "imap": settings.mail_imap,
                            **({"smtp": settings.mail_smtp} if settings.mail_smtp else {})}
    if settings.calendar_url:
        accounts["calendar"] = {"kind": "caldav", "url": settings.calendar_url}
    return accounts


UNSPOKEN = re.compile(rf"{words.ADDRESS.pattern}|\(?/library/media/[\w-]+(?:\?at=\d+)?\)?")
"""Addresses are not read aloud: the engine knows those of the web, and these are the library's."""


def _voice(settings: Settings) -> dict[str, Any] | None:
    """Speaking in the chat: what people say is heard by `DEZENT_HEARING_MODEL`, answers are read aloud by the speech
    server. With both, there are live calls."""
    voice: dict[str, Any] = {}
    if settings.hearing_model:
        voice["stt"] = {"provider": "qwen", "base_url": settings.model_base_url, "model": settings.hearing_model,
                        "api_key": "env:DEZENT_MODEL_API_KEY:-none"}
    if settings.speech_url:
        key = {"api_key": "env:DEZENT_SPEECH_KEY"} if settings.speech_key.get_secret_value() else {}
        voices = settings.voices or dict.fromkeys(settings.languages, settings.speech_voice)
        voice["tts"] = {"provider": "openai", "base_url": settings.speech_url, "model": settings.speech_model,
                        "voices": list(dict.fromkeys(voices.values())), "voice": voices, **key}
    if not voice:
        return None
    words.ADDRESS = UNSPOKEN
    voice["languages"] = list(settings.languages)
    if len(voice) == 3:
        voice["calls"] = {"lines": {"hi": HINDI}} if "hi" in settings.languages else {}
    return voice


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
        kinds["voice"] = {"provider": SPEECH, "model": settings.speech_model, "voice": settings.main_voice}
    return {"providers": providers, "kinds": kinds} if providers else None
