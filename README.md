# Dezent

An agent studio for your own apps: build AI agents, connect them to the software you already run, and see what
they did and what it cost.

> **Status: early development.** Nothing here is ready to install yet.

| Part | What it does |
|---|---|
| Chat | Talk to your agents, with sources, files and approvals |
| Agents | Build and change agents in the browser, with versions and rollback |
| Apps | Connect your apps as tools, and choose which agent may use what |
| Runs | Every run with its steps, failures, tokens and cost |
| Tests | Saved questions that an agent has to pass before a new version goes live |

It runs on [keystone-agents](https://github.com/deziss/keystone-agents), a Python library for teams of agents.

## Layout

| Folder | |
|---|---|
| `web/` | The web app: React, Vite, Tailwind |

## Work on it

You need Node.js 22.12 or newer.

```bash
cd web
npm ci
npm run check && npm test && npm run build
```

## Licence

[AGPL-3.0](LICENSE). The web app began as a copy of keystone-frontend by Hemant Soni: see [NOTICE](NOTICE).
