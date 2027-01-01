/* The rules of the Apps page that are not screens: what a form may send, what changed in a tool, which tools are accepted,
and where a refusal of the server belongs. Pure, so that they are tested without a browser. */
import type { App, AppTool, Said } from '@/lib/data/apps';

export const NAME = /^[a-z][a-z0-9_-]{0,62}$/;
const TOKEN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/;
/** Headers the client writes itself, and those of the MCP protocol: the server refuses them too. */
const RESERVED = new Set(['host', 'connection', 'content-length', 'content-type', 'transfer-encoding', 'accept']);

export type Field = 'name' | 'address' | 'key' | 'headers' | 'top';
export interface Problem {
  field: Field;
  message: string;
}
export interface Row {
  name: string;
  value: string;
}
export interface Form {
  name: string;
  url: string;
  transport: 'streamable_http' | 'sse';
  /** Typed now; '' keeps the one there is, or sends none. */
  key: string;
  /** The server holds an Authorization header whose value is not shown. */
  keyKept: boolean;
  rows: Row[];
}

export function nameProblem(name: string): string | null {
  return NAME.test(name) ? null : 'Small letters, digits, - and _, beginning with a letter, up to 63 characters.';
}

/** Why an address can't be asked, in a person's words; null when it can. The server checks the same, and more. */
export function addressProblem(url: string): string | null {
  let at: URL;
  try {
    at = new URL(url.trim());
  } catch {
    return 'This is no address. It begins with https://, such as https://tools.example.org/mcp';
  }
  if (at.protocol !== 'https:' && at.protocol !== 'http:') return 'An address begins with http:// or https://';
  if (at.username || at.password) return 'Leave out what stands before the @. A key goes in the key field.';
  if (at.search || at.hash || url.includes('?') || url.includes('#')) return 'Leave out what stands after the ? or #. A key goes in the key field.';
  return null;
}

/** The origin of an address: a changed one means that the keys are given again. */
export const originOf = (url: string): string | null => {
  try {
    return new URL(url.trim()).origin;
  } catch {
    return null;
  }
};

/** A preset that knows its path fills it in when the address has none: `rackmap.lan:8080` becomes `…/api/v1/mcp`. */
export function withPath(url: string, path: string | undefined): string {
  if (!path) return url.trim();
  try {
    const at = new URL(url.trim());
    if (at.pathname === '/' || at.pathname === '') at.pathname = path;
    return at.toString();
  } catch {
    return url.trim();
  }
}

/** The headers to send, as the server takes them. A kept value goes as null, which the server keeps for this address
 *  only; a changed host therefore needs every value again. */
export function headersOf(form: Form, before: { names: string[]; movedHost: boolean }): { headers: Record<string, string | null> } | { problem: Problem } {
  const entries: [string, string | null][] = [];
  const key = form.key.trim();
  // a kept value is asked for by the very name it is kept under: the server compares them letter by letter
  const keptAs = (name: string) => before.names.find(n => n.toLowerCase() === name.toLowerCase());
  if (key) entries.push(['Authorization', `Bearer ${key}`]);
  else if (form.keyKept) entries.push([keptAs('Authorization') ?? 'Authorization', null]);
  for (const row of form.rows) {
    const name = row.name.trim();
    const value = row.value.trim();
    if (!name && !value) continue;
    if (!TOKEN.test(name)) return { problem: { field: 'headers', message: `“${name || 'Blank'}” is no header name. Use letters, digits and -.` } };
    if (RESERVED.has(name.toLowerCase()) || name.toLowerCase().startsWith('mcp-')) {
      return { problem: { field: 'headers', message: `${name} is set by Dezent itself and can't be given.` } };
    }
    if (value) entries.push([name, value]);
    else if (keptAs(name)) entries.push([keptAs(name)!, null]);
    else return { problem: { field: 'headers', message: `Give ${name} a value.` } };
  }
  const seen = new Set<string>();
  for (const [name] of entries) {
    const lower = name.toLowerCase();
    if (seen.has(lower)) return { problem: { field: 'headers', message: `${name} is given twice.` } };
    seen.add(lower);
  }
  if (before.movedHost && entries.some(([, value]) => value === null)) {
    const kept = entries.some(([name, value]) => value === null && name.toLowerCase() === 'authorization');
    return {
      problem: {
        field: kept ? 'key' : 'headers',
        message: 'Changing the host means giving the key again: a kept value goes only to the address it was given for.',
      },
    };
  }
  return { headers: Object.fromEntries(entries) };
}

/** Where a refusal of the server belongs. The words are the engine's: `body.url` for a malformed request, else its reason. */
export function fieldOf(reason: string): Field {
  const where = /body\.(\w+)/.exec(reason)?.[1];
  if (where === 'url') return 'address';
  if (where === 'headers') return 'headers';
  if (/a name has/i.test(reason)) return 'name';
  if (/address|begins with http/i.test(reason)) return 'address';
  if (/another host|secrets are not kept|key/i.test(reason)) return 'key';
  if (/header/i.test(reason)) return 'headers';
  return 'top';
}

/** The fields of a tool's definition that differ from what was accepted, by name. */
export function changesOf(now: Said, was: Said | null): (keyof Said)[] {
  if (!was) return [];
  return (['description', 'parameters', 'hints'] as const).filter(field => stable(now[field]) !== stable(was[field]));
}
/** JSON with its keys sorted, so that two equal definitions read the same. */
export const stable = (value: unknown): string =>
  JSON.stringify(value, (_, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x);

/** The tools that are checked when the page opens: those accepted and unchanged. New and changed ones wait for a person. */
export const checkedAtStart = (tools: AppTool[]): string[] => tools.filter(t => t.state === 'accepted').map(t => t.name);

/** The full set the accept call takes: each checked tool with the fingerprint that was looked at. A gone tool is not
 *  listed, since it isn't there to be looked at. */
export function acceptBody(tools: AppTool[], checked: string[]): Record<string, string> {
  const on = new Set(checked);
  return Object.fromEntries(tools.filter(t => on.has(t.name) && t.state !== 'gone').map(t => [t.name, t.fingerprint]));
}
/** The tools agents have now that the accept call would take back. */
export const takenBack = (accepted: string[] | null, body: Record<string, string>): string[] =>
  (accepted ?? []).filter(name => !(name in body));

/** The `reads` list with one name put in or taken out. Names are exact here; a pattern stays as the admin wrote it. */
export const withRead = (reads: string[], name: string, on: boolean): string[] =>
  on ? [...reads.filter(r => r !== name), name] : reads.filter(r => r !== name);

/** The tools a server says only read, and that aren't given as reads yet. It is a claim of the server: a person takes it
 *  over with a press, never the page by itself. A changed tool isn't among them, since it is to be looked at. */
export const saidToRead = (tools: AppTool[], checked: string[]): string[] => {
  const on = new Set(checked);
  return tools.filter(t => (t.state === 'new' || t.state === 'accepted') && t.hints.readOnlyHint === true && t.hints.destructiveHint !== true
    && !(t.reads && on.has(t.name))).map(t => t.name);
};

/** A pattern of `reads` other than the name itself that still makes the tool a read, if there is one. */
export function coveredBy(reads: string[], name: string): string | null {
  return reads.find(pattern => pattern !== name && globs(pattern, name)) ?? null;
}
const globs = (pattern: string, name: string) =>
  new RegExp(`^${pattern.split('*').map(part => part.split('?').map(x => x.replace(/[.+^${}()|[\]\\]/g, '\\$&')).join('.')).join('.*')}$`).test(name);

const CLAIMS: Record<string, [yes: string, no: string]> = {
  readOnlyHint: ['only reads', 'can change things'],
  destructiveHint: ['can delete or overwrite', 'deletes nothing'],
  idempotentHint: ['safe to repeat', 'repeating it does more'],
  openWorldHint: ['reaches outside systems', 'stays in its own system'],
};
/** What a server claims of a tool, in words. Its nulls are no claim, and a hint without words here is shown as it is. */
export const claimsOf = (hints: Record<string, unknown>): string[] =>
  Object.entries(hints).filter(([, v]) => v !== null && v !== undefined)
    .map(([name, v]) => (Object.hasOwn(CLAIMS, name) && typeof v === 'boolean' ? CLAIMS[name][v ? 0 : 1] : `${name}: ${JSON.stringify(v)}`));

/** The parameters of a tool, in a line each. `parameters` is the JSON schema the server gave. */
export function paramsOf(schema: Record<string, unknown>): { name: string; type: string; required: boolean; about: string }[] {
  const props = (schema.properties ?? {}) as Record<string, { type?: unknown; description?: unknown }>;
  const required = Array.isArray(schema.required) ? (schema.required as string[]) : [];
  return Object.entries(props).map(([name, p]) => ({
    name,
    type: typeof p.type === 'string' ? p.type : Array.isArray(p.type) ? p.type.join(' or ') : 'any',
    required: required.includes(name),
    about: typeof p.description === 'string' ? p.description : '',
  }));
}

/** The form of an app as it is kept, for the change form. The key is never filled in: only that one is kept. */
export function formOf(app: App): Form {
  return {
    name: app.name,
    url: app.url ?? '',
    transport: app.transport === 'sse' ? 'sse' : 'streamable_http',
    key: '',
    keyKept: app.headers.some(h => h.toLowerCase() === 'authorization'),
    rows: app.headers.filter(h => h.toLowerCase() !== 'authorization').map(name => ({ name, value: '' })),
  };
}
export const EMPTY: Form = { name: '', url: '', transport: 'streamable_http', key: '', keyKept: false, rows: [] };

/** What is known of an app before it is connected. Only what the project's own docs say is here. */
export interface Preset {
  id: string;
  name: string;
  /** Its MCP path, added to an address that has none. */
  path?: string;
  /** The address of a hosted app, the same for everybody. An app you run yourself has none. */
  url?: string;
  placeholder: string;
  note: string;
}
export const PRESETS: Preset[] = [
  {
    id: 'rackmap', name: 'rackmap', path: '/api/v1/mcp', placeholder: 'https://rackmap.example.org/api/v1/mcp',
    note: 'Its MCP path is /api/v1/mcp, added when the address has none. Make a token there with the scope mcp:read, and give it as the key: it is sent as Authorization: Bearer.',
  },
  {
    id: 'llm-gateway', name: 'LLM gateway', path: '/mcp', placeholder: 'https://gateway.example.org/mcp',
    note: 'llm-secure-gateway. The key is a virtual key with the scope mcp:tools. Its tools are those of the servers connected to the gateway.',
  },
  {
    id: 'conman', name: 'conman', path: '/mcp', placeholder: 'https://conman.example.org/mcp',
    note: 'From conman 2.10. Set MCP_ENABLED=true there. The key is an API key made under Profile, API keys (Pro), and it can do what its owner can.',
  },
  {
    id: 'movexa', name: 'movexa', path: '/mcp', placeholder: 'http://movexa.internal:8080/mcp',
    note: 'From movexa 1.1. The key is its MOVEXA_API_TOKEN. Starting and stopping runs needs MOVEXA_MCP_ALLOW_WRITES=true there.',
  },
  {
    id: 'tasch', name: 'tasch', path: '/mcp', placeholder: 'http://tasch.internal:8080/mcp',
    note: 'From tasch 0.11. Set api.enabled, auth.enabled and api.mcp there. The key is the token of one of its users, and it sees that user\'s jobs.',
  },
  {
    id: 'readyhai', name: 'ReadyHai', path: '/mcp', placeholder: 'http://readyhai.internal:8790/mcp',
    note: 'From ReadyHai 3.15. Start it with readyhai mcp --http and an address Dezent can reach. The key is its READYHAI_MCP_TOKEN.',
  },
  {
    id: 'proc-sentry', name: 'proc-sentry', path: '/mcp', placeholder: 'http://node1.internal:9105/mcp',
    note: 'From proc-sentry 1.1, one app for each machine, on its metrics port. The key is its MCP_TOKEN. It only reads.',
  },
  {
    id: 'bucketool', name: 'bucketool', path: '/mcp', placeholder: 'http://backup.internal:8765/mcp',
    note: 'From bucketool 1.4. Start it with bucketool mcp. The key is its BUCKETOOL_MCP_KEY.',
  },
  {
    id: 'dbtool', name: 'dbtool', path: '/mcp', placeholder: 'http://backup.internal:8766/mcp',
    note: 'From dbtool 1.6. Start it with dbtool mcp. The key is its DBTOOL_MCP_KEY.',
  },
  {
    id: 'milbakman', name: 'milbakman', path: '/mcp', placeholder: 'http://milvus.internal:8767/mcp',
    note: 'From milbakman 1.1. Start it with ./milvus.sh mcp. The key is its MILBAKMAN_MCP_TOKEN.',
  },
  {
    id: 'github', name: 'GitHub', path: '/mcp/readonly', url: 'https://api.githubcopilot.com/mcp/readonly', placeholder: 'https://api.githubcopilot.com/mcp/readonly',
    note: 'Hosted by GitHub. The key is a fine-grained personal access token. This address only reads; https://api.githubcopilot.com/mcp/ also writes.',
  },
  {
    id: 'grafana', name: 'Grafana', path: '/mcp', placeholder: 'http://grafana-mcp.internal:8000/mcp',
    note: 'mcp-grafana. Start it with -t streamable-http --disable-write. The key is its MCP_GRAFANA_SERVER_TOKEN.',
  },
  {
    id: 'argo-cd', name: 'Argo CD', path: '/mcp', placeholder: 'http://argocd-mcp.internal:3000/mcp',
    note: 'mcp-for-argocd. Start it with http and MCP_READ_ONLY=true. The key is its MCP_AUTH_TOKEN.',
  },
  {
    id: 'hugging-face', name: 'Hugging Face', path: '/mcp', url: 'https://huggingface.co/mcp', placeholder: 'https://huggingface.co/mcp',
    note: 'Hosted by Hugging Face. The key is a token with the role read.',
  },
  {
    id: 'dezent-files', name: 'Files on a computer', path: '/mcp', placeholder: 'http://127.0.0.1:8769/mcp',
    note: 'dezent-files, on the computer whose files are organized. Run dezent-files init there, then dezent-files serve. The key is the one init printed. Folders are given at init; it moves and trashes only inside them.',
  },
  { id: 'any', name: 'Any MCP server', placeholder: 'https://tools.example.org/mcp', note: 'A server that speaks MCP over HTTP. Give its key if it wants one.' },
];
