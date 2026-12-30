/* A stand-in for the server, to look at the page without one: `node tests/mock.ts` (Node.js 24), then
   `DEZENT_SERVER=http://localhost:7411 npm run dev`. It answers from the recorded runs beside it, keeps everything in
   memory, and lets anybody in. `MOCK_LOGIN=oidc` shows the other login page, `MOCK_ROLE=user` somebody who is no admin. */
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Me, Person, Role } from '../src/lib/data/people.ts';

const PORT = Number(process.env.MOCK_PORT ?? 7411);
const HERE = `http://localhost:${PORT}`;
type Json = Record<string, unknown>;
const recorded = (name: string): Json[] => readFileSync(new URL(name, import.meta.url), 'utf8').trim().split('\n').map(line => JSON.parse(line));
const runs: Record<string, Json[]> = { swarm: recorded('./swarm.jsonl'), approval: recorded('./approval.jsonl') };
const answer = ((runs.swarm.find(e => e.name === 'keystone.answer')!.value as Json).data as Json).text as string;
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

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

const ON = ['standing', 'binders', 'requests', 'skills', 'folder', 'todos', 'notes', 'memory', 'artifacts', 'files', 'steering', 'notices', 'preferences', 'rules', 'spending', 'shares'];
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
  if (path === '/threads' && search) return say(to, { chats: threads.filter(t => t.title.toLowerCase().includes(search)).map(row), next: null });
  if (method === 'GET' && lists[path]) return say(to, lists[path]());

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
    if (more === 'attachments' || more === 'artifacts' || more === 'opened') return say(to, []);
  }
  return refuse(to, 404, 'not_found', `The mock server has nothing at ${path}.`);
}
