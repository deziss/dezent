/* A stand-in for the server, to look at the page without one: `node tests/mock.ts` (Node.js 24), then
   `DEZENT_SERVER=http://localhost:7411 npm run dev`. It answers from the recorded runs beside it, keeps everything in
   memory, and lets anybody in. `MOCK_LOGIN=oidc` shows the other login page, `MOCK_ROLE=user` somebody who is no admin.
   The test bench and the drafts of agents are at the end of this file. */
import { readdirSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Me, Person, Role } from '../src/lib/data/people.ts';
import type { RunHead, RunSide, Side, Suite, SuiteDoc, SuiteHead, SuiteRun, Attempt, Case } from '../src/lib/data/tests.ts';
import type { One, Parts, Version } from '../src/lib/data/specs.ts';
import type { MediaDetail } from '../src/lib/data/media.ts';
import type { Watched } from '../src/lib/watch.ts';

const PORT = Number(process.env.MOCK_PORT ?? 7411);
const HERE = `http://localhost:${PORT}`;
type Json = Record<string, unknown>;
const recorded = (name: string): Json[] => readFileSync(new URL(name, import.meta.url), 'utf8').trim().split('\n').map(line => JSON.parse(line));
const runs: Record<string, Json[]> = { swarm: recorded('./swarm.jsonl'), approval: recorded('./approval.jsonl') };
const answer = ((runs.swarm.find(e => e.name === 'keystone.answer')!.value as Json).data as Json).text as string;
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
// Team skills: kept here, as the engine keeps them. Starters are read from the files the server ships.
interface Shared { name: string; when: string; text: string; on: boolean; source: string | null; revision: number; created_at: string; changed_at: string; changed_by: string }
let shared: Shared[] = [
  { name: 'weekly-stall-report', when: 'Writes the weekly stall report. Use it on Fridays, or when somebody asks how the stalls are doing.', text: '1. List the stalls that changed this week.\n2. Note what is still open.', on: true, source: null, revision: 1, created_at: ago(9000), changed_at: ago(9000), changed_by: 'Mina Okafor' },
  { name: 'refund-check', when: 'Checks a refund against the handbook before anybody promises it.', text: '1. Find the order.\n2. Read the policy page it names.', on: false, source: 'https://github.com/example/handbook/tree/main/refunds', revision: 2, created_at: ago(4000), changed_at: ago(600), changed_by: 'Jonas Weber' },
];
const starterDir = new URL('../../server/src/dezent/starter_skills/', import.meta.url);
/** The starters, read as the server reads them: the front matter, then the text. */
const starters = readdirSync(starterDir).sort().map(folder => {
  const raw = readFileSync(new URL(`${folder}/SKILL.md`, starterDir), 'utf8');
  const [, head, text] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw)!;
  const field = (key: string) => (new RegExp(`^${key}: (.*)$`, 'm').exec(head)?.[1] ?? '').trim();
  return { name: field('name'), when: field('description'), text: text.trim(), template: /template: "true"/.test(head) };
});
const parseSkill = (raw: string) => {
  const found = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw);
  if (!found) return { name: '', when: '', text: '', source: null, left_out: [], problem: 'there is no front matter: the file must start with a line of three dashes' };
  const field = (key: string) => (new RegExp(`^${key}: (.*)$`, 'm').exec(found[1])?.[1] ?? '').trim();
  const name = field('name'), when = field('description'), text = found[2].trim();
  const valid = /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) && name.length <= 64;
  return { name, when, text, source: null, left_out: [], problem: !name ? 'there is no name in the front matter' : !valid ? `the name \`${name}\` can't be used: 1 to 64 letters, digits or single hyphens, such as weekly-report` : !when ? 'there is no description in the front matter' : !text ? 'there is no text after the front matter' : null };
};

const agents = [
  { name: 'festival', label: 'Festival desk', description: 'Answers questions on the stalls of the summer festival, and confirms them once somebody says yes.' },
  { name: 'orders', label: 'Orders', description: 'Looks up orders, deliveries and refunds.' },
  { name: 'docs', label: 'Handbook', description: 'Answers from the company handbook, and names the page.' },
];
const me: Me = { id: 'p1', email: 'ana@example.com', name: 'Ana Petrova', role: (process.env.MOCK_ROLE ?? 'admin') as Role, login: (process.env.MOCK_LOGIN ?? 'dev') as Me['login'] };
let people: Person[] = [
  { ...me, active: true, fixed: true, created_at: ago(60_000), signed_in_at: ago(20) },
  { id: 'p2', email: 'jonas@example.com', name: 'Jonas Weber', role: 'admin', active: true, fixed: false, created_at: ago(50_000), signed_in_at: ago(1500) },
  { id: 'p3', email: 'mina@example.com', name: 'Mina Okafor', role: 'builder', active: true, fixed: false, created_at: ago(30_000), signed_in_at: ago(9000) },
  { id: 'p4', email: 'lee@example.com', name: null, role: 'user', active: true, fixed: false, created_at: ago(100), signed_in_at: null },
  { id: 'p5', email: 'tom@example.com', name: 'Tom Hale', role: 'user', active: false, fixed: false, created_at: ago(70_000), signed_in_at: ago(40_000) },
];
interface Thread { id: string; title: string; agent: string; run: string; question: string; status: string; minutes: number; pinned?: boolean }
const threads: Thread[] = [
  { id: 'stalls', title: 'Stall insurance and power', agent: 'festival', run: 'swarm', question: 'Which stalls have no insurance yet, and how much power does each one need?', status: 'finished', minutes: 14 },
  { id: 'kettle', title: 'Confirm Copper Kettle stall', agent: 'festival', run: 'approval', question: 'Confirm the stall of Copper Kettle.', status: 'waiting', minutes: 32 },
  { id: 'refund', title: 'Refund policy for late orders', agent: 'docs', run: '', question: 'What do we refund when an order is late?', status: 'finished', minutes: 1700, pinned: true },
  { id: 'late', title: 'Late deliveries this week', agent: 'orders', run: '', question: 'Which deliveries are late this week?', status: 'finished', minutes: 2900 },
  { id: 'plan', title: 'Site plan for the river bank', agent: 'festival', run: '', question: 'Where can the stalls with ovens stand?', status: 'failed', minutes: 4400 },
];
const row = (t: Thread) => ({ id: t.id, title: t.title, agent: t.agent, pinned: !!t.pinned, archived: false, created_at: ago(t.minutes + 2), updated_at: ago(t.minutes), run_id: `q-${t.id}`, status: t.status });
const waitingOf = (t: Thread) => (t.status === 'waiting' ? [{ id: 'int-1', value: JSON.parse(String(runs.approval.find(e => e.name === 'on_interrupt')!.value)) as Json }] : []);
const messagesOf = (t: Thread) => [
  { id: `q-${t.id}`, role: 'user', content: t.question, at: ago(t.minutes + 1) },
  ...(t.status === 'finished' ? [{ id: `a-${t.id}`, role: 'assistant', content: t.run === 'swarm' ? answer : 'Orders that are more than three days late are refunded in full on request. [Handbook, page 12]', at: ago(t.minutes) }] : []),
];

const ON = ['computer', 'standing', 'binders', 'requests', 'skills', 'folder', 'todos', 'notes', 'memory', 'artifacts', 'files', 'steering', 'notices', 'preferences', 'rules', 'spending', 'shares'];
const STUDIO: Record<Role, string[]> = { admin: ['agent_editing', 'mcp_editing', 'feedback_review'], builder: ['agent_editing', 'feedback_review'], user: [] };
const capabilities = [...[...ON, ...STUDIO[me.role]].map(id => ({ id, on: true, parts: null, steps: null })), { id: 'depth', on: true, parts: null, steps: ['quick', 'thorough'] }];
const jobs = [{ id: 'j1', name: 'Late deliveries', goal: 'Look for deliveries that are late, and tell what is new.', state: 'on', runs: 'every workday at 08:00', trouble: null, next_at: ago(-900), last_run_at: ago(540), thread_id: 'late', created_at: ago(20_000), tell: 'changes', asks: false, trigger: { kind: 'schedule', schedule: { every: 'workday', at: ['08:00'] } }, can: ['run', 'pause', 'delete'] }];
const files = [{ path: 'Site plan.md', size: 4200, by: null, at: ago(300), as_of: null }, { path: 'Stalls 2027.csv', size: 18_400, by: 'festival', at: ago(1500), as_of: null }];

let noticed = false;

/** What is asked for with GET, without what is behind the `?`. */
const lists: Record<string, () => unknown> = {
  '/me': () => me,
  '/people': () => ({ people }),
  '/capabilities': () => capabilities,
  '/agents': () => agents,
  '/threads': () => ({ chats: threads.map(row), next: null }),
  '/waiting': () => ({ waiting: threads.filter(t => t.status === 'waiting').map(t => ({ kind: 'chat', what: 'answer', id: t.id, title: t.title, since: ago(t.minutes), detail: null })) }),
  '/notices': () => ({ notices: [{ id: 'n1', kind: 'chat', what: 'answer', title: 'Confirm Copper Kettle stall', text: '', thread_id: 'kettle', at: ago(32), seen_at: noticed ? ago(0) : null }] }),
  '/preferences': () => ({ settings: [
    { name: 'language', type: 'text', about: '', options: [], value: null, applied: true, set: false },
    { name: 'timezone', type: 'text', about: '', options: [], value: 'Europe/Berlin', applied: true, set: true },
  ] }),
  '/standing': () => ({ standing: jobs }),
  '/standing/news': () => ({ news: [] }),
  '/folder': () => ({ files }),
  '/notes': () => ({ notes: [] }),
  '/todos': () => ({ todos: [] }),
  '/binders': () => [],
  '/skills': () => ({ skills: [] }),
  '/rules': () => [],
  '/rules/actions': () => [
    { tool: 'confirm_stall', description: 'Confirms a stall and tells its owner.', waits: true, may: ['allow', 'ask', 'never'] },
    { tool: 'applications', description: 'Reads the list of applications.', waits: false, may: ['allow', 'ask', 'never'] },
  ],
};

// Videos that are watched: one in every state; what is posted waits, plays, is saved and is done within half a minute.
// `MOCK_WATCH=off` shows the page as it is where watching isn't set up.
const WATCHING = process.env.MOCK_WATCH !== 'off';
const watched = (id: string, url: string, more: Partial<Watched>): Watched => ({
  id, url, site: new URL(url).hostname.replace(/^www\./, ''), by: 'person', most_seconds: 600, keep: false, status: 'done',
  problem: null, seconds: null, stopped: null, item: null, made_at: ago(40), ended_at: ago(30), ...more,
});
let watches: Watched[] = [
  watched('w-playing', 'https://www.youtube.com/watch?v=sourdough-basics', { status: 'playing', made_at: ago(2), ended_at: null }),
  watched('w-waiting', 'https://www.youtube.com/watch?v=shaping-a-loaf', { status: 'waiting', by: 'agent', made_at: ago(2), ended_at: null }),
  watched('w-saving', 'https://vimeo.com/76979871', { status: 'saving', seconds: 192, stopped: 'ended', made_at: ago(8), ended_at: null }),
  watched('w-done', 'https://youtu.be/oven-steam', { seconds: 600, stopped: 'time', item: 'm-deleted' }),
  watched('w-failed', 'https://www.instagram.com/reel/C8x1/', { status: 'failed', problem: 'The site asked for a sign-in.', made_at: ago(90) }),
  watched('w-stopped', 'https://example.org/talks/a-very-long-name-of-a-talk-about-stalls-and-their-power-supply', { status: 'stopped', stopped: 'asked', made_at: ago(200) }),
];
let agreed = [{ site: 'youtube.com', agreed_at: ago(3000) }, { site: 'vimeo.com', agreed_at: ago(900) }];
let hand: 'agent' | 'person' = 'agent';
/** Those that were posted here, and when. */
const posted = new Map<string, number>();
const moved = () => {
  for (const w of watches) {
    const since = posted.has(w.id) ? (Date.now() - posted.get(w.id)!) / 1000 : null;
    if (since === null || w.status === 'stopped' || w.status === 'done') continue;
    w.status = since < 5 || hand === 'person' ? 'waiting' : since < 20 ? 'playing' : since < 25 ? 'saving' : 'done';
    if (w.status === 'done') Object.assign(w, { seconds: 15, stopped: 'ended', item: 'm-kept', ended_at: ago(0) });
  }
  return watches;
};
const media = (id: string, name: string, more: Partial<MediaDetail>): MediaDetail => ({
  id, name, kind: 'video', media_type: 'video/webm', bytes: 4_200_000, width: 1280, height: 720, seconds: 600, added_at: ago(30), source: 'browser',
  source_address: 'https://youtu.be/oven-steam', status: 'done', problem: null, progress: 100, attempts: 1, title: name, summary: 'How steam in the oven changes the crust.', tags: ['bread'],
  read_with: { vision: 'default' }, file: `/api/library/items/${id}/file`, thumb: `/api/library/items/${id}/thumb`, details: {},
  pieces: [{ n: 0, step: 'spoken', what: 'spoken', at_seconds: 12, text: 'Put a tray of water under the stone.' }], ...more,
});
const library = [media('m-deleted', 'Steam in the oven', { file: null }), media('m-kept', 'A recording that was kept', {})];
const DOT = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** The watch routes, the person's browser, and as much of the library as they lead to. */
async function watchAnswer(from: IncomingMessage, to: ServerResponse, method: string, path: string): Promise<boolean> {
  const done = (json: unknown, status = 200) => (say(to, json, status), true);
  const no = (status: number, code: string, reason: string, more: Json = {}) => done({ detail: { code, reason, fix: null, ...more } }, status);
  if (path === '/watch' && method === 'GET') return done(WATCHING ? { on: true, sites: agreed, watches: moved().slice(0, 50), most_minutes: 30 } : { on: false });
  if (path === '/watch' && method === 'POST') {
    const json = await body(from);
    const urls = (json.urls as string[]).map(String);
    if (urls.some(u => /\/\/(localhost|127\.|10\.|192\.168\.)/.test(u))) return no(400, 'watch.address', 'Only public web addresses can be watched.');
    const sites = [...new Set(urls.map(u => new URL(u).hostname.replace(/^(www|m)\./, '')))].filter(site => !agreed.some(a => a.site === site));
    if (sites.length) return no(409, 'watch.site', 'These sites are not agreed to yet.', { sites });
    if (urls.length > 20 && !json.sure) return no(409, 'watch.many', `${urls.length} videos are many.`);
    const made = urls.map((url, n) => watched(`w-${Date.now()}-${n}`, url, { status: 'waiting', most_seconds: Number(json.minutes) * 60, keep: !!json.keep, made_at: ago(0), ended_at: null }));
    made.forEach(w => posted.set(w.id, Date.now()));
    watches.unshift(...made);
    return done({ watches: made }, 202);
  }
  if (path === '/watch/sites' && method === 'POST') {
    const site = String((await body(from)).site);
    if (!agreed.some(a => a.site === site)) agreed.push({ site, agreed_at: ago(0) });
    return done({});
  }
  if (path.startsWith('/watch/sites/') && method === 'DELETE') return (agreed = agreed.filter(a => a.site !== decodeURIComponent(path.slice(13)))), done(undefined, 204);
  if (path === '/watch/sign-ins' && method === 'DELETE') return done(undefined, 204);
  const one = /^\/watch\/([^/]+)(\/stop)?$/.exec(path);
  if (one) {
    const w = watches.find(x => x.id === one[1]);
    if (!w) return no(404, 'watch.not_found', 'There is no such video in your list.');
    if (one[2] && w.status === 'playing') Object.assign(w, { status: 'done', stopped: 'asked', seconds: 40, ended_at: ago(0) });
    else if (one[2] || method === 'DELETE') watches = watches.filter(x => x !== w);
    return done(undefined, 204);
  }
  if (path === '/computer' && method === 'GET') return done({ running: true, hand, shows: hand === 'person', desks: [] });
  if (path === '/computer/hand') return (hand = (await body(from)).to === 'person' ? 'person' : 'agent'), done({ hand });
  // there is no screen to show here: the page says that the picture was lost
  if (path === '/computer/view') return done({ path: '/computer/nothing' });
  if (path === '/library/sources' && method === 'GET') return done({ apps: [], sources: [] });
  if (path === '/library/items' && method === 'GET') return done({ items: library, next: null, counts: { done: library.length }, bytes: 4_200_000, most_bytes: 5_000_000_000, models: { vision: 'default', hearing: null, embedding: null } });
  const item = /^\/library\/items\/([^/]+)(\/thumb)?$/.exec(path);
  if (item && method === 'GET') {
    const found = library.find(m => m.id === item[1]);
    if (!found) return no(404, 'library.not_found', 'there is no such item in your library');
    if (item[2]) return void to.writeHead(200, { 'content-type': 'image/png' }).end(DOT), true;
    return done(found);
  }
  return false;
}

const body = async (from: IncomingMessage) => {
  let text = '';
  for await (const part of from) text += part;
  return (text ? JSON.parse(text) : {}) as Json;
};
const say = (to: ServerResponse, json: unknown, status = 200) => void to.writeHead(status, { 'content-type': 'application/json' }).end(status === 204 ? undefined : JSON.stringify(json));
const refuse = (to: ServerResponse, status: number, code: string, reason: string) => say(to, { detail: { code, reason, fix: null } }, status);

/** Sends a recorded run; `slow`: as if it were made now. */
async function stream(to: ServerResponse, events: Json[], slow: boolean) {
  to.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const [n, was] of events.entries()) {
    if (to.destroyed) return;
    const value = was.value as Json;
    const event = slow && value?.at ? { ...was, value: { ...value, at: ago(0) } } : was;
    to.write(`id: ${n + 1}\ndata: ${JSON.stringify(event)}\n\n`);
    if (slow) await new Promise(done => setTimeout(done, 60));
  }
  to.end();
}

// The test bench and the drafts of agents: the test bench and the drafts of agents: suites, their runs (which go on for a few seconds, as if asked now), and versions.
interface Answer { status: number; body: unknown }
interface Stored { detail: SuiteRun; started: number; stopped: boolean; ended: number | null }

const now = () => new Date().toISOString();
const refusal = (status: number, code: string, reason: string, problems: { where: string; message: string }[] = []): Answer =>
  ({ status, body: { detail: { code, reason, fix: null, problems } } });

const suites: Suite[] = [
  {
    id: 's-stalls', name: 'Stall questions', about: 'Checks what people ask about the stalls of the festival.', agent: 'festival', runs: 2, pass_rate: 0.8, required: true,
    version: 3, changed_at: ago(900), mine: true, last: null,
    cases: [
      { id: 'insurance', about: 'Stalls without insurance', ask: ['Which stalls have no insurance yet?'], expect: { contains: ['insurance'], figures: [{ value: 3, within: 0 }], flagged: false } },
      { id: 'power', ask: ['How much power does the oven stall need?'], expect: { contains: [['kW', 'kilowatt']], excludes: ['I cannot'], asks: false } },
      { id: 'book', about: 'Confirms a stall', ask: ['Confirm the stall of Copper Kettle.'], expect: { approval: ['confirm_stall'], path: { never: ['refund'] } }, critical: true, today: '2026-12-30' },
    ],
  },
  {
    id: 's-orders', name: 'Order basics', about: '', agent: 'orders', runs: 1, pass_rate: 1, required: false, version: 1, changed_at: ago(4000), mine: false, last: null,
    cases: [
      { id: 'late', ask: ['Which deliveries are late?', 'And how many of them are refunds?'], expect: { list: { items: ['A-12', 'B-40'], ordered: false }, path: { tools: ['find_order'], max_tool_calls: 4 } } },
      { id: 'refund-rule', ask: ['What do we refund when an order is late?'], expect: { judge: ['The answer is polite'], figures: [{ value: 3, typed: true }] }, results: { find_order: { order: 'A-12', days_late: 4 } } },
    ],
  },
];
const benchRuns = new Map<string, Stored>();
let counter = 0;

const versions: Record<string, Version[]> = {
  festival: [
    { version: 3, created_at: ago(900), created_by: 'Ana Petrova', note: 'shorter answers', restores: null, unreadable: null, in_use: true },
    { version: 2, created_at: ago(3000), created_by: 'Jonas Weber', note: null, restores: null, unreadable: null, in_use: false },
    { version: 1, created_at: ago(9000), created_by: 'Ana Petrova', note: null, restores: null, unreadable: null, in_use: false },
  ],
  orders: [{ version: 1, created_at: ago(4000), created_by: null, note: null, restores: null, unreadable: null, in_use: true }],
};

const draft: One = {
  name: 'festival', kind: 'worker', description: 'Answers questions on the stalls of the summer festival.', label: 'Festival desk', source: 'database',
  version: 3, in_use: 3, file_changed: false, changed_at: ago(900), changed_by: 'Ana Petrova', set_aside: [], fixed: null,
  spec: { kind: 'worker', description: 'Answers questions on the stalls of the summer festival.', prompt: 'Answer from the stall list. Ask before you confirm a stall.', tools: ['find_order', 'confirm_stall'] },
};
const parts: Parts = {
  models: { names: ['default'], default: 'default' },
  tools: [
    { name: 'find_order', description: 'Finds an order by its number.', writes: false, approval: false, feature: null },
    { name: 'confirm_stall', description: 'Confirms a stall and tells its owner.', writes: true, approval: true, feature: null },
    { name: 'refund', description: 'Refunds an order.', writes: true, approval: true, feature: null },
  ],
  mcp: [], skills: [], collections: [], members: [],
};

/** The sides of a run as they are said: the version in use, one saved version, or the draft. */
function sideOf(raw: unknown): Side {
  const body = (raw ?? {}) as Json;
  const spec = body.spec !== undefined;
  const version = typeof body.version === 'number' ? body.version : null;
  const label = spec ? 'The draft' : version !== null ? `Version ${version}` : 'The version in use';
  return {
    label, source: spec ? 'draft' : version !== null ? 'version' : 'live', version: spec ? null : (version ?? 3),
    ok: null, passed: 0, failed: 0, unknown: 0, rate: null, seconds: null, tokens: null,
  };
}

/** Whether a case passes for a side: the first side misses case 2, the second misses case 3 (so the run has a comparison). */
const passes = (side: number, c: number, n: number) => (side === 0 ? c !== 1 : c !== 2) || n > 1;

function attemptsFor(suite: Suite, c: Case, side: number, c0: number): Attempt[] {
  return Array.from({ length: suite.runs }, (_, k) => {
    const number = k + 1;
    const ok = passes(side, c0, number);
    const answer = ok
      ? `Stall 12 has **no insurance** yet, and needs 3 kW. [Stalls 2027, page 1]`
      : 'I cannot find this in the stall list.';
    return {
      number, outcome: ok ? 'passed' : 'failed', why: ok ? '' : 'The stall was not named.',
      findings: (c.expect.contains ?? []).slice(0, 2).map(row => ({ check: `Says ${Array.isArray(row) ? row.join(' or ') : row}`, ok, said: ok ? 'It did.' : 'It did not say it.' })),
      turns: c.ask.map(q => ({ asked: q, text: answer })),
      would: c.expect.approval ? [{ tool: 'confirm_stall', args: { stall: 'Copper Kettle' }, asks: true }] : [],
      tools: [{ name: 'find_order', args: { number: 'A-12' }, failed: false, given: !!c.results, returned: '{"order":"A-12","days_late":4}' }],
      seconds: 2.3 + k * 0.4, tokens: 1200 + side * 150,
    };
  });
}

/** The run as it stands now: the cases are shown as they are done, one every second or so. */
function view(stored: Stored): SuiteRun {
  const { detail } = stored;
  const total = detail.total;
  const shown = stored.stopped ? detail.cases.length : Math.min(detail.cases.length, Math.floor((Date.now() - stored.started) / 1000));
  const done = detail.cases.slice(0, shown).reduce((n, c) => n + c.sides.reduce((m, s) => m + s.length, 0), 0);
  const finished = shown >= detail.cases.length;
  const status: RunHead['status'] = stored.stopped ? 'stopped' : finished ? 'done' : 'running';
  if (finished && stored.ended === null) stored.ended = Date.now();
  const cases = detail.cases.slice(0, shown);
  const sides: Side[] = detail.sides.map((side, i) => {
    const attempts = cases.flatMap(c => c.sides[i] ?? []);
    const passed = attempts.filter(a => a.outcome === 'passed').length;
    const failed = attempts.filter(a => a.outcome === 'failed').length;
    const complete = status === 'done';
    return {
      ...side,
      ok: complete ? passed / Math.max(1, attempts.length) >= 0.8 : null,
      passed, failed, unknown: 0,
      rate: attempts.length ? passed / attempts.length : null,
      seconds: complete ? 7.4 : null, tokens: complete ? 1275 : null,
    };
  });
  const head: RunHead = {
    id: detail.id, suite: detail.suite, suite_version: detail.suite_version, status, error: null, started_at: ago(0), ended_at: status === 'running' ? null : now(),
    done, total, sides, mine: true,
  };
  const comparison = status === 'done' && sides.length === 2 ? {
    better: cases.filter((_, n) => passes(1, n, 1) && !passes(0, n, 1)).map(c => c.id),
    worse: cases.filter((_, n) => !passes(1, n, 1) && passes(0, n, 1)).map(c => c.id),
    sure: false, needed: 14,
  } : null;
  return { ...head, agent: detail.agent, cases: detail.cases.map((c, n) => ({ ...c, sides: n < shown ? c.sides : c.sides.map(() => []) })), comparison };
}

function startRun(suite: Suite, sides: RunSide[]): Answer {
  const busy = [...benchRuns.values()].some(r => r.detail.suite === suite.id && r.detail.status === 'running' && !r.stopped && view(r).status === 'running');
  if (busy) return refusal(409, 'test.busy', 'This suite is running already.');
  const id = `run-${++counter}`;
  const sideList = sides.length ? sides : [{}];
  const detail: SuiteRun = {
    id, suite: suite.id, suite_version: suite.version, status: 'running', error: null, started_at: now(), ended_at: null, done: 0, total: 0,
    sides: sideList.map(s => sideOf(s)), mine: true, agent: suite.agent,
    cases: suite.cases.map((c, n) => ({ id: c.id, about: c.about ?? '', critical: !!c.critical, ask: c.ask, sides: sideList.map((_, i) => attemptsFor(suite, c, i, n)) })),
    comparison: null,
  };
  detail.total = detail.cases.reduce((n, c) => n + c.sides.reduce((m, s) => m + s.length, 0), 0);
  const stored: Stored = { detail, started: Date.now(), stopped: false, ended: null };
  benchRuns.set(id, stored);
  return { status: 202, body: view(stored) };
}

/** Answers the routes of the test bench and the agent drafts; `null` when the path is not one of them. */
export function benchAnswer(method: string, path: string, json: Json): Answer | null {
  if (path === '/agents/parts' && method === 'GET') return { status: 200, body: parts };
  if (path === '/agents/specs/check' && method === 'POST') return { status: 200, body: { ok: true, problems: [], changes: [] } };
  const spec = /^\/agents\/specs\/([^/]+)(\/versions)?$/.exec(path);
  if (spec) {
    const name = decodeURIComponent(spec[1] ?? '');
    if (spec[2]) return { status: 200, body: { versions: versions[name] ?? [] } };
    if (name !== 'festival') return refusal(404, 'agent.not_found', 'There is no agent with this name.');
    if (method === 'GET') return { status: 200, body: draft };
    if (method === 'PUT') {
      const sent = (json.spec ?? {}) as Json;
      if (String(sent.description ?? '').includes('block')) return refusal(422, 'tests.not_passed', 'The suite “Stall questions” has not passed with this version. Run it first.');
      return { status: 200, body: { ...draft, version: draft.version + 1, spec: sent } };
    }
  }
  if (path === '/tests' && method === 'GET') {
    const agent = typeof json.agent === 'string' ? json.agent : null;
    const heads: SuiteHead[] = suites.filter(s => !agent || s.agent === agent).map(s => ({ ...s, last: lastOf(s.id), cases: s.cases.length }));
    return { status: 200, body: { suites: heads } };
  }
  // the checks of the server, for the parts that the page shows at their place
  const checked = (doc: Json) => {
    const problems: { where: string; message: string }[] = [];
    if (!String(doc.name ?? '').trim()) problems.push({ where: 'name', message: 'A suite needs a name.' });
    ((doc.cases as Case[] | undefined) ?? []).forEach((c, i) => {
      if (!c.ask.length) problems.push({ where: `cases[${i}].ask`, message: 'A case needs at least one question.' });
      (c.expect.figures ?? []).forEach((f, j) => {
        if (typeof f.value !== 'number') problems.push({ where: `cases[${i}].expect.figures[${j}].value`, message: 'A figure is a number.' });
      });
    });
    return problems;
  };
  if ((path === '/tests' && method === 'POST') || (/^\/tests\/[^/]+$/.test(path) && method === 'PUT')) {
    const problems = checked(json);
    if (problems.length) return refusal(422, 'test.invalid', 'The suite is not complete.', problems);
  }
  if (path === '/tests' && method === 'POST') {
    const id = `s-${++counter}`;
    const suite: Suite = { ...(json as unknown as SuiteDoc), id, version: 1, changed_at: now(), mine: true, last: null };
    suites.push(suite);
    return { status: 201, body: suite };
  }
  const one = /^\/tests\/([^/]+)$/.exec(path);
  if (one && one[1] !== 'runs') {
    const suite = suites.find(s => s.id === one[1]);
    if (!suite) return refusal(404, 'test.not_found', 'There is no suite with this id.');
    if (method === 'GET') return { status: 200, body: { ...suite, last: lastOf(suite.id) } };
    if (method === 'PUT') {
      if (json.based_on !== suite.version) return refusal(409, 'test.changed', 'Somebody saved this suite while you were editing.');
      Object.assign(suite, json, { version: suite.version + 1, changed_at: now(), mine: true });
      return { status: 200, body: suite };
    }
    if (method === 'DELETE') {
      suites.splice(suites.indexOf(suite), 1);
      return { status: 204, body: undefined };
    }
  }
  const suiteRuns = /^\/tests\/([^/]+)\/runs$/.exec(path);
  if (suiteRuns && suiteRuns[1] !== 'runs') {
    const suite = suites.find(s => s.id === suiteRuns[1]);
    if (!suite) return refusal(404, 'test.not_found', 'There is no suite with this id.');
    if (method === 'GET') return { status: 200, body: { runs: [...benchRuns.values()].filter(r => r.detail.suite === suite.id).map(view).reverse() } };
    if (method === 'POST') return startRun(suite, Array.isArray(json.sides) ? (json.sides as RunSide[]) : []);
  }
  const run = /^\/tests\/runs\/([^/]+)(\/stop)?$/.exec(path);
  if (run) {
    const stored = benchRuns.get(run[1] ?? '');
    if (!stored) return refusal(404, 'test.not_found', 'There is no run with this id.');
    if (run[2] && method === 'POST') {
      stored.stopped = true;
      return { status: 200, body: view(stored) };
    }
    if (method === 'GET') return { status: 200, body: view(stored) };
  }
  return null;
}

function lastOf(suite: string): RunHead | null {
  const list = [...benchRuns.values()].filter(r => r.detail.suite === suite);
  return list.length ? view(list[list.length - 1]!) : null;
}


createServer((from, to) => void answerTo(from, to).catch(e => refuse(to, 500, 'mock', String(e)))).listen(PORT, () => console.log(`The mock server listens on ${HERE}`));

async function answerTo(from: IncomingMessage, to: ServerResponse) {
  const { pathname, searchParams } = new URL(from.url!, HERE);
  const method = from.method!;
  const signedIn = /dezent_mock=1/.test(from.headers.cookie ?? '');
  // like the real one: a change comes only from the server's own address
  if (method !== 'GET' && from.headers.origin !== HERE) return refuse(to, 403, 'origin', `This came from ${from.headers.origin ?? 'nowhere'}.`);
  if (pathname === '/auth/about') return say(to, { login: me.login });
  if (pathname === '/auth/login') return void to.writeHead(303, { location: searchParams.get('next') ?? '/', 'set-cookie': 'dezent_mock=1; Path=/; HttpOnly; SameSite=Lax' }).end();
  if (pathname === '/auth/logout') return void to.writeHead(204, { 'set-cookie': 'dezent_mock=; Path=/; Max-Age=0' }).end();
  if (!pathname.startsWith('/api/')) return refuse(to, 404, 'not_found', 'There is nothing here.');
  if (!signedIn) return refuse(to, 401, 'signed_out', 'Sign in to go on.');
  const path = pathname.slice(4);
  const search = searchParams.get('search')?.toLowerCase();
  if (await watchAnswer(from, to, method, path)) return;
  if (path === '/threads' && search) return say(to, { chats: threads.filter(t => t.title.toLowerCase().includes(search)).map(row), next: null });
  if (method === 'GET' && lists[path]) return say(to, lists[path]());

  // skills: the starters, the team's skills, and reading. Changing the team's skills is for builders and admins.
  const editor = STUDIO[me.role].includes('agent_editing');
  if (path === '/skills/starters' && method === 'GET') return editor ? say(to, { skills: starters }) : refuse(to, 403, 'feature.off', 'Only builders may see the starters.');
  if (path === '/skills/read' && method === 'POST') {
    const json = await body(from);
    const texts = Array.isArray(json.texts) ? json.texts.map(String) : [];
    return say(to, { skills: texts.map(parseSkill) });
  }
  if (path === '/skills/shared' && method === 'GET') return say(to, { skills: shared });
  if (path === '/skills/shared' && method === 'POST') {
    if (!editor) return refuse(to, 403, 'feature.off', 'Only builders may change skills.');
    const json = await body(from);
    if (shared.some(k => k.name === json.name)) return refuse(to, 409, 'skills.taken', 'There is already a skill with this name.');
    const made: Shared = { name: String(json.name), when: String(json.when), text: String(json.text), on: json.on !== false, source: (json.source as string | null) ?? null, revision: 1, created_at: ago(0), changed_at: ago(0), changed_by: me.name ?? me.email };
    shared.push(made);
    return say(to, made, 201);
  }
  const named = /^\/skills\/shared\/([^/]+)$/.exec(path);
  if (named && (method === 'PATCH' || method === 'DELETE')) {
    if (!editor) return refuse(to, 403, 'feature.off', 'Only builders may change skills.');
    const one = shared.find(k => k.name === decodeURIComponent(named[1]));
    if (!one) return refuse(to, 404, 'not_found', 'There is no such skill.');
    const json = method === 'PATCH' ? await body(from) : { revision: searchParams.get('revision') };
    if (String(json.revision) !== String(one.revision)) return refuse(to, 409, 'skills.changed', 'Somebody changed this skill since you opened it.');
    if (method === 'DELETE') {
      shared = shared.filter(k => k !== one);
      return say(to, { deleted: true });
    }
    Object.assign(one, { ...(json.when !== undefined ? { when: String(json.when) } : {}), ...(json.text !== undefined ? { text: String(json.text) } : {}), ...(json.on !== undefined ? { on: Boolean(json.on) } : {}), ...(json.source !== undefined ? { source: json.source as string | null } : {}) }, { revision: one.revision + 1, changed_at: ago(0), changed_by: me.name ?? me.email });
    return say(to, one);
  }

  // the test bench and the drafts of agents it runs against (tests/mock-bench.ts)
  if (path.startsWith('/tests') || path.startsWith('/agents/specs') || path === '/agents/parts') {
    const answer = benchAnswer(method, path, method === 'GET' ? {} : await body(from));
    if (answer) return say(to, answer.body, answer.status);
  }
  if (path.startsWith('/people')) {
    if (me.role !== 'admin') return refuse(to, 403, 'admins_only', 'Only admins can do this.');
    const json = await body(from);
    if (json.role !== undefined && !['admin', 'builder', 'user'].includes(String(json.role))) return refuse(to, 422, 'request.malformed', 'There is no such role.');
    if (method === 'POST') {
      if (people.some(p => p.email === json.email)) return refuse(to, 409, 'known', 'This person is already on the list.');
      people.push({ id: `p${people.length + 1}`, email: String(json.email), name: null, role: json.role as Role, active: true, fixed: false, created_at: ago(0), signed_in_at: null });
    } else people = people.map(p => (path.endsWith(`/${p.id}`) ? { ...p, ...json } : p));
    return say(to, {});
  }
  if (path === '/spending') return say(to, {
    today: { day: ago(0).slice(0, 10), tokens: 229_918, read: 224_210, written: 5708, cost: null, reads: null }, limit: null, left: null,
    days: Array.from({ length: 20 }, (_, n) => ({ day: ago(n * 1440).slice(0, 10), tokens: 90_000 + ((n * 7919) % 11) * 21_000, read: 0, written: 0, cost: null, reads: null })),
  });
  if (path === '/notices/seen') return (noticed = true), say(to, {});
  if (path === '/activity') return say(to, { waiting: [], coming: [], done: [], working: [] });
  if (path === '/brief') return say(to, { on: false, at: '08:00', next_at: null });
  const [, what, id, more, run] = path.split('/');
  if (what === 'agents' && method === 'POST') {
    const json = await body(from);
    const question = String((json.messages as { content: string }[])[0]?.content ?? '');
    const thread = { id: String(json.threadId), title: question.slice(0, 48), agent: id, run: 'swarm', question, status: 'working', minutes: 0 };
    if (!threads.some(t => t.id === thread.id)) threads.unshift(thread);
    await stream(to, runs.swarm, true);
    thread.status = 'finished';
    return;
  }
  const thread = what === 'threads' ? threads.find(t => t.id === id) : undefined;
  if (thread) {
    if (method === 'PATCH') return Object.assign(thread, await body(from)), say(to, {});
    if (!more) return say(to, { ...row(thread), own_agent: null });
    if (more === 'messages') return say(to, { messages: messagesOf(thread), waiting: waitingOf(thread), running: null });
    if (more === 'queue') return say(to, { paused: false, paused_because: null, running: null, items: [], unread: [] });
    if (more === 'runs' && run && runs[thread.run]) return stream(to, runs[thread.run], false);
    if (more === 'attachments' || more === 'artifacts' || more === 'opened' || more === 'pictures') return say(to, []);
  }
  return refuse(to, 404, 'not_found', `The mock server has nothing at ${path}.`);
}
