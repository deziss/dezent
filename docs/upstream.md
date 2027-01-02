# What Dezent takes from the projects it learns from

Dezent's engine is our fork of [keystone-agents](https://github.com/hsoni0303/keystone-agents), and its web app began as a copy
of [keystone-frontend](https://github.com/hsoni0303/keystone-frontend). The third one,
[keystone-travel-demo](https://github.com/hsoni0303/keystone-travel-demo), shows what both can do. We only read them, and
push nothing there.

## Staying up to date

Each Monday the workflow [Upstream](../.github/workflows/upstream.yml) compares the three with the commits in
[`.github/upstream.txt`](../.github/upstream.txt). When something is new, it opens one issue with the list. Nothing is
taken over by itself. By hand: `./deploy/upstream.sh`.

1. Read the commits, and decide for each: take it, or write below why not.
2. Engine: merge into `deziss/keystone-agents`, then move the commit in `server/pyproject.toml`. Web app: write it in Dezent's
   own way.
3. Put the new commits in `.github/upstream.txt`, change the list below, and close the issue.

## The list

Last looked at on 2 January 2027.

| Feature | In Dezent |
|---|---|
| Chat, board, sources, activity, helpers | yes |
| Jobs, webhooks, morning brief | yes, since 0.10.0 ([jobs](jobs.md)) |
| One lasting assistant, work in the background, looking around by itself | yes, since 0.11.0 ([assistant](assistant.md)) |
| Bots of one's own, group chats, bots that ask each other | yes, since 0.11.0 |
| Quick and deep answers | yes, since 0.11.0 |
| Deep research | yes, since 0.11.0, with [web search](search.md) |
| An agent's own notebook; notes on answers that the agent reads | yes, since 0.11.0 |
| Telegram | yes, since 0.11.0, with a bot's token |
| Mail and calendar | yes, since 0.11.0, with your servers (IMAP, CalDAV). Google's and Microsoft's sign-in pages: not yet |
| Projects ([projects.md](projects.md)), files, notes, to-dos, skills, memory, usage, shared chats | yes |
| Voice and live calls | yes ([voice](voice.md)); Dezent adds the camera |
| Apps over MCP, tests of agents | yes ([apps](apps.md), [tests](tests.md)) |
| A handbook that agents answer from | **not yet**: it needs a page to add documents |
| Requests that a manager approves | **not yet**: it needs a process of your own to model |
| Checks of a finished report against points and its sources | **not yet**: a setting for each agent in the studio |
| Small web apps that agents make and try out | **no**: trying them needs Docker rights |
| A browser and terminal for agents | **no**: needs Docker rights. Videos are watched in a browser without them ([watch](watch.md)) |
| Drawn characters, and dressing them | **no**: agents have signatures here |
| Parts for other React apps, one part in a frame | **no**: Dezent is one app |
