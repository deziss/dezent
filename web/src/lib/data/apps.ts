/* The MCP servers that admins connect, and what their tools say. Shapes are the engine's (`/mcp/servers`, keystone-agents
server/mcp_servers.py). A key is never sent back: a header shows only its name. */
import { useQuery } from '@tanstack/react-query';
import { call } from '../api';

/** What a server says about one tool. Its description and parameters are read by a model like instructions. */
export interface Said {
  description: string;
  parameters: Record<string, unknown>;
  /** The server's own hints (MCP annotations): claims only, not checked by Dezent. */
  hints: Record<string, unknown>;
}
export type ToolState = 'new' | 'accepted' | 'changed' | 'gone';
export interface AppTool extends Said {
  name: string;
  state: ToolState;
  fingerprint: string;
  /** Whether it runs without a person's yes: the admin's `reads`, the only word that counts. */
  reads: boolean;
  /** What was accepted, when it has changed since. */
  accepted: Said | null;
}
export interface Tested {
  ok: boolean;
  problem: string | null;
  tools: AppTool[];
}
export interface App {
  name: string;
  /** `files`: the project's keystone.yaml, changed there and not here. */
  source: 'files' | 'running';
  url: string | null;
  transport: 'streamable_http' | 'sse' | 'program';
  reads: string[];
  timeout: number;
  /** The names of the headers it is sent with; their values are never told. */
  headers: string[];
  /** Goes up with each change: the `based_on` of the next one. */
  version: number;
  /** The names of the tools people accepted; null for the project's own. */
  accepted: string[] | null;
  changed_at: string | null;
  changed_by: string | null;
  /** Why it can't work as it should, in the engine's words. */
  problem: string | null;
  /** The agents whose tools come from it. */
  used_by: string[];
}
export interface Draft {
  url: string;
  transport: 'streamable_http' | 'sse';
  /** Each header with its value; null: the value that is kept. Left out: all of them are kept. */
  headers?: Record<string, string | null>;
  reads: string[];
  timeout: number;
  based_on: number;
}

export const useApps = () =>
  useQuery({ queryKey: ['apps'], queryFn: () => call<{ servers: App[]; lasting: boolean }>('/mcp/servers') });
export const useApp = (name: string) =>
  useQuery({ queryKey: ['app', name], queryFn: () => call<App>(`/mcp/servers/${encodeURIComponent(name)}`), retry: false });

/** Adds one or changes it. A refusal is thrown with its code, so the form can say where it is. */
export const saveApp = (name: string, body: Draft) => call<App>(`/mcp/servers/${encodeURIComponent(name)}`, { method: 'PUT', json: body });
export const removeApp = (name: string, version: number) =>
  call<void>(`/mcp/servers/${encodeURIComponent(name)}?based_on=${version}`, { method: 'DELETE' });
/** Asks the server now what its tools are. Nothing is changed. */
export const testApp = (name: string) => call<Tested>(`/mcp/servers/${encodeURIComponent(name)}/test`, { method: 'POST' });
/** The FULL set of tools agents may have, each with the fingerprint that was looked at. Any other is taken back. */
export const acceptApp = (name: string, tools: Record<string, string>) =>
  call<Tested>(`/mcp/servers/${encodeURIComponent(name)}/accept`, { json: { tools } });
