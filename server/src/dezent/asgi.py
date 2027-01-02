"""The whole server: keystone and Dezent's routes under `/api`, the sign-in under `/auth`, the web app elsewhere."""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import timedelta

from fastapi import FastAPI
from keystone.agents import Keystone
from keystone.cli.check import project_problems
from keystone.server import create_app
from keystone.server.errors import refuse_alike

from dezent import __version__
from dezent.auth import DezentAuth, SameOrigin
from dezent.bench.routes import bench_routes
from dezent.bench.running import Bench
from dezent.bench.store import Store
from dezent.database import Database
from dezent.extras import studio_changes
from dezent.jobs import Jobs, job_routes
from dezent.library.chat import ChatPictures, chat_picture_routes
from dezent.library.routes import library_routes
from dezent.library.service import Library
from dezent.library.sources import Sources, sources_routes
from dezent.oidc import Provider
from dezent.people import People
from dezent.routes import people_routes
from dezent.settings import Settings
from dezent.signin import sign_in_routes
from dezent.skills import skill_routes
from dezent.watch.routes import watch_routes
from dezent.watch.service import Watch
from dezent.web import web_routes

log = logging.getLogger("dezent")


class StudioError(Exception):
    """The studio's keystone.yaml can't be used as it is."""


def load_studio(settings: Settings) -> Keystone:
    """What `keystone check` says about the studio, with the search and the media services that `.env` names."""
    keystone, problems = project_problems(settings.studio, changes=studio_changes(settings))
    wrong = [str(p) for p in problems if p.severity == "error"]
    if keystone is None or wrong:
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
    jobs = Jobs(keystone)  # before the server is made, which works with the one that is there
    api = create_app(keystone, auth=auth)
    people_routes(api, auth)
    bench = Bench(keystone, Store(db))
    bench_routes(api, bench)
    library = Library(db, keystone, settings, settings.studio / "var" / "library")
    keystone.services["library"] = library  # the library's tools find it through a run's services
    library_routes(api, library)
    chat_picture_routes(api, ChatPictures(
        db, keystone, library, sees=settings.vision_model in ("", settings.model)))
    sources = Sources(db, keystone, library)
    sources_routes(api, sources)
    watch = Watch(db, keystone, library, settings)
    keystone.services["watch"] = watch  # watch_video finds it through a run's services
    watch_routes(api, watch)
    if watch.on:
        keystone.uses.add("computer")  # a person signs in by hand in the browser of `watch`; no agent has one

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        await db.open()
        try:
            async with api.router.lifespan_context(api):  # Starlette runs only that of the outermost app
                await bench.open()
                await library.open()
                await sources.open()
                await watch.open()
                try:
                    yield
                finally:
                    await watch.close()
                    await sources.close()
                    await library.close()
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

    job_routes(app, jobs)
    skill_routes(app, api, auth)  # before the mount: `/api/skills/starters` is not a skill's id
    app.mount("/api", api)
    if settings.web is not None:
        web_routes(app, settings.web, https=settings.https)
    return app
