import { expect, test } from 'vitest';
import type { Listed, Parts } from '../src/lib/data/specs';
import { KNOWN, fromRaw, keptFields, toRaw } from '../src/studio/agents/draft';
import {
  ALL, fitOf, getsOf, GROUPS, groupOf, KNOWN_TOOLS, matches, presetDoc, presetSuite, SKILL_NAMES, USUAL_APPS,
} from '../src/studio/agents/presets';
import { STARTERS } from '../src/studio/agents/ready';

const NAME = /^[a-z][a-z0-9_]*$/;
const CASE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const words = (text: string) => text.trim().split(/\s+/).length;
/** The prompts as the app holds them, and what the gallery shows of them. */
const tool = (name: string) => ({ name, description: '', writes: false, approval: false, feature: null });
const parts = (o: { tools?: string[]; mcp?: [string, boolean][]; skills?: [string, 'files' | 'shared'][] } = {}) => ({
  models: { names: [], default: null },
  tools: (o.tools ?? []).map(tool),
  mcp: (o.mcp ?? []).map(([server, accepted]) => ({ server, source: 'running', scopes: [], tools: accepted ? [tool('list_items')] : [], problem: null })),
  skills: (o.skills ?? []).map(([name, source]) => ({ name, description: `${name} skill`, source, on: true })),
  collections: [], members: [],
}) as unknown as Parts;
const listed = (...names: string[]) => ({ agents: names.map(name => ({ name })), lasting: true }) as unknown as Listed;

test('every preset has a name, a label and a description of one sentence', () => {
  expect(ALL.length).toBe(32);
  const names = ALL.map(p => p.name);
  expect(new Set(names).size).toBe(names.length);
  for (const p of ALL) {
    expect(p.name, p.name).toMatch(NAME);
    expect(p.label.trim().length, p.name).toBeGreaterThan(0);
    expect(p.label.length, p.name).toBeLessThanOrEqual(40);
    expect(p.description, p.name).toMatch(/\.$/);
    expect(p.description.length, p.name).toBeLessThanOrEqual(200);
    expect(p.description.slice(0, -1), p.name).not.toMatch(/\. /);
    expect(GROUPS.some(g => g.id === p.group), p.name).toBe(true);
  }
});

test('the groups have the number of presets the plan gives', () => {
  const count = (g: string) => ALL.filter(p => p.group === g).length;
  expect([count('build'), count('operate'), count('data'), count('business'), count('creative')]).toEqual([10, 6, 3, 6, 7]);
});

test('each prompt is about 120 to 220 words, and says what it asks first and what it must not claim', () => {
  const sized = ALL.filter(p => words(p.prompt) < 110 || words(p.prompt) > 240).map(p => `${p.name}=${words(p.prompt)}`);
  expect(sized).toEqual([]);
  for (const p of ALL) {
    expect(p.prompt, p.name).not.toMatch(/world-class|you are an expert|best in the world/i);
    expect(p.prompt, p.name).toMatch(/ask once|state your assumptions|ask once|if the question is unclear/i);
  }
});

test('tools, apps and skills are ones the engine, the apps and the contract know', () => {
  for (const p of ALL) {
    for (const t of [...p.tools, ...p.optional]) expect(KNOWN_TOOLS, `${p.name}: ${t}`).toContain(t);
    expect(p.tools.filter(t => p.optional.includes(t)), p.name).toEqual([]);
    expect(new Set(p.tools).size, p.name).toBe(p.tools.length);
    for (const a of p.apps) expect(USUAL_APPS, `${p.name}: ${a}`).toContain(a);
    for (const s of p.skills) expect(SKILL_NAMES, `${p.name}: ${s}`).toContain(s);
    expect(p.tools.length, p.name).toBeLessThanOrEqual(4);
  }
});

const OUR_PRODUCT = ['sales', 'product_manager', 'growth_marketer', 'customer_support_writer', 'pricing_launch_planner', 'product_video_maker', 'saas_ads_creator', 'scriptwriter'];

test('the eight presets that sell or advertise a product name our-product, and only they do', () => {
  const named = ALL.filter(p => p.skills.includes('our-product')).map(p => p.name).sort();
  expect(named).toEqual([...OUR_PRODUCT].sort());
  for (const p of ALL.filter(x => OUR_PRODUCT.includes(x.name))) expect(p.prompt, p.name).toMatch(/our-product/);
});

test('each preset has two or three examples and a suite of two or three cases, one of them critical', () => {
  for (const p of ALL) {
    expect(p.examples.length, p.name).toBeGreaterThanOrEqual(2);
    expect(p.examples.length, p.name).toBeLessThanOrEqual(3);
    expect(p.cases.length, p.name).toBeGreaterThanOrEqual(2);
    expect(p.cases.length, p.name).toBeLessThanOrEqual(3);
    expect(p.cases.filter(c => c.critical), p.name).toHaveLength(1);
    const ids = p.cases.map(c => c.id);
    expect(new Set(ids).size, p.name).toBe(ids.length);
    for (const c of p.cases) {
      expect(c.id, `${p.name}: ${c.id}`).toMatch(CASE_ID);
      expect(c.ask.length, c.id).toBeGreaterThanOrEqual(1);
      expect(c.ask.length, c.id).toBeLessThanOrEqual(10);
      // a case must check something, and must not need an app, web search or a skill to be there
      expect(Object.keys(c.expect).length, `${p.name}: ${c.id}`).toBeGreaterThan(0);
      expect(c.expect.path?.tools, `${p.name}: ${c.id} needs a tool`).toBeUndefined();
      expect(c.results, `${p.name}: ${c.id} gives results`).toBeUndefined();
      for (const group of c.expect.contains ?? []) expect(group).toBeTruthy();
    }
    const critical = p.cases.find(c => c.critical)!;
    expect(critical.id, p.name).toMatch(/claim|invent|copy|promot|restart|apply|roll|quoted|drop|benchmark|price|no-|no_|only/);
  }
});

test('a preset builds a document the editor takes: its own fields only, and the same after a round trip', () => {
  for (const p of ALL) {
    const doc = presetDoc(p, { app: 'rackmap', scopes: [], tools: p.tools, skills: p.skills });
    // the run settings are the only fields beyond the form's own; the editor keeps them as they are
    expect(Object.keys(doc).filter(k => !(KNOWN as readonly string[]).includes(k)), p.name).toEqual(['report', 'handoff', 'limits']);
    expect(keptFields(doc), p.name).toEqual(['report', 'handoff', 'limits']);
    expect(doc.kind).toBe('worker');
    expect(doc.labels).toEqual({ name: p.label, group: p.group });
    const back = fromRaw(toRaw(doc));
    expect('doc' in back && JSON.stringify(back.doc) === JSON.stringify(doc), p.name).toBe(true);
  }
  const bare = presetDoc(ALL[0], { app: null, scopes: [], tools: [], skills: [] });
  expect(bare).not.toHaveProperty('mcp');
  expect(bare).not.toHaveProperty('tools');
  expect(bare).not.toHaveProperty('skills');
});

test('a preset suite is one the server takes: runs, pass rate and cases within their limits', () => {
  for (const p of ALL) {
    const s = presetSuite(p);
    expect(s.agent).toBe(p.name);
    expect(s.runs).toBeGreaterThanOrEqual(1);
    expect(s.runs).toBeLessThanOrEqual(10);
    expect(s.pass_rate).toBeGreaterThanOrEqual(0);
    expect(s.pass_rate).toBeLessThanOrEqual(1);
    expect(s.cases.length).toBeLessThanOrEqual(100);
  }
});

test('the gallery finds presets by group and by words', () => {
  expect(matches(ALL.find(p => p.name === 'tester')!, 'build', 'tes')).toBe(true);
  expect(matches(ALL.find(p => p.name === 'tester')!, 'data', '')).toBe(false);
  expect(ALL.filter(p => matches(p, 'all', 'video')).map(p => p.name)).toContain('product_video_maker');
  expect(ALL.filter(p => matches(p, 'creative', '')).length).toBe(7);
  expect(ALL.filter(p => matches(p, 'all', 'no such word here')).length).toBe(0);
});

test('a group is read from the labels of the agent, else from its preset', () => {
  expect(groupOf('anything', { group: 'data' })).toBe('data');
  expect(groupOf('tester', undefined)).toBe('build');
  expect(groupOf('tester', { group: 'nonsense' })).toBe('build');
  expect(groupOf('loan_clerk', undefined)).toBeNull();
});

test('a preset gets the app found first among its preferences, and says which app would help otherwise', () => {
  const p = ALL.find(x => x.name === 'devops_engineer')!;
  const fit = fitOf(p, parts({ mcp: [['conman-prod', true], ['rackmap', true]] }), listed(), []);
  expect(fit.app).toBe('rackmap');
  const none = fitOf(p, parts({ mcp: [['rackmap', false]] }), listed(), []);
  expect(none.app).toBeNull();
  expect(none.wanted).toEqual(['rackmap', 'conman', 'github']);
  expect(getsOf(p, none)).toContain('Would help: rackmap or conman or github. Connect it under Apps.');
});

test('tools the studio does not have are left out and said', () => {
  const p = ALL.find(x => x.name === 'screenplay_writer')!;
  const fit = fitOf(p, parts({ tools: ['save_text'] }), listed(), []);
  expect(fit.tools).toEqual(['save_text']);
  const without = fitOf(ALL.find(x => x.name === 'tester')!, parts({ tools: [] }), listed(), []);
  expect(without.notOn).toEqual(['read_attachment', 'save_text']);
  expect(getsOf(ALL.find(x => x.name === 'tester')!, without)).toContain('Not on in this studio: read_attachment, save_text');
});

test('skills the starters have are added, the ones the team has are kept, and the rest are said to be missing', () => {
  const p = ALL.find(x => x.name === 'qa_lead')!; // release-checklist and test-plan
  const fit = fitOf(p, parts({ skills: [['test-plan', 'shared']] }), listed(), [{ name: 'release-checklist', template: false }, { name: 'test-plan', template: false }]);
  expect(fit.have).toEqual(['test-plan']);
  expect(fit.toAdd).toEqual(['release-checklist']);
  expect(fit.missing).toEqual([]);
  // the starters could not be read: nothing is added, and the missing skills are said
  const down = fitOf(p, parts(), listed(), null);
  expect(down.toAdd).toEqual([]);
  expect(down.missing).toEqual(['release-checklist', 'test-plan']);
  expect(getsOf(p, down)).toContain('Skills not found: release-checklist, test-plan');
});

test('an agent of the name that exists already is shown as made', () => {
  const fit = fitOf(ALL.find(x => x.name === 'tester')!, parts(), listed('tester'), []);
  expect(fit.made).toBe(true);
  expect(fitOf(ALL.find(x => x.name === 'tester')!, parts(), listed(), []).made).toBe(false);
});

test('the starter teams of the ready-made list still name apps the presets know', () => {
  for (const s of STARTERS) for (const { app } of s.sources) expect(USUAL_APPS).toContain(app);
});

test('a preset answers in plain text; the analyst keeps the figure check, and makers of code and media have none', () => {
  for (const p of ALL) {
    const doc = presetDoc(p, { app: null, scopes: [], tools: [], skills: [] });
    expect(doc.report, p.name).toEqual(p.figures === 'strict' ? { schema: 'text' } : { schema: 'text', checks: { figures: p.figures ?? 'log', references: 'log' } });
    expect(doc.handoff, p.name).toBe(false);
    expect(doc.limits, p.name).toEqual({ tool_calls: 20 });
  }
  expect(ALL.filter(p => p.figures === 'strict').map(p => p.name)).toEqual(['data_analyst']);
  expect(ALL.filter(p => p.group === 'creative').every(p => p.figures === 'off')).toBe(true);
});

test('no test of a preset passes an answer with a hole in it', () => {
  for (const p of ALL) for (const c of presetSuite(p).cases) expect(c.expect.excludes, `${p.name}/${c.id}`).toContain('[unresolved');
});

test('a skill the team has switched off is said, also for the second agent that names it', () => {
  const p = ALL.find(x => x.name === 'sales')!;
  const has = { ...parts(), skills: [{ name: 'our-product', description: '', source: 'shared', on: false }] } as unknown as Parts;
  const fit = fitOf(p, has, listed(), []);
  expect([fit.have, fit.off, fit.toAdd]).toEqual([['our-product'], ['our-product'], []]);
  expect(getsOf(p, fit)).toContain('Switched off: our-product. Switch it on under Skills.');
});

test('the app keeps the scopes it is read with, as the project files give them', () => {
  const scoped = { ...parts(), mcp: [{ server: 'rackmap', source: 'files', scopes: ['mcp:read'], tools: [tool('list_items')], problem: null }] } as unknown as Parts;
  const p = ALL.find(x => x.name === 'devops_engineer')!;
  const fit = fitOf(p, scoped, listed(), []);
  expect(fit.scopes).toEqual(['mcp:read']);
  expect(presetDoc(p, { app: fit.app, scopes: fit.scopes, tools: [], skills: [] }).mcp).toEqual({ server: 'rackmap', scopes: ['mcp:read'] });
  expect(presetDoc(p, { app: 'rackmap', scopes: [], tools: [], skills: [] }).mcp).toEqual({ server: 'rackmap' });
});

test('a template skill is added switched off, and the gallery says so', () => {
  const p = ALL.find(x => x.name === 'sales')!;
  const fit = fitOf(p, parts(), listed(), [{ name: 'discovery-call', template: false }, { name: 'our-product', template: true }]);
  expect(fit.toAdd).toEqual(['discovery-call', 'our-product']);
  expect(fit.template).toEqual(['our-product']);
  expect(getsOf(p, fit)).toContain('our-product is a template: added switched off. Fill it in under Skills, then switch it on.');
});

test('the gallery shows the examples of a preset as questions people can ask', () => {
  for (const p of ALL) expect(p.examples.every(q => q.trim().endsWith('?') || q.trim().endsWith('.')), p.name).toBe(true);
});

test('the file organizer works without its app: it is said to need one, and its test cases do not need it', () => {
  const p = ALL.find(x => x.name === 'file_organizer')!;
  expect(p.apps).toEqual(['dezent-files']);
  const none = fitOf(p, parts(), listed(), []);
  expect(none.app).toBeNull();
  expect(getsOf(p, none)).toContain('Would help: dezent-files. Connect it under Apps.');
  expect(presetSuite(p).cases.length).toBe(p.cases.length);
  expect(presetDoc(p, { app: null, scopes: [], tools: p.tools, skills: [] }).mcp).toBeUndefined();
});
