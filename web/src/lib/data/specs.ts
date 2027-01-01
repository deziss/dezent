/* The agents that builders change: what each is, its versions, what a draft may name, and the calls that check, try,
   save and bring back. The shapes are the engine's (keystone.server.specs, parts, drafts). */
import { useQuery } from '@tanstack/react-query';
import { call } from '../api';

/** An agent as the server writes it in keystone.yaml: plain data, read and sent back whole. */
export type Doc = Record<string, unknown>;

export interface Problem {
  code: string;
  message: string;
  /** Where in the agent it is, as `tools[2]` or `mcp.scopes`; none: the agent as a whole. */
  where: string | null;
  fix?: string | null;
}
export interface Change {
  field: string;
  before: unknown;
  after: unknown;
}
export interface Summary {
  name: string;
  kind: string | null;
  description: string;
  label: string;
  /** `files`: in the project's files and unchanged here; `edited`: in the files, changed here; `database`: made here. */
  source: 'files' | 'edited' | 'database';
  /** The version this agent's edits are on, 0 for the files. */
  version: number;
  /** The version that is in use now; none when the agent is gone. */
  in_use: number | null;
  file_changed: boolean;
  changed_at: string | null;
  changed_by: string | null;
  set_aside: Problem[];
  /** The labels the agent carries, such as `group`; none for an agent made before labels. */
  labels?: Record<string, string>;
}
export interface Listed {
  agents: Summary[];
  /** Whether edits outlive the server's process. */
  lasting: boolean;
}
export interface One extends Summary {
  spec: Doc;
  /** Why the agent can only be changed in code; none when it can be changed here. */
  fixed: string | null;
}
export interface Version {
  version: number;
  created_at: string;
  created_by: string | null;
  note: string | null;
  restores: number | null;
  unreadable: string | null;
  in_use: boolean;
}
export interface Tool {
  name: string;
  description: string;
  writes: boolean;
  approval: boolean;
  feature: string | null;
}
export interface Parts {
  models: { names: string[]; default: string | null };
  tools: Tool[];
  mcp: { server: string; source: 'files' | 'running'; scopes: string[]; tools: Tool[]; problem: string | null }[];
  /** Skills of the project's files and of the team. `on`: whether agents are told of it; `source`: where it comes from. */
  skills: { name: string; description: string; source?: 'files' | 'shared'; on?: boolean }[];
  collections: { name: string; about: string }[];
  members: { name: string; label: string; description: string; kind: string }[];
}
export interface Would {
  tool: string;
  args: Record<string, unknown>;
  /** It would have waited for a yes. */
  asks: boolean;
}
export interface Tried {
  text: string;
  would: Would[];
  more: boolean;
  report: string;
  error: string | null;
}
export interface Checked {
  ok: boolean;
  problems: Problem[];
  /** What the draft would change in the version in use. */
  changes: Change[];
}

const path = (name: string) => `/agents/specs/${encodeURIComponent(name)}`;

export const useSpecList = () =>
  useQuery({ queryKey: ['specs'], queryFn: () => call<Listed>('/agents/specs') });
export const useSpec = (name: string) =>
  useQuery({ queryKey: ['spec', name], queryFn: () => call<One>(path(name)), retry: false });
export const useVersions = (name: string, on = true) =>
  useQuery({
    queryKey: ['versions', name], enabled: on,
    queryFn: async () => (await call<{ versions: Version[] }>(`${path(name)}/versions`)).versions,
  });
export const useAgentParts = () =>
  useQuery({ queryKey: ['agent-parts'], queryFn: () => call<Parts>('/agents/parts'), staleTime: 60_000 });

export const checkDraft = (name: string, spec: Doc, signal?: AbortSignal) =>
  call<Checked>('/agents/specs/check', { json: { name, spec }, signal });
export const tryDraft = (name: string, spec: Doc, question: string) =>
  call<Tried>('/agents/specs/try', { json: { name, spec, question } });
/** `based_on` is the version the editor read; the server refuses (409) when another was saved since. */
export const saveDraft = (name: string, spec: Doc, basedOn: number, note: string | null) =>
  call<Summary>(path(name), { method: 'PUT', json: { spec, based_on: basedOn, note } });
export const rollBack = (name: string, version: number, basedOn: number, note: string | null) =>
  call<Summary>(`${path(name)}/rollback`, { json: { version, based_on: basedOn, note } });
export const removeAgent = (name: string, basedOn: number | null) =>
  call<void>(`${path(name)}${basedOn === null ? '' : `?based_on=${basedOn}`}`, { method: 'DELETE' });
export const compareVersions = (name: string, before: number, after: number) =>
  call<{ changes: Change[] }>(`${path(name)}/compare?before=${before}&after=${after}`);
