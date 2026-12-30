# Apps

An app is an MCP server with an address. Its tools reach an agent only after somebody accepts them, and only the
tools marked as reads run without a person's yes. Admins connect apps under **Apps**; the engine's rules are in
[keystone-agents](https://github.com/deziss/keystone-agents) (`documentation/tools.md`).

## Connect rackmap

1. In rackmap, as an admin, open **Settings → MCP** and click **New token**. Tick `mcp:read` only, keep the role cap
   at viewer, and set an expiry. Copy the token (`mcp_…`) at once: rackmap shows it only once.
2. In Dezent, open **Apps → Connect an app** and choose **rackmap**. Its name is filled in. The address is your
   rackmap's host; the path `/api/v1/mcp` is added when you leave it out. Paste the token as the **Key**.
3. **Connect.** The app's page then looks at its tools. A wrong key or an unreachable address is said there; fix it
   with **Change**.
4. For each tool that only reads (rackmap has 13, such as `list_servers`, `get_server` and `list_alerts`), tick
   **Give to agents** and switch **reads** on. Then **Accept**. Writes are not reads: each call waits for a yes.
5. Give the app to an agent on that agent's page. Everybody who uses such an agent works with this app's one key.

## Connect an app without MCP

An HTTP API with an OpenAPI description can be served as MCP by the engine: `keystone mcp serve <folder>` reads the
folder's OpenAPI contract and `tools.yaml`, and serves the API's read operations as tools at `/mcp` (`--host` and
`--port`, by default 127.0.0.1:8765). Only reads and declared simulations become tools. A caller sees only the tools
of its scopes if it sends `x-keystone-scopes`; without that header it sees the whole service. **It does not
check who calls:** whoever reaches its port can list its tools, so keep it on a private network. `require_token: true` in
`tools.yaml` refuses calls without a token; whether the token is good is for your API to say. Connect the address it
serves like any other app. The key you give is the token your API receives, for everybody alike.

## Rules that hold

- Nothing reaches an agent before it is accepted. Changing the address forgets what was accepted.
- A key is kept sealed and never shown again; replace it with **Change**.
- Changing the host means giving the keys again. A kept value goes only to the address it was given for.
- An app an agent uses can't be removed; the page names the agents.
- Admins only. Cloud metadata and link-local addresses are refused.
