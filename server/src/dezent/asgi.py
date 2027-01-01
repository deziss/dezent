"""The whole server: keystone and Dezent's routes under `/api`, the sign-in under `/auth`, the web app elsewhere."""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import timedelta

from fastapi import FastAPI
from keystone.agents import Keystone
from keystone.brief import brief_problems
from keystone.cli.extras import extra_problems
from keystone.connectors import connector_problems
from keystone.core.errors import ConfigError, Problem
from keystone.core.project import load_project
from keystone.observability import observability_problems
from keystone.own_agents import own_agent_problems
from keystone.server import create_app
from keystone.server.errors import refuse_alike
from keystone.standing import look_back_problems, standing_problems

from dezent import __version__
from dezent.auth import DezentAuth, SameOrigin
from dezent.bench.routes import bench_routes
from dezent.bench.running import Bench
from dezent.bench.store import Store
from dezent.database import Database
from dezent.oidc import Provider
from dezent.people import People
from dezent.routes import people_routes
from dezent.search import search_changes
from dezent.settings import Settings
from dezent.signin import sign_in_routes
from dezent.skills import skill_routes
from dezent.web import web_routes

log = logging.getLogger("dezent")


class StudioError(Exception):
    """The studio's keystone.yaml can't be used as it is."""


def load_studio(settings: Settings) -> Keystone:
    """What `keystone check` says about the studio, with the search of DEZENT_SEARCH_URL added when it is set. This is
    keystone's `project_problems`, which can't take the added part."""
    file = settings.studio / "keystone.yaml"
    try:
        project = load_project(file, strict=False, changes=search_changes(file, settings.search_url))
    except ConfigError as exc:
        raise StudioError("\n".join([f"{file} has problems:", *(str(p) for p in exc.problems or [exc.as_problem()])])
                          ) from exc
    keystone = Keystone.from_project(project, check=False)
    problems: list[Problem] = [
        *project.problems, *keystone.problems(), *extra_problems(project), *standing_problems(keystone),
        *observability_problems(keystone), *connector_problems(keystone), *brief_problems(keystone),
        *own_agent_problems(keystone), *look_back_problems(keystone)]
    wrong = [str(p) for p in problems if p.severity == "error"]
    if wrong:
        raise StudioError("\n".join([f"{settings.studio} has {len(wrong)} problem(s):", *wrong]))
    for problem in problems:
        log.warning("%s", problem)
    return keystone


def create(settings: Settings, keystone: Keystone | None = None) -> FastAPI:
    keystone = keystone or load_studio(settings)
    db = Database(settings.database_url.get_secret_value())
    people = People(db, admins=settings.admin_emails, session=timedelta(days=settings.session_days))
    auth = DezentAuth(settings, people)
    provider = None if settings.login == "dev" else Provider(
        settings.oidc_issuer, settings.oidc_client_id, settings.oidc_client_secret, f"{settings.url}/auth/callback",
        trust_email=settings.oidc_trust_email)
    api = create_app(keystone, auth=auth)
    people_routes(api, auth)
    bench = Bench(keystone, Store(db))
    bench_routes(api, bench)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        await db.open()
        try:
            async with api.router.lifespan_context(api):  # Starlette runs only that of the outermost app
                await bench.open()
                try:
                    yield
                finally:
                    await bench.close()
        finally:
            if provider is not None:
                await provider.close()
            await db.close()

    app = FastAPI(title="Dezent", version=__version__, lifespan=lifespan, docs_url=None, redoc_url=None,
                  openapi_url=None)
    app.state.api = api
    app.add_middleware(SameOrigin, settings=settings)
    refuse_alike(app)
    app.include_router(sign_in_routes(settings, people, provider))

    @app.get("/api/health")
    async def health() -> dict[str, str]:
        """In place of keystone's, which names the agents to people who are not signed in."""
        return {"status": "ok"}

    skill_routes(app, api, auth)  # before the mount: `/api/skills/starters` is not a skill's id
    app.mount("/api", api)
    if settings.web is not None:
        web_routes(app, settings.web, https=settings.https)
    return app
