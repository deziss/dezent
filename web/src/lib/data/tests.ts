/* The test bench: suites that test one agent, their cases, and the runs of them. The shapes are the server's (the test bench
   contract); a suite is read and sent back whole, and a run is read again while it goes on. */
import { useQuery } from '@tanstack/react-query';
import { call, Refused } from '../api';
import { client } from './client';
import type { Parts } from './specs';

export type Expect = {
  /** Words the answer must say. Of an inner list, any one is enough. */
  contains?: (string | string[])[];
  /** Words that may not stand in the answer. */
  excludes?: string[];
  figures?: { value: number; within?: number | string; typed?: boolean }[];
  list?: { items: string[]; ordered?: boolean };
  /** It asks the person something first (true), or it does not (false). */
  asks?: boolean;
  /** Tools it must want to use that wait for a yes; [] means none may. */
  approval?: string[];
  /** Answered with something not fully checked (true), or not (false). */
  flagged?: boolean;
  path?: { members?: string[]; tools?: string[]; never?: string[]; max_model_calls?: number; max_tool_calls?: number; max_seconds?: number };
  /** Plain statements a model judges. */
  judge?: string[];
};
export interface Case {
  /** [a-z0-9-], unique in the suite. */
  id: string;
  about?: string;
  /** One to ten questions, asked in one chat in this order. */
  ask: string[];
  expect: Expect;
  /** What a tool gives in this case instead of really being called, by tool name. */
  results?: Record<string, unknown>;
  /** YYYY-MM-DD. */
  today?: string;
  critical?: boolean;
}
export interface SuiteDoc {
  name: string;
  about: string;
  agent: string;
  /** Times each case runs, 1 to 10. */
  runs: number;
  /** 0 to 1. */
  pass_rate: number;
  /** A new version of the agent can only be saved once this suite passed with exactly that version. */
  required: boolean;
  /** 1 to 100 cases. */
  cases: Case[];
}
export interface Side {
  label: string;
  source: 'live' | 'version' | 'draft';
  version: number | null;
  /** Null: it can't be told, or it is still running. */
  ok: boolean | null;
  passed: number;
  failed: number;
  /** Runs that say nothing: the model was away, or the run was skipped. */
  unknown: number;
  /** 0 to 1. */
  rate: number | null;
  seconds: number | null;
  /** The middle of one run. */
  tokens: number | null;
}
export type RunStatus = 'running' | 'done' | 'stopped' | 'failed';
export interface RunHead {
  id: string;
  suite: string;
  suite_version: number;
  status: RunStatus;
  error: string | null;
  started_at: string;
  ended_at: string | null;
  done: number;
  total: number;
  sides: Side[];
  mine: boolean;
}
export interface Suite extends SuiteDoc {
  id: string;
  version: number;
  changed_at: string;
  /** Last changed by the person who asks. */
  mine: boolean;
  last: RunHead | null;
}
export interface SuiteHead extends Omit<Suite, 'cases'> {
  cases: number;
}
/** One run of one case, as it went. */
export interface Attempt {
  number: number;
  outcome: 'passed' | 'failed' | 'invalid' | 'skipped';
  why: string;
  findings: { check: string; ok: boolean; said: string }[];
  turns: { asked: string; text: string }[];
  would: { tool: string; args: Record<string, unknown>; asks: boolean }[];
  tools: { name: string; args: Record<string, unknown>; failed: boolean; given: boolean; returned: string }[];
  seconds: number;
  tokens: number;
}
export interface Comparison {
  better: string[];
  worse: string[];
  /** The difference is clear enough to be sure of it. */
  sure: boolean;
  /** Cases it would take to be sure; null: not known. */
  needed: number | null;
}
export interface SuiteRun extends RunHead {
  agent: string;
  cases: { id: string; about: string; critical: boolean; ask: string[]; sides: Attempt[][] }[];
  comparison: Comparison | null;
}
/** A problem with a suite or a run: `where` is like `cases[2].expect.figures[0].value`. */
export interface SuiteProblem {
  where: string;
  message: string;
}
export type RunSide = Record<string, never> | { version: number } | { spec: Record<string, unknown> };

const suitePath = (id: string) => `/tests/${encodeURIComponent(id)}`;
const runPath = (run: string) => `/tests/runs/${encodeURIComponent(run)}`;

export function useSuites(agent?: string) {
  return useQuery({
    queryKey: ['tests', agent ?? ''],
    queryFn: async () => (await call<{ suites: SuiteHead[] }>(`/tests${agent ? `?agent=${encodeURIComponent(agent)}` : ''}`)).suites,
  });
}
export const useSuite = (id: string, on = true) =>
  useQuery({ queryKey: ['test', id], queryFn: () => call<Suite>(suitePath(id)), retry: false, enabled: on });
/** The runs of a suite, newest first. Read again about every 1.5 s while one of them goes on. */
export function useSuiteRuns(id: string) {
  return useQuery({
    queryKey: ['test-runs', id],
    queryFn: async () => (await call<{ runs: RunHead[] }>(`${suitePath(id)}/runs`)).runs,
    refetchInterval: q => (q.state.data?.some(r => r.status === 'running') ? 1500 : false),
  });
}
/** One run. Its cases fill up while it goes on, so it is read again about every 1.5 s until it has ended. */
export const useSuiteRun = (run: string) =>
  useQuery({
    queryKey: ['test-run', run],
    queryFn: () => call<SuiteRun>(runPath(run)),
    retry: false,
    refetchInterval: q => (q.state.data?.status === 'running' ? 1500 : false),
  });
/** The parts an agent may use in a fixed tool result: the tools the agent can have, and those of the apps. */
export const useToolNames = (parts: Parts | undefined) =>
  parts ? [...parts.tools.map(t => t.name), ...parts.mcp.flatMap(m => m.tools.map(t => t.name))] : [];

/** A refusal with its problems, when the server gave them. */
export function problemsOf(e: unknown): SuiteProblem[] {
  return e instanceof Refused ? e.problems : [];
}

const refreshSuites = (id?: string) =>
  client.invalidateQueries({ predicate: q => q.queryKey[0] === 'tests' || (id !== undefined && q.queryKey[0] === 'test' && q.queryKey[1] === id) || q.queryKey[0] === 'test-runs' });

/** Makes a suite (no `id`) or saves one, `based_on` the version it was read at. */
export async function saveSuite(id: string | null, doc: SuiteDoc, basedOn: number): Promise<Suite> {
  const saved = id === null
    ? await call<Suite>('/tests', { json: doc })
    : await call<Suite>(suitePath(id), { method: 'PUT', json: { ...doc, based_on: basedOn } });
  // what was just saved is the current one at once, so that the page does not go back to the version before it
  client.setQueryData(['test', saved.id], saved);
  await refreshSuites(saved.id);
  return saved;
}
export async function removeSuite(id: string, basedOn: number): Promise<void> {
  await call<void>(`${suitePath(id)}?based_on=${basedOn}`, { method: 'DELETE' });
  await refreshSuites(id);
}
export async function startRun(id: string, sides: RunSide[]): Promise<RunHead> {
  const run = await call<RunHead>(`${suitePath(id)}/runs`, { json: { sides } });
  await refreshSuites(id);
  return run;
}
export async function stopRun(run: string): Promise<RunHead> {
  const head = await call<RunHead>(`${runPath(run)}/stop`, { method: 'POST' });
  void client.invalidateQueries({ queryKey: ['test-run', run] });
  return head;
}
