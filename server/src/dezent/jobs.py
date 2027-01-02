"""Jobs: what agents do by themselves, at set times or when another system calls.

keystone's standing agents do the work. Dezent adds two things: every agent people can talk to may have jobs, also one
made in the browser; and a webhook can be called by what people really have. keystone takes calls signed as Standard
Webhooks says, which GitHub, Grafana, Alertmanager or a script with curl don't do. Here they show the job's secret in
their own way, and the call goes on signed."""

from __future__ import annotations

import hashlib
import hmac
import json
import time
from collections.abc import Mapping
from typing import Any
from uuid import uuid4

from fastapi import FastAPI, Request
from keystone.agents.unattended import free_members
from keystone.server.config import served_agents, server_config
from keystone.server.errors import Refused, body_within
from keystone.standing import Standing
from keystone.standing.hooks import LONGEST, signature

MOST_SENT = 1_000_000
"""GitHub sends far more than an agent needs; what is left of it has to fit in `LONGEST`."""
SIGNED = "webhook-signature"


class Jobs(Standing):
    """Those whose agent is any that people can talk to, and not only the assistant."""

    def entries(self) -> list[str]:
        served = served_agents(self.keystone, server_config(self.keystone))
        return [name for name in served if not free_members(name, self.keystone.agents)]


def shows_secret(secret: str, headers: Mapping[str, str], body: bytes) -> bool:
    """Whether the caller has the secret: GitHub signs with it, GitLab and everybody else send it along."""
    if given := headers.get("x-hub-signature-256"):
        right = "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
        return hmac.compare_digest(given.encode(), right.encode())
    scheme, _, bearer = headers.get("authorization", "").partition(" ")
    given = bearer.strip() if scheme.lower() == "bearer" else headers.get("x-gitlab-token", "")
    return bool(given) and hmac.compare_digest(given.encode(), secret.encode())


def without_links(value: Any) -> Any:
    """What GitHub sends is mostly addresses of its API. The page a person can open (`html_url`) stays."""
    if isinstance(value, dict):
        return {k: without_links(v) for k, v in value.items() if k == "html_url" or not k.endswith("_url")}
    return [without_links(v) for v in value] if isinstance(value, list) else value


def meets(sent: Any, conditions: list[str]) -> bool:
    """Whether what was sent has each `path=value` (`workflow_run.conclusion=failure,timed_out`: one of them)."""
    for condition in conditions:
        path, _, wanted = condition.partition("=")
        found = sent
        for step in path.split("."):
            found = found.get(step) if isinstance(found, dict) else None
        said = json.dumps(found) if isinstance(found, bool) else str(found)
        if found is None or said not in wanted.split(","):
            return False
    return True


def job_routes(app: FastAPI, standing: Standing) -> None:
    """In place of keystone's `POST /hooks/{id}`."""

    @app.post("/api/hooks/{id}", status_code=202)
    async def called(id: str, request: Request) -> dict[str, Any]:
        """Nobody is signed in here. Without the secret nothing is said of whether there is such a job."""
        body = await body_within(request, MOST_SENT, "hook.too_long", "a call")
        headers: Mapping[str, str] = request.headers
        if SIGNED not in headers:
            job = await (await standing.store()).get(id)
            if job is None or job.hook is None or not shows_secret(job.hook, headers, body):
                raise Refused(401, "hook.unsigned", "the call doesn't show the secret of a job", fix=(
                    "send it as `Authorization: Bearer whsec_…`, or give it to GitHub as the webhook's secret"))
            event = headers.get("x-github-event")
            if event == "ping":
                return {"accepted": False, "why": "the webhook works"}
            try:
                sent = json.loads(body)
            except (ValueError, RecursionError):
                sent = None
            if not meets(sent, request.query_params.getlist("if")):
                return {"accepted": False, "why": "it doesn't meet the address's `if`"}
            if event and isinstance(sent, dict):
                body = json.dumps({"event": event, **without_links(sent)}, ensure_ascii=False).encode()
            message, at = headers.get("x-github-delivery") or uuid4().hex, str(int(time.time()))
            headers = {"webhook-id": message, "webhook-timestamp": at, SIGNED: signature(job.hook, message, at, body)}
        if len(body) > LONGEST:
            raise Refused(413, "hook.too_long", f"a call may have {LONGEST // 1000} KB")
        taken = await standing.called(id, headers, body)
        if taken is None:
            raise Refused(401, "hook.unsigned", "the call is not signed as it has to be")
        if not taken:
            raise Refused(409, "hook.not_now", "it takes no calls now: it is paused, or too many wait already",
                          retry_after=60)
        return {"accepted": True}
