import { expect, test } from 'vitest';
import type { Listed, Parts } from '../src/lib/data/specs';
import { leadDoc, planOf, readerDoc, STARTERS, suiteDoc } from '../src/studio/agents/ready';
import { PRESETS } from '../src/studio/apps/model';

const tool = { name: 'list_backups', description: '', writes: false, approval: false, feature: null };
const parts = (...servers: [string, boolean][]) => ({
  mcp: servers.map(([server, accepted]) => ({ server, source: 'running', scopes: [], tools: accepted ? [tool] : [], problem: null })),
}) as unknown as Parts;
const listed = (...names: string[]) => ({ agents: names.map(name => ({ name })), lasting: true }) as unknown as Listed;
const backups = STARTERS.find(s => s.name === 'backup_checker')!;
const servers = STARTERS.find(s => s.name === 'server_watcher')!;

test('a starter takes only apps that are connected and have accepted tools, and names the others', () => {
  const plan = planOf(backups, parts(['dbtool', true], ['bucketool', false], ['dbtools', true]), listed());
  expect(plan.found.map(f => f.server)).toEqual(['dbtool']);
  expect(plan.missing).toEqual(['bucketool', 'milbakman']);
  expect(plan.made).toBe(false);
});

test('each of several apps of one kind gets its own reader, and its test says which one is meant', () => {
  const { found } = planOf(servers, parts(['proc-sentry-node1', true], ['proc-sentry-node2', true]), listed());
  expect(found.map(f => f.reader)).toEqual(['proc_sentry_node1_reader', 'proc_sentry_node2_reader']);
  expect(readerDoc(found[0]).mcp).toEqual({ server: 'proc-sentry-node1' });
  expect(leadDoc(servers, found).members).toEqual(found.map(f => f.reader));
  expect(suiteDoc(servers, found).cases[1].ask[0]).toContain('I mean proc-sentry-node2.');
});

test('a team that is there gets only the apps it does not have, however its members are written', () => {
  const plan = planOf(backups, parts(['dbtool', true], ['bucketool', true], ['milbakman', true]), listed('backup_checker'),
    ['dbtool_reader', { agent: 'bucketool_reader', max_parallel: 2 }]);
  expect(plan.made).toBe(true);
  expect(plan.adds.map(f => f.server)).toEqual(['milbakman']);
});

test('every starter is about apps that can be connected by a preset, and its suite is one the server takes', () => {
  for (const s of STARTERS) {
    for (const { app } of s.sources) expect(PRESETS.some(p => p.id === app)).toBe(true);
    const { found } = planOf(s, parts(...s.sources.map(x => [x.app, true] as [string, boolean])), listed());
    const { cases } = suiteDoc(s, found);
    expect(new Set(cases.map(c => c.id)).size).toBe(s.sources.length + 1);
    for (const c of cases) expect(c.id).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/);
  }
});

test('a test looks for a tool only where agents may use it, and an app listed twice is read once', () => {
  const twice = { mcp: [['stock'], ['orders']].map(scopes => ({ server: 'bucketool', source: 'files', scopes, tools: [{ ...tool, name: 'get_status' }], problem: null })) } as unknown as Parts;
  const { found } = planOf(backups, twice, listed());
  expect(found).toHaveLength(1);
  expect(readerDoc(found[0]).mcp).toEqual({ server: 'bucketool', scopes: ['stock'] });
  expect(suiteDoc(backups, found).cases[0].expect).toEqual({ path: { members: ['bucketool_reader'] } });
  expect(suiteDoc(backups, planOf(backups, parts(['dbtool', true]), listed()).found).cases[0].expect.path?.tools).toEqual(['list_backups']);
});
