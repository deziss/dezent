# Dezent

An agent studio for your own apps: build AI agents, connect them to the software you already run, and see what
they did and what it cost.

> **Status: early (0.8).** Made for a small team on one server. Settings and tables may still change between
> versions: read the [release notes](https://github.com/deziss/dezent/releases) and back up before you update.

| Part | What it does |
|---|---|
| Chat | Talk to your agents, with sources, files and approvals |
| Agents | Build and change agents in the browser, with versions and rollback, or start from one of 33 ready-made roles ([more](docs/agents.md)) |
| Apps | Connect your apps as tools, and choose which agent may use what ([more](docs/apps.md)) |
| Runs | Every run with its steps, failures, tokens and cost |
| Tests | Saved questions, run against a draft or an earlier version; if you want, one must pass them to be saved ([more](docs/tests.md)) |
| Skills | Ways of working that agents follow: team and your own, ready-made ones, and import with a check first ([more](docs/skills.md)) |
| Search | Optional web search for the assistant, with SearXNG you run yourself ([more](docs/search.md)) |
| Files | Files on your own Linux or Windows computer: find, organize, trash and undo, in folders you choose ([more](docs/files.md)) |
| Media | Optional pictures, video, voices and music, after your yes each time; not tried on a real service yet ([more](docs/media.md)) |
| Assistant and bots | One lasting chat that gives longer work away, bots of your own that work together, deep research, Telegram, mail and calendar ([more](docs/assistant.md)) |
| Jobs | Agents that work at set times, or when GitHub, Grafana or a script calls; ready-made ones for servers, builds, alerts and models ([more](docs/jobs.md)) |
| Voice and camera | Speak your question, send a photo or video from the camera, and talk with an agent in a live call that can see your camera ([more](docs/voice.md)) |
| Library | Screenshots and saved videos read into the database, picture and sound, and searched by people and agents ([more](docs/library.md)) |
| Watch | A video of a web page, played in a browser of the server and kept in the library; off unless you turn it on ([more](docs/watch.md)) |

What it takes from other projects, and how it stays up to date: [docs/upstream.md](docs/upstream.md).

It runs on [keystone-agents](https://github.com/deziss/keystone-agents), a Python library for teams of agents.

## Layout

| Folder | |
|---|---|
| `web/` | The web app: React, Vite, Tailwind |
| `server/` | The server: sign-in, people, and keystone's API under `/api` |
| `studio/` | The agents it starts with, in `keystone.yaml` |
| `deploy/` | The check that the image starts |

## Run it with Docker

```bash
cp .env.example .env     # then fill it in
docker compose up -d
```

This takes the released image `ghcr.io/deziss/dezent`; `docker compose up -d --build` builds it from this folder. To stay
on one version, set `DEZENT_VERSION` in `.env`. Dezent then listens on
`127.0.0.1:7400`. Put a proxy with https in front of it that serves `DEZENT_URL`, and register
`DEZENT_URL/auth/callback` with your sign-in service.

**To try it on your own Linux machine** no sign-in service is needed. Fill in `DEZENT_SECRET_KEY`,
`POSTGRES_PASSWORD` and the model, and open http://localhost:7400. Whoever opens it is the admin, so it listens only on
that machine:

```bash
docker compose -f compose.yaml -f compose.local.yaml up -d
```

What to back up: the volume `db` (`docker compose exec db pg_dump -U dezent dezent`), the volume `files`, and
`DEZENT_SECRET_KEY`, without which the keys of connected apps can't be read.

## Known alerts

GitHub reports [GHSA-rr9w-vmjp-9cg9](https://github.com/advisories/GHSA-rr9w-vmjp-9cg9) for Pillow: a division in
`ImageMath` can crash the process. The fix is merged upstream and expected in Pillow 13.1, which isn't released yet.
Dezent and keystone-agents don't use `ImageMath`. Pillow is updated here once the release is there.

## Work on it

You need Node.js 22.12 or newer.

```bash
cd web
npm ci
npm run check && npm test && npm run build
```

The server needs [uv](https://docs.astral.sh/uv/) and a PostgreSQL. This starts it on http://localhost:7400 with
everybody who can reach it as admin, which it does only on your own machine:

```bash
cd server
uv sync
export DEZENT_LOGIN=dev DEZENT_STUDIO=../studio DEZENT_SECRET_KEY="$(openssl rand -base64 32)"
export DEZENT_DATABASE_URL=postgresql://user:password@127.0.0.1:5432/dezent
uv run dezent
```

`DEZENT_MODEL_BASE_URL`, `DEZENT_MODEL` and `DEZENT_MODEL_API_KEY` name the model server. All other settings are in
[`settings.py`](server/src/dezent/settings.py). The tests make their own database on the server that
`DEZENT_TEST_DATABASE_URL` names, and drop it afterwards:

```bash
uv run ruff check . && uv run mypy && uv run pytest
```

## Licence

[AGPL-3.0](LICENSE). The web app began as a copy of keystone-frontend by Hemant Soni: see [NOTICE](NOTICE).
