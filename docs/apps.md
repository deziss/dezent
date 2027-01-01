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

## Connect your other apps

Each one serves MCP itself, at the path `/mcp`, and is off until you set it up. Choose the app under **Start from**, give
its address, and paste its key as the **Key**. All of them only read until you allow more on their side.

| App | From | Switch it on there | Key | More than reading |
|---|---|---|---|---|
| llm-secure-gateway | 2.7 | Connect servers to its MCP gateway | A virtual key with the scope `mcp:tools` | Depends on the servers behind it |
| conman | 2.10 | `MCP_ENABLED=true` | An API key from **Profile → API keys** (Pro) | `MCP_ALLOW_WRITES=true`: start, stop, restart containers |
| movexa | 1.1 | Set `MOVEXA_API_TOKEN` | The same token | `MOVEXA_MCP_ALLOW_WRITES=true`: plan, start, cancel, resume |
| tasch | 0.11 | `api.enabled`, `auth.enabled`, `api.mcp` | The token of one of its users | `api.mcp_writes`: cancel a job |
| ReadyHai | 3.15 | `readyhai mcp --http ADDRESS:8790` | `READYHAI_MCP_TOKEN` | `READYHAI_MCP_ALLOW_WRITES` |
| proc-sentry | 1.1 | Set `MCP_TOKEN`; port 9105, one app for each machine | The same token | Nothing |
| bucketool | 1.4 | `mcp.enabled`, then `bucketool mcp`; port 8765 | `BUCKETOOL_MCP_KEY` | `mcp.writes`: back up, verify |
| dbtool | 1.6 | `mcp.enabled`, then `dbtool mcp`; port 8766 | `DBTOOL_MCP_KEY` | `mcp.writes`: back up, verify |
| milbakman | 1.1 | `MILBAKMAN_MCP_ENABLED=true`, then `./milvus.sh mcp`; port 8767 | `MILBAKMAN_MCP_TOKEN` | `MILBAKMAN_MCP_WRITES=true`: back up |

- **Same machine:** ReadyHai, tasch and the three backup tools listen on 127.0.0.1, which Dezent's container can't reach. Let
  them listen on the Docker bridge's address (often 172.17.0.1) and connect `http://host.docker.internal:PORT/mcp`.
- **Other machine:** the key travels with every request, so put TLS in front, or use a private network such as a VPN.
- **Tools to accept:** on the app's page, **Choose the … tools said to only read** ticks them in one go. Look at them before
  you accept: the app itself says which tools only read.

## Connect Files on a computer

Run `dezent-files` on the computer whose files you organize: `init` with the folders, then `serve`. Choose
**Files on a computer**, give its address (`http://127.0.0.1:8769/mcp` on the same computer) and the key that `init`
printed. Its tools only read until you accept them; the two that change files ask each time. See [files.md](files.md).

## Connect GitHub

1. On GitHub, make a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new). Choose
   the repositories and give read permissions only.
2. In Dezent, choose **GitHub** and paste the token as the **Key**. The address is
   `https://api.githubcopilot.com/mcp/readonly`, which offers only tools that read.
3. To let agents write as well, give the token write permissions and use `https://api.githubcopilot.com/mcp/`.

## Connect Grafana

1. In Grafana, make a service account with the role Viewer, and a token for it.
2. Run [mcp-grafana](https://github.com/grafana/mcp-grafana) with `-t streamable-http --disable-write`, which leaves out
   the tools that write. Give it `GRAFANA_URL`, that token as `GRAFANA_SERVICE_ACCOUNT_TOKEN`, and a long random
   `MCP_GRAFANA_SERVER_TOKEN`.
3. It listens on `localhost:8000`. For Dezent to reach it, set `--address`, and name the host and port that Dezent calls
   in `--allowed-hosts`.
4. In Dezent, choose **Grafana**, give its address, and paste `MCP_GRAFANA_SERVER_TOKEN` as the **Key**.

## Connect Argo CD

1. In Argo CD, make an API token for an account that may only read.
2. Run [mcp-for-argocd](https://github.com/argoproj-labs/mcp-for-argocd) with `http`. Give it `ARGOCD_BASE_URL`, that
   token as `ARGOCD_API_TOKEN`, a long random `MCP_AUTH_TOKEN`, and `MCP_READ_ONLY=true`, which leaves out the tools
   that create, change, delete or sync.
3. It listens on `127.0.0.1:3000`. For Dezent to reach it, set `MCP_BIND_ADDRESS`, such as to `0.0.0.0`.
4. In Dezent, choose **Argo CD**, give its address with `/mcp`, and paste `MCP_AUTH_TOKEN` as the **Key**.

## Connect Hugging Face

1. On Hugging Face, make a [token](https://huggingface.co/settings/tokens) with the role **read**. With it, the server
   gets no tools that create repositories or run Jobs.
2. In Dezent, choose **Hugging Face** and paste the token as the **Key**. The address is `https://huggingface.co/mcp`.
3. Which tools and Spaces it offers is set in your [MCP settings](https://huggingface.co/settings/mcp). A Space is
   somebody's own app, so look at its tools before you accept them.

## Ready-made agents

Under **Agents → New agent** there are three teams for these apps, beside the [agents for roles](agents.md). Each makes a lead, one reader for each app that is
connected and has accepted tools, and a small suite of tests.

| Agent | Apps |
|---|---|
| Server watcher | rackmap, proc-sentry |
| Backup checker | dbtool, bucketool, milbakman |
| Job and migration watcher | tasch, movexa |

One app of a team is enough to start. Connect another later, and **Add** puts its reader into the team; its tests are
yours to add. Apps are found by name: `proc-sentry-node1` and `proc-sentry-node2` each get a reader. Accept only the tools
that read if the team should only look.

A broad question to a team takes 30 to 60 seconds, because each reader looks things up and the lead's answer is checked.
Talk to a reader itself for a quick look at one app.

## Connect an app without MCP

An HTTP API with an OpenAPI description can be served as MCP by the engine: `keystone mcp serve <folder>` reads the
folder's OpenAPI contract and `tools.yaml`, and serves the API's read operations as tools at `/mcp` (`--host` and
`--port`, by default 127.0.0.1:8765, which is also bucketool's). Only reads and declared simulations become tools. A caller sees only the tools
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
