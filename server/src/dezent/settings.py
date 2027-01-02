"""What Dezent is told by its environment. Every name starts with `DEZENT_`."""

from __future__ import annotations

from ipaddress import ip_address, ip_network
from pathlib import Path
from typing import Annotated, Literal, Self
from urllib.parse import urlsplit

from pydantic import Field, SecretStr, ValidationInfo, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


def is_local(host: str) -> bool:
    """Whether an address or name can only mean this machine."""
    if host == "localhost" or host.endswith(".localhost"):
        return True
    try:
        return ip_address(host.strip("[]")).is_loopback
    except ValueError:
        return False


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="DEZENT_", extra="ignore", hide_input_in_errors=True)

    url: str = "http://localhost:7400"
    """The address people open. Sign-in comes back to it, and pages of any other origin are refused."""
    host: str = "127.0.0.1"
    port: int = 7400
    database_url: SecretStr
    secret_key: SecretStr
    """Seals what must not lie open in a cookie or the database."""
    studio: Path = Path("studio")
    """The folder of keystone.yaml."""
    web: Path | None = None
    """The built web app; without it only the API is served."""
    search_url: str = ""
    """Address of a SearXNG with `json` in its search.formats: `web_search` is given to the assistant when it is set."""

    telegram_token: SecretStr = SecretStr("")
    """The token of a Telegram bot: people who linked their account ask their agents there (`DEZENT_TELEGRAM_TOKEN`)."""
    mail_imap: str = ""
    """The server of people's mailboxes: each connects their own, agents read and draft, only the person sends."""
    mail_smtp: str = ""
    """Where mail is sent from; empty: mail is only read."""
    calendar_url: str = ""
    """The address of people's calendars (CalDAV); each connects their own."""

    fal_key: SecretStr = SecretStr("")
    """A key of fal.ai: `make_media` makes pictures, video, voices, music and sounds with it, after a yes each time."""
    picture_model: str = "google/nano-banana-3"
    picture_edit_model: str = "google/nano-banana-3/edit"
    """Makes a picture from a picture."""
    video_model: str = "kling/v4/text-to-video"
    video_image_model: str = "kling/v4/image-to-video"
    """Makes a video that begins with a picture."""
    voice_model: str = "elevenlabs/tts/eleven-v4"
    music_model: str = "elevenlabs/music/v2.5"
    sound_model: str = "elevenlabs/sound-effects/v3"
    speech_url: str = ""
    """A speech server with an OpenAI-compatible address, such as llm-secure-gateway: voices then come from it."""
    speech_key: SecretStr = SecretStr("")
    speech_model: str = "tts-1"
    speech_voice: str = "alloy"
    """One voice for all, or one for each language: `en:af_heart,hi:hf_alpha`."""
    languages: Annotated[tuple[str, ...], NoDecode] = ("en",)
    """What people speak here, as codes with commas: only these are heard (`DEZENT_LANGUAGES`)."""

    model: str = "qwen3.8-flash-next"
    """The agents' model (`DEZENT_MODEL`), which keystone.yaml reads too."""
    model_base_url: str = "http://localhost:6130/v1"
    """The address of the model server the agents use (`DEZENT_MODEL_BASE_URL`, read by keystone's `main` model too)."""
    model_api_key: SecretStr = SecretStr("none")
    model_rpm: int | None = Field(default=None, gt=0)
    """Requests a minute the key may send (`DEZENT_MODEL_RPM`): the library shares it with the agents."""
    vision_model: str = ""
    """Reads pictures and video frames (`DEZENT_VISION_MODEL`); empty: the main model."""
    hearing_model: str = ""
    """Reads the sound of a video with Qwen3-ASR (`DEZENT_HEARING_MODEL`); empty: the sound is not read."""
    embedding_model: str = ""
    """Makes the vectors of the library's search (`DEZENT_EMBEDDING_MODEL`); empty: search by words only."""
    library_quota_gb: float = Field(default=20.0, gt=0)
    """What each person's library may hold, in gigabytes."""

    browser: Literal["", "ready"] = ""
    """`ready`: a video is watched in a browser that stands ready (compose.browser.yaml), and its recording goes to the
    library. Empty: off, and nothing of it is loaded (`DEZENT_BROWSER`)."""
    browsers: int = Field(default=2, ge=1, le=8)
    """How many browsers watch at once (`DEZENT_BROWSERS`). compose.browser.yaml starts two."""
    browser_folder: str = "/run/computers"
    """Where this server sees the folders that compose.browser.yaml gives it (`DEZENT_BROWSER_FOLDER`): the default fits
    that file."""
    browser_networks: Annotated[tuple[str, ...], NoDecode] = ()
    """Private networks that the browsers may reach, such as a site of your own on one (`DEZENT_BROWSER_NETWORKS`, with
    commas, e.g. 10.2.0.0/16). Every other private address stays refused."""

    login: Literal["oidc", "dev"] = "oidc"
    """`dev`: whoever opens the page is the admin. Only on this machine."""
    oidc_issuer: str = ""
    oidc_client_id: str = ""
    oidc_client_secret: SecretStr = SecretStr("")
    oidc_trust_email: bool = False
    """Believe the address of a provider that doesn't say whether it was verified (Entra ID, for one). Only for a
    provider where nobody can type in an address of their choice."""
    admin_emails: Annotated[tuple[str, ...], NoDecode] = ()
    """Always admins, whatever the list of people says: the way in at the start, and back in."""
    session_days: int = Field(default=7, ge=1, le=90)

    @field_validator("admin_emails", mode="before")
    @classmethod
    def _separated(cls, given: object) -> object:
        return tuple(e.strip().lower() for e in given.split(",") if e.strip()) if isinstance(given, str) else given

    @field_validator("web", mode="before")
    @classmethod
    def _none(cls, given: object) -> object:
        return given or None

    @field_validator("languages", mode="before")
    @classmethod
    def _codes(cls, given: object) -> object:
        return tuple(c.strip().lower() for c in given.split(",") if c.strip()) or ("en",) if isinstance(given, str) \
            else given

    @property
    def voices(self) -> dict[str, str]:
        """The voice of each language that has one of its own; empty: one voice for all."""
        pairs = [one.split(":", 1) for one in self.speech_voice.split(",") if ":" in one]
        return {code.strip().lower(): name.strip() for code, name in pairs}

    @property
    def main_voice(self) -> str:
        return next(iter(self.voices.values()), self.speech_voice)

    @field_validator("search_url", "speech_url", "mail_imap", "mail_smtp", "calendar_url")
    @classmethod
    def _address(cls, url: str) -> str:
        return url.strip().rstrip("/")

    @field_validator("picture_model", "picture_edit_model", "video_model", "video_image_model", "voice_model",
                     "music_model", "sound_model", "speech_model", "speech_voice")
    @classmethod
    def _named(cls, given: str, info: ValidationInfo) -> str:
        """A line of `.env` that is left empty means the usual one."""
        usual: str = cls.model_fields[str(info.field_name)].default
        return given.strip() or usual

    @field_validator("browser_networks", mode="before")
    @classmethod
    def _networks(cls, given: object) -> object:
        return tuple(n.strip() for n in given.split(",") if n.strip()) if isinstance(given, str) else given

    @field_validator("browser", mode="before")
    @classmethod
    def _browser(cls, given: object) -> object:
        return given.strip().lower() if isinstance(given, str) else given

    @field_validator("vision_model", "hearing_model", "embedding_model")
    @classmethod
    def _model_name(cls, given: str) -> str:
        return given.strip()

    @field_validator("model_base_url")
    @classmethod
    def _model_address(cls, url: str) -> str:
        return url.strip().rstrip("/")

    @field_validator("fal_key", "speech_key", "telegram_token")
    @classmethod
    def _key(cls, key: SecretStr) -> SecretStr:
        return SecretStr(key.get_secret_value().strip())

    @field_validator("url")
    @classmethod
    def _plain(cls, url: str) -> str:
        return url.rstrip("/")

    @field_validator("secret_key")
    @classmethod
    def _long(cls, key: SecretStr) -> SecretStr:
        if len(key.get_secret_value()) < 32:
            raise ValueError("must have 32 characters or more: make one with `openssl rand -base64 32`")
        return key

    @field_validator("browser_networks")
    @classmethod
    def _private_networks(cls, given: tuple[str, ...]) -> tuple[str, ...]:
        for net in given:
            try:
                ip_network(net, strict=False)
            except ValueError as exc:
                raise ValueError(f"DEZENT_BROWSER_NETWORKS has {net!r}: give networks such as 10.2.0.0/16") from exc
        return given

    @model_validator(mode="after")
    def _sound(self) -> Self:
        at = urlsplit(self.url)
        if at.scheme not in ("http", "https") or not at.hostname or at.path or at.query or at.username:
            raise ValueError("DEZENT_URL must be an origin, such as https://dezent.example.org")
        if self.search_url and urlsplit(self.search_url).scheme not in ("http", "https"):
            raise ValueError("DEZENT_SEARCH_URL must be the address of a SearXNG, such as http://searxng:8080")
        if self.calendar_url and urlsplit(self.calendar_url).scheme != "https":
            raise ValueError("DEZENT_CALENDAR_URL must be the https address of a CalDAV server")
        if self.mail_smtp and not self.mail_imap:
            raise ValueError("DEZENT_MAIL_SMTP needs DEZENT_MAIL_IMAP beside it")
        if urlsplit(self.model_base_url).scheme not in ("http", "https"):
            raise ValueError("DEZENT_MODEL_BASE_URL must be the address of a model server, such as http://gateway:6130/v1")
        if self.speech_url and urlsplit(self.speech_url).scheme not in ("http", "https"):
            raise ValueError("DEZENT_SPEECH_URL must be the address of a speech server, such as http://gateway:6130/v1")
        if self.login == "dev":
            if not (is_local(self.host) and is_local(at.hostname)):
                raise ValueError("DEZENT_LOGIN=dev lets everybody in as admin, so DEZENT_HOST and DEZENT_URL must be "
                                 "this machine's own (127.0.0.1, localhost)")
            return self
        given = {"ISSUER": self.oidc_issuer, "CLIENT_ID": self.oidc_client_id,
                 "CLIENT_SECRET": self.oidc_client_secret.get_secret_value()}
        missing = [f"DEZENT_OIDC_{name}" for name, value in given.items() if not value]
        if missing:
            raise ValueError(f"{', '.join(missing)}: needed to sign people in")
        if at.scheme == "http" and not is_local(at.hostname):
            raise ValueError("DEZENT_URL must be https: over http, anybody on the way can take over a session")
        issuer = urlsplit(self.oidc_issuer)
        if issuer.scheme != "https" and not is_local(issuer.hostname or ""):
            raise ValueError("DEZENT_OIDC_ISSUER must be https")
        return self

    @property
    def https(self) -> bool:
        return self.url.startswith("https://")
