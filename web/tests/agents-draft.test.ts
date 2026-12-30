import { expect, test } from 'vitest';
import type { Doc, Problem } from '../src/lib/data/specs';
import {
  appOf, blank, canConnect, chooseApp, chosenMembers, chosenTools, connect, describeChange, disconnect, fieldOf, fromRaw, keptFields,
  labelOf, linksOf, problemsByField, same, setApp, setKind, setLabel, setMembers, setModel, setPrompt, setTools, tidy, toRaw, toolSays,
} from '../src/studio/agents/draft';

/** A saved agent with the settings a form does not show: they must come through every edit. */
const saved: Doc = {
  kind: 'orchestrator',
  description: 'Looks after the loans',
  prompt: 'You lend books.',
  labels: { name: 'Clerk', colour: 'blue' },
  tools: ['query', { calculate: { precision: 2 } }],
  members: ['reader', { agent: 'writer', call_prefix: 'w_', max_parallel: 2 }],
  mcp: { server: 'rackmap', scopes: ['mcp:read'], tools: ['list_hosts'] },
  skills: ['loans'],
  limits: { tool_calls: 30 },
  report: { checks: { figures: 'log' } },
};

test('the raw view and the document are the same, and bad raw text is said, not taken', () => {
  const back = fromRaw(toRaw(saved));
  expect('doc' in back && same(back.doc, saved)).toBe(true);
  expect(fromRaw('{ "kind": ')).toHaveProperty('error');
  expect(fromRaw('[1, 2]')).toHaveProperty('error');
  expect(fromRaw('"text"')).toHaveProperty('error');
});

test('editing one field keeps every field the form does not show', () => {
  const edited = setPrompt(setModel(setLabel(saved, 'Lender'), 'big'), 'You lend books, briefly.');
  expect(edited.limits).toEqual({ tool_calls: 30 });
  expect(edited.report).toEqual({ checks: { figures: 'log' } });
  expect(edited.members).toEqual(saved.members);
  expect(edited.tools).toEqual(saved.tools);
  expect(edited.labels).toEqual({ name: 'Lender', colour: 'blue' });
  expect(edited.model).toBe('big');
  expect(keptFields(edited)).toEqual(['limits', 'report']);
});

test('an empty field goes away, so the server default applies', () => {
  const plain = setModel(setPrompt(saved, ''), '');
  expect(plain).not.toHaveProperty('prompt');
  expect(plain).not.toHaveProperty('model');
  expect(setLabel(saved, '  ')).not.toHaveProperty('labels.name');
  expect(setLabel(setLabel({ kind: 'worker' }, 'Ann'), '')).toEqual({ kind: 'worker' });
  expect(blank()).toEqual({ kind: 'worker', description: '' });
  expect(labelOf(saved)).toBe('Clerk');
});

test('tools and members keep their settings when the choice is changed around them', () => {
  expect(chosenTools(saved)).toEqual(['query', 'calculate']);
  const kept = setTools(saved, ['calculate', 'fetch_page']);
  expect(kept.tools).toEqual([{ calculate: { precision: 2 } }, 'fetch_page']);
  expect(chosenMembers(saved)).toEqual(['reader', 'writer']);
  expect(setMembers(saved, ['writer']).members).toEqual([{ agent: 'writer', call_prefix: 'w_', max_parallel: 2 }]);
});

test('a worker that gets a member becomes a team lead, and a worker loses its members', () => {
  const worker: Doc = { kind: 'worker', description: '' };
  const lead = connect(worker, { kind: 'member', to: 'reader' });
  expect(lead).toMatchObject({ kind: 'orchestrator', members: ['reader'] });
  expect(setKind(lead, 'worker')).not.toHaveProperty('members');
});

test('canvas lines edit the same document as the form, and go back the same way', () => {
  const lines = linksOf(saved);
  expect(lines).toEqual([
    { kind: 'member', to: 'reader' }, { kind: 'member', to: 'writer' },
    { kind: 'tool', to: 'query' }, { kind: 'tool', to: 'calculate' },
    { kind: 'app', to: 'rackmap' },
  ]);
  const cut = lines.reduce((doc, link) => disconnect(doc, link), saved);
  expect(cut.members).toBeUndefined();
  expect(cut.tools).toBeUndefined();
  expect(cut.mcp).toBeUndefined();
  expect(cut.limits).toEqual({ tool_calls: 30 });

  const drawn = connect(connect(blank(), { kind: 'tool', to: 'query' }), { kind: 'app', to: 'rackmap' }, ['mcp:read']);
  expect(drawn).toEqual({ kind: 'worker', description: '', tools: ['query'], mcp: { server: 'rackmap', scopes: ['mcp:read'] } });
});

test('an app line keeps the scopes of the same server, and an app replaces another', () => {
  const again = connect(saved, { kind: 'app', to: 'rackmap' }, ['other']);
  expect(appOf(again)).toEqual({ server: 'rackmap', scopes: ['mcp:read'], tools: ['list_hosts'] });
  const other = connect(saved, { kind: 'app', to: 'movexa' }, ['mcp:read']);
  expect(appOf(other)).toEqual({ server: 'movexa', scopes: ['mcp:read'], tools: [] });
  expect(setApp(saved, { server: 'rackmap', scopes: [], tools: [] }).mcp).toEqual({ server: 'rackmap' });
});

test('an agent is not a member of itself', () => {
  expect(canConnect('clerk', { kind: 'member', to: 'clerk' })).toBe(false);
  expect(canConnect('clerk', { kind: 'member', to: 'reader' })).toBe(true);
  expect(canConnect('clerk', { kind: 'tool', to: 'clerk' })).toBe(true);
});

test('what changed reads in words a person knows', () => {
  expect(describeChange({ field: 'prompt', before: 'a', after: 'b' })).toEqual({ field: 'Instructions', before: 'a', after: 'b' });
  expect(describeChange({ field: 'tools[1]', before: null, after: 'fetch_page' })).toEqual({ field: 'Tools', before: 'nothing', after: 'fetch_page' });
  expect(describeChange({ field: 'mcp.tools', before: ['a', 'b'], after: [] })).toEqual({ field: 'App', before: 'a, b', after: 'nothing' });
  expect(describeChange({ field: 'limits', before: { tool_calls: 3 }, after: { tool_calls: 4 } }).after).toBe('{"tool_calls":4}');
  expect(describeChange({ field: 'prompt', before: 'x'.repeat(300), after: '' }).before.endsWith('…')).toBe(true);
});

test('a problem is shown at its field, and one that names none is for the agent as a whole', () => {
  const at = (where: string | null): Problem => ({ code: 'x', message: 'bad', where });
  const found = problemsByField('clerk', [
    at('agents.clerk.tools[2]'), at('agents.clerk.mcp.scopes'), at('agents.clerk.labels.name'), at('agents.clerk'), at(null), at('agents.clerk.limits.tool_calls'),
  ]);
  expect([...found.keys()].sort()).toEqual(['', 'label', 'limits', 'mcp', 'tools'].sort());
  expect(found.get('tools')).toHaveLength(1);
  expect(fieldOf('clerk', at('agents.clerk.model'))).toBe('model');
});

test('the engine says the agent before each message, which the page does not need to', () => {
  const [one] = tidy('clerk', [{ code: 'x', message: "clerk: no tool named 'fetch'", where: 'agents.clerk.tools.0', fix: null }]);
  expect(one.message).toBe("no tool named 'fetch'");
  expect(one.where).toBe('agents.clerk.tools.0');
});

test('another app is read with its own scopes, not with those of the app before', () => {
  const apps = [{ server: 'old', scopes: ['old:read'] }, { server: 'new', scopes: ['new:read'] }];
  const doc = chooseApp({}, 'old', apps);
  expect(appOf(chooseApp(doc, 'new', apps))).toEqual({ server: 'new', scopes: ['new:read'], tools: [] });
  expect(chooseApp(doc, '', apps)).toEqual({});
});

test('a tool that changes things without asking says so', () => {
  expect(toolSays({ writes: true, approval: false, description: 'Books.' })).toBe('Changes things without asking. Books.');
  expect(toolSays({ writes: true, approval: true, description: 'Books.' })).toBe('Changes things, and asks first. Books.');
  expect(toolSays({ writes: false, approval: false, description: 'Reads.' })).toBe('Reads.');
});
