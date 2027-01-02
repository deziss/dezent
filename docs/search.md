# Web search

The assistant can search the web when a search service is set up. Dezent uses **SearXNG**, a search service you run
yourself. It asks other search engines and gives the answers to the assistant, without keeping who asked.

## Turn it on

1. Start it beside Dezent:

   ```bash
   docker compose --profile search up -d
   ```

2. In `.env` set the address Dezent uses inside the compose network:

   ```
   DEZENT_SEARCH_URL=http://searxng:8080
   ```

   With `compose.local.yaml`, the address is `http://127.0.0.1:7435`.

3. Restart Dezent (`docker compose up -d`). The assistant now has `web_search`.

The SearXNG runs with no port of its own: only Dezent reaches it. Its settings are in
[`deploy/searxng/settings.yml`](../deploy/searxng/settings.yml). They allow the JSON answer Dezent reads and switch off
SearXNG's own rate limiter, as Dezent asks for a few searches at a time. It makes itself a new secret at each start.

Wikipedia, Wikidata and OpenStreetMap ask every searcher for a way to be reached, so SearXNG leaves them out until you
set `SEARXNG_CONTACT_URL` in `.env` (a page or a `mailto:` address). Those services see it.

## Turn it off

Leave `DEZENT_SEARCH_URL` empty, and do not start the profile. Then the assistant has no `web_search`, and nothing in
Dezent asks for one. Nothing else changes.

## If you already run SearXNG

Point `DEZENT_SEARCH_URL` at it, such as `http://host.docker.internal:8888`. Its settings must allow `json` in
`search.formats`, or Dezent gets no answer.
