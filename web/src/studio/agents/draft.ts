/* The agent being edited, as one document. The form, the raw view and the team canvas all change this same document, and
   each changes only what it knows: any other field (limits, report, middleware, ...) is carried over untouched, so that
   a person who edits the prompt here does not lose what the project's files set. Plain functions, so tests can hold them. */
import type { Change, Doc, Problem } from '../../lib/data/specs';

/** The fields that the form and the canvas show and change. Every other field is kept as it is. */
export const KNOWN = ['kind', 'description', 'prompt', 'model', 'tools', 'mcp', 'skills', 'members', 'labels'] as const;

/** The kinds a person may choose here; the others are set in the project's files. */
export const KINDS: [string, string][] = [['worker', 'Works alone, with its tools'], ['orchestrator', 'Leads a team of agents']];

export const blank = (): Doc => ({ kind: 'worker', description: '' });

/** The raw view: an agent is one object of settings. */
export function fromRaw(text: string): { doc: Doc } | { error: string } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    return { error: `Not complete yet: ${(e as Error).message}` };
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: 'An agent is written as { … } with its settings inside.' };
  return { doc: value as Doc };
}
export const toRaw = (doc: Doc) => JSON.stringify(doc, null, 2);
export const same = (a: Doc, b: Doc) => JSON.stringify(a) === JSON.stringify(b);
/** Fields of the document that nothing here shows, such as `limits` or `report`. */
export const keptFields = (doc: Doc) => Object.keys(doc).filter(k => !(KNOWN as readonly string[]).includes(k));

/** Sets a field, or takes it away when it is empty, so that the default of the server applies. */
function put(doc: Doc, key: string, value: unknown): Doc {
  const next = { ...doc };
  if (value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) delete next[key];
  else next[key] = value;
  return next;
}
const asMap = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? { ...value } : {});

export const labelOf = (doc: Doc) => (typeof asMap(doc.labels).name === 'string' ? String(asMap(doc.labels).name) : '');
export function setLabel(doc: Doc, text: string): Doc {
  const labels = asMap(doc.labels);
  if (text.trim()) labels.name = text;
  else delete labels.name;
  return put(doc, 'labels', Object.keys(labels).length ? labels : undefined);
}
export const setDescription = (doc: Doc, text: string) => put(doc, 'description', text);
export const setPrompt = (doc: Doc, text: string) => put(doc, 'prompt', text);
export const setModel = (doc: Doc, model: string) => put(doc, 'model', model || undefined);
export const setSkills = (doc: Doc, names: string[]) => put(doc, 'skills', names);

/** A member of a team is a name, or `{agent: name, ...}` with its own settings, which are kept. */
export const memberName = (ref: unknown): string => (typeof ref === 'string' ? ref : String((ref as { agent?: unknown })?.agent ?? ''));
/** A tool is a name, or `{name: {...settings}}`; the settings are kept. */
export const toolName = (ref: unknown): string => (typeof ref === 'string' ? ref : (Object.keys((ref as object) ?? {})[0] ?? ''));

/** Names chosen in a list: entries already there keep their settings, new ones are plain names. */
function named(list: unknown, nameOf: (ref: unknown) => string, names: string[]): unknown[] {
  const had = new Map((Array.isArray(list) ? list : []).map(r => [nameOf(r), r]));
  return names.map(n => had.get(n) ?? n);
}
export const chosenTools = (doc: Doc) => (Array.isArray(doc.tools) ? doc.tools : []).map(toolName).filter(Boolean);
export const chosenMembers = (doc: Doc) => (Array.isArray(doc.members) ? doc.members : []).map(memberName).filter(Boolean);
export const chosenSkills = (doc: Doc) => (Array.isArray(doc.skills) ? doc.skills : []).filter((s): s is string => typeof s === 'string');
export const setTools = (doc: Doc, names: string[]) => put(doc, 'tools', named(doc.tools, toolName, names));
export const setMembers = (doc: Doc, names: string[]) => put(doc, 'members', named(doc.members, memberName, names));

/** Only a team lead has members; the kind is changed with them, and they go with a worker. */
export function setKind(doc: Doc, kind: string): Doc {
  const next: Doc = { ...doc, kind };
  if (kind !== 'orchestrator') delete next.members;
  return next;
}

/** The app of an agent (`mcp`): one server, with the scopes it is read with; `tools` empty means all of its tools. */
export interface App {
  server: string;
  scopes: string[];
  tools: string[];
}
export function appOf(doc: Doc): App | null {
  const mcp = asMap(doc.mcp);
  if (typeof mcp.server !== 'string') return null;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  return { server: mcp.server, scopes: list(mcp.scopes), tools: list(mcp.tools) };
}
export function setApp(doc: Doc, app: App | null): Doc {
  if (!app) return put(doc, 'mcp', undefined);
  const mcp: Record<string, unknown> = { ...asMap(doc.mcp), server: app.server };
  delete mcp.scopes;
  delete mcp.tools;
  if (app.scopes.length) mcp.scopes = app.scopes;
  if (app.tools.length) mcp.tools = app.tools;
  return { ...doc, mcp };
}

/** Another app: read with the scopes that are its own, never with those of the app before. */
export const chooseApp = (doc: Doc, server: string, apps: { server: string; scopes: string[] }[]): Doc =>
  setApp(doc, server ? { server, scopes: apps.find(a => a.server === server)?.scopes ?? [], tools: [] } : null);

/** What is said of a tool before it is chosen. Not every tool that changes something asks first. */
export const toolSays = (t: { writes: boolean; approval: boolean; description: string }) =>
  `${t.writes ? (t.approval ? 'Changes things, and asks first. ' : 'Changes things without asking. ') : t.approval ? 'Asks first. ' : ''}${t.description}`;

/** Lines of the canvas: from the agent to each of its members, tools and its app. */
export type Link = { kind: 'member' | 'tool' | 'app'; to: string };
export function linksOf(doc: Doc): Link[] {
  const app = appOf(doc);
  return [
    ...chosenMembers(doc).map(to => ({ kind: 'member', to }) as const),
    ...chosenTools(doc).map(to => ({ kind: 'tool', to }) as const),
    ...(app ? [{ kind: 'app', to: app.server } as const] : []),
  ];
}
/** Adds a line. A worker that gets a member becomes a team lead; an app replaces the one there is, as an agent has one. */
export function connect(doc: Doc, link: Link, scopes: string[] = []): Doc {
  if (link.kind === 'member') {
    const lead = setKind(doc, 'orchestrator');
    return setMembers(lead, [...chosenMembers(lead).filter(m => m !== link.to), link.to]);
  }
  if (link.kind === 'tool') return setTools(doc, [...chosenTools(doc).filter(t => t !== link.to), link.to]);
  const current = appOf(doc);
  const keeps = !!current && current.server === link.to;
  return setApp(doc, { server: link.to, scopes: keeps ? current.scopes : scopes, tools: keeps ? current.tools : [] });
}
export function disconnect(doc: Doc, link: Link): Doc {
  if (link.kind === 'member') return setMembers(doc, chosenMembers(doc).filter(m => m !== link.to));
  if (link.kind === 'tool') return setTools(doc, chosenTools(doc).filter(t => t !== link.to));
  return setApp(doc, null);
}
/** An agent is not a member of itself, and a line goes only from the agent to what it has. */
export const canConnect = (name: string, link: Link) => !(link.kind === 'member' && link.to === name);

/** Words for the fields of an agent, as people read them. */
const WORDS: Record<string, string> = {
  prompt: 'Instructions', description: 'Description', model: 'Model', tools: 'Tools', mcp: 'App', skills: 'Skills',
  members: 'Team', kind: 'Kind', labels: 'Name', limits: 'Limits', effort: 'Effort', memory: 'Memory', knowledge: 'Collections',
};
const shown = (v: unknown): string => {
  if (v === null || v === undefined || v === '') return 'nothing';
  if (typeof v === 'string') return v.length > 160 ? `${v.slice(0, 160)}…` : v;
  if (Array.isArray(v)) return v.length ? v.map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join(', ') : 'nothing';
  return JSON.stringify(v);
};
export function describeChange(change: Change): { field: string; before: string; after: string } {
  const top = change.field.split(/[.[]/)[0];
  return { field: WORDS[top] ?? change.field, before: shown(change.before), after: shown(change.after) };
}

/** Where a problem is shown: at its field, or with the agent as a whole when it names none of the form's fields. */
export function fieldOf(name: string, problem: Problem): string {
  const at = (problem.where ?? '').replace(`agents.${name}`, '').replace(/^\./, '');
  const top = at.split(/[.[]/)[0];
  return top === 'labels' || top === 'name' ? 'label' : top;
}
/** The engine says `agent: ...` before each message; the page already says which agent it is. */
export const tidy = (name: string, problems: Problem[]): Problem[] =>
  problems.map(p => ({ ...p, message: p.message.replace(`${name}: `, '') }));
/** The problems by field; those with no field of their own are under ''. */
export function problemsByField(name: string, problems: Problem[]): Map<string, Problem[]> {
  const by = new Map<string, Problem[]>();
  for (const p of problems) {
    const field = fieldOf(name, p);
    by.set(field, [...(by.get(field) ?? []), p]);
  }
  return by;
}

/** The name of an agent: small letters, digits and underscores, starting with a letter. The editor and the gallery check it alike. */
export const NAME = /^[a-z][a-z0-9_]*$/;
