"""`dezent`: run the server."""

from __future__ import annotations

import math
import sys
from types import FrameType

import uvicorn
from keystone.server.calls.line import MOST_BYTES
from pydantic import ValidationError

from dezent.asgi import StudioError, create
from dezent.settings import Settings

TIME_TO_SAY_SO = 5
"""Seconds between stopping the last runs and closing their streams."""


def main() -> None:
    try:
        settings = Settings()  # what is missing here, the environment has
        app = create(settings)
    except ValidationError as exc:
        for one in exc.errors():
            where = "".join(f"DEZENT_{str(part).upper()}: " for part in one["loc"])
            print(f"{where}{one['msg'].removeprefix('Value error, ')}", file=sys.stderr)
        raise SystemExit(2) from None
    except (StudioError, FileNotFoundError) as exc:
        print(exc, file=sys.stderr)
        raise SystemExit(2) from None
    api = app.state.api

    class Server(uvicorn.Server):
        def handle_exit(self, sig: int, frame: FrameType | None) -> None:
            api.state.runs.drain()  # new questions are refused from the signal on
            super().handle_exit(sig, frame)

    Server(uvicorn.Config(
        app, host=settings.host, port=settings.port, ws_max_size=MOST_BYTES, ws_per_message_deflate=False,
        timeout_graceful_shutdown=math.ceil(api.state.config.stop_seconds) + TIME_TO_SAY_SO)).run()


if __name__ == "__main__":
    main()
