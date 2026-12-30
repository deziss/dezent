/* The rules of the Tests pages that are not screens: what a case says it expects, how a suite is cleaned before it is sent,
   where a problem of the server belongs, what a run's sides are, and what a comparison says in words. Pure, so that they are
   tested without a browser (web/tests/tests-bench.test.ts). */
import type { Attempt, Case, Comparison, Expect, RunHead, RunSide, Suite, SuiteDoc, SuiteProblem } from '@/lib/data/tests';

/** The things a case may expect. Two of them are parts of `path`: the tools used and the limits. */
export type Kind = 'contains' | 'excludes' | 'figures' | 'list' | 'asks' | 'approval' | 'flagged' | 'tools' | 'limits' | 'judge';
export const KINDS: { id: Kind; say: string; about: string }[] = [
  { id: 'contains', say: 'Says these words', about: 'Words the answer must say. Commas between words: any one of them is enough.' },
  { id: 'excludes', say: 'May not say', about: 'Words that may not stand in the answer.' },
  { id: 'figures', say: 'Figures', about: 'Numbers the answer must give, each within a margin.' },
  { id: 'list', say: 'Names', about: 'Names the answer must give, in this list.' },
  { id: 'asks', say: 'Asks first', about: 'Whether it asks the person something before it answers.' },
  { id: 'approval', say: 'Tools wanting a yes', about: 'Tools it must want to use, that wait for a yes. Nothing listed: none may wait.' },
  { id: 'flagged', say: 'Flagged', about: 'Whether it answers with something that is not fully checked.' },
  { id: 'tools', say: 'Tools used, never used', about: 'Tools and agents it must use, and tools it must never use.' },
  { id: 'limits', say: 'Limits', about: 'How many model calls, tool calls and seconds it may take.' },
  { id: 'judge', say: 'Judged statements', about: 'Plain statements that a model judges. This costs model calls.' },
];

const PATH_TOOLS = ['members', 'tools', 'never'] as const;
const PATH_LIMITS = ['max_model_calls', 'max_tool_calls', 'max_seconds'] as const;

/** Which expectations a case has set, in the order of KINDS. */
export function kindsSet(e: Expect): Kind[] {
  const has = {
    contains: e.contains !== undefined,
    excludes: e.excludes !== undefined,
    figures: e.figures !== undefined,
    list: e.list !== undefined,
    asks: e.asks !== undefined,
    approval: e.approval !== undefined,
    flagged: e.flagged !== undefined,
    tools: PATH_TOOLS.some(k => e.path?.[k] !== undefined),
    limits: PATH_LIMITS.some(k => e.path?.[k] !== undefined),
    judge: e.judge !== undefined,
  } satisfies Record<Kind, boolean>;
  return KINDS.map(k => k.id).filter(k => has[k]);
}

/** Puts `patch` into `path`, and leaves `path` out when nothing is in it. */
function withPath(e: Expect, patch: NonNullable<Expect['path']>): Expect {
  const path: NonNullable<Expect['path']> = { ...e.path, ...patch };
  for (const key of Object.keys(path) as (keyof NonNullable<Expect['path']>)[]) if (path[key] === undefined) delete path[key];
  const next = { ...e };
  if (Object.keys(path).length) next.path = path;
  else delete next.path;
  return next;
}

/** An expectation that is set with a first value that the person then changes. */
export function addKind(e: Expect, kind: Kind): Expect {
  if (kindsSet(e).includes(kind)) return e;
  switch (kind) {
    case 'contains': return { ...e, contains: [''] };
    case 'excludes': return { ...e, excludes: [''] };
    case 'figures': return { ...e, figures: [{ value: Number.NaN }] };
    case 'list': return { ...e, list: { items: [''], ordered: false } };
    case 'asks': return { ...e, asks: true };
    case 'approval': return { ...e, approval: [] };
    case 'flagged': return { ...e, flagged: true };
    case 'tools': return withPath(e, { members: [] });
    case 'limits': return withPath(e, { max_seconds: 60 });
    case 'judge': return { ...e, judge: [''] };
  }
}

export function removeKind(e: Expect, kind: Kind): Expect {
  const next = { ...e };
  switch (kind) {
    case 'contains': delete next.contains; break;
    case 'excludes': delete next.excludes; break;
    case 'figures': delete next.figures; break;
    case 'list': delete next.list; break;
    case 'asks': delete next.asks; break;
    case 'approval': delete next.approval; break;
    case 'flagged': delete next.flagged; break;
    case 'judge': delete next.judge; break;
    case 'tools':
    case 'limits': {
      const drop: readonly (keyof NonNullable<Expect['path']>)[] = kind === 'tools' ? PATH_TOOLS : PATH_LIMITS;
      const path: NonNullable<Expect['path']> = { ...e.path };
      for (const key of drop) delete path[key];
      delete next.path;
      if (Object.keys(path).length) next.path = path;
      break;
    }
  }
  return next;
}

/** The case as it starts: one question, nothing expected yet. */
export function blankCase(id: string, question = ''): Case {
  return { id, ask: [question], expect: {} };
}
/** `new` in the address is a suite not made yet. */
export const NEW = 'new';
/** The first id of the form `case-n` that the suite does not use. */
export function newCaseId(used: string[]): string {
  let n = used.length + 1;
  while (used.includes(`case-${n}`)) n += 1;
  return `case-${n}`;
}
export const blankSuite = (agent: string, question = ''): SuiteDoc => ({
  name: '', about: '', agent, runs: 3, pass_rate: 1, required: false, cases: [blankCase('case-1', question)],
});
export function docOf(suite: Suite): SuiteDoc {
  return { name: suite.name, about: suite.about, agent: suite.agent, runs: suite.runs, pass_rate: suite.pass_rate, required: suite.required, cases: suite.cases };
}

/** Trims the text of a case and drops what is blank, so that only what is set is sent. A list that empties out is left out;
 *  `approval` without any row is kept, since it means that no tool may wait for a yes. */
export function cleanSuite(doc: SuiteDoc): SuiteDoc {
  const words = (list: string[] | undefined) => (list ?? []).map(s => s.trim()).filter(Boolean);
  const some = <T,>(list: T[] | undefined): T[] | undefined => (list && list.length ? list : undefined);
  const cases = doc.cases.map((c): Case => {
    const e = c.expect;
    const expect: Expect = {};
    if (e.contains !== undefined) {
      // a row with commas is any one of its words; a row of one word is that word
      const rows = e.contains.flatMap(row => {
        const parts = (Array.isArray(row) ? row : row.split(',')).map(s => s.trim()).filter(Boolean);
        if (!parts.length) return [];
        return [parts.length === 1 ? (parts[0] ?? '') : parts];
      });
      if (rows.length) expect.contains = rows;
    }
    const excludes = some(words(e.excludes));
    if (excludes) expect.excludes = excludes;
    if (e.figures !== undefined && e.figures.length) {
      expect.figures = e.figures.map(f => {
        const out: NonNullable<Expect['figures']>[number] = { value: f.value };
        if (f.within !== undefined && f.within !== '') out.within = f.within;
        if (f.typed) out.typed = true;
        return out;
      });
    }
    const items = some(words(e.list?.items));
    if (e.list && items) expect.list = { items, ...(e.list.ordered ? { ordered: true } : {}) };
    if (e.asks !== undefined) expect.asks = e.asks;
    // an empty list here is the answer: no tool may want a yes. Rows left blank are no answer.
    const waits = words(e.approval);
    if (e.approval !== undefined && (waits.length || !e.approval.length)) expect.approval = waits;
    if (e.flagged !== undefined) expect.flagged = e.flagged;
    if (e.path) {
      const path: NonNullable<Expect['path']> = {};
      const members = some(words(e.path.members));
      const tools = some(words(e.path.tools));
      const never = some(words(e.path.never));
      if (members) path.members = members;
      if (tools) path.tools = tools;
      if (never) path.never = never;
      for (const key of PATH_LIMITS) if (e.path[key] !== undefined && !Number.isNaN(e.path[key])) path[key] = e.path[key];
      if (Object.keys(path).length) expect.path = path;
    }
    const judge = some(words(e.judge));
    if (judge) expect.judge = judge;
    const out: Case = { id: c.id.trim(), ask: words(c.ask), expect };
    if (c.about?.trim()) out.about = c.about.trim();
    if (c.results && Object.keys(c.results).length) out.results = c.results;
    if (c.today) out.today = c.today;
    if (c.critical) out.critical = true;
    return out;
  });
  return { ...doc, name: doc.name.trim(), about: doc.about.trim(), cases };
}

/** Where a problem of the server is shown: at a field of the suite, or at a case, at its question, or at one expectation. */
export type Place =
  | { scope: 'suite'; field: string }
  | { scope: 'case'; index: number; part: 'id' | 'ask' | 'about' | 'today' | 'critical' | 'results' | 'other' }
  | { scope: 'case'; index: number; part: 'expect'; kind: Kind | null };

const CASE = /^cases\[(\d+)\](?:\.(.*))?$/;
const EXPECT_KIND: Record<string, Kind> = { contains: 'contains', excludes: 'excludes', figures: 'figures', list: 'list', asks: 'asks', approval: 'approval', flagged: 'flagged', judge: 'judge' };
export function placeOf(where: string): Place {
  const hit = CASE.exec(where);
  if (!hit) return { scope: 'suite', field: where.split(/[.[]/)[0] ?? '' };
  const index = Number(hit[1]);
  const rest = hit[2] ?? '';
  const head = rest.split(/[.[]/)[0] ?? '';
  if (head === 'expect') {
    const after = rest.slice('expect.'.length);
    const key = after.split(/[.[]/)[0] ?? '';
    const kind: Kind | null = key === 'path' ? (/max_/.test(after) ? 'limits' : 'tools') : (EXPECT_KIND[key] ?? null);
    return { scope: 'case', index, part: 'expect', kind };
  }
  const part = (['id', 'ask', 'about', 'today', 'critical', 'results'] as const).find(p => p === head);
  return { scope: 'case', index, part: part ?? 'other' };
}
/** The problems that are at this place (the same suite field, or the same part of a case). */
export function problemsAt(list: SuiteProblem[], want: Place): SuiteProblem[] {
  const same = (got: Place) => JSON.stringify(got) === JSON.stringify(want);
  return list.filter(p => same(placeOf(p.where)));
}

/** A row of a list of words, as it is written: commas stand between words of which any one is enough. While somebody types,
 *  the row stays as it is; `cleanSuite` takes it apart. */
export const rowText = (row: string | string[]) => (Array.isArray(row) ? row.join(', ') : row);

/** The sides of a run from what was chosen: the version in use, one saved version, or two side by side. */
export type Choice = 'live' | `v${number}`;
export function sidesOf(choices: Choice[]): RunSide[] {
  return choices.map((c): RunSide => (c === 'live' ? {} : { version: Number(c.slice(1)) }));
}
export const choiceWords = (c: Choice, versions: { version: number }[]) => (c === 'live' ? 'The version in use' : `Version ${versions.find(v => `v${v.version}` === c)?.version ?? c.slice(1)}`);

/** The result of a run in one word, the colour comes with it and is never the only sign. */
export function lastWords(last: RunHead | null): { word: string; tone: 'good' | 'bad' | 'plain' } {
  if (!last) return { word: 'Not run yet', tone: 'plain' };
  if (last.status === 'running') return { word: 'Running', tone: 'plain' };
  if (last.status === 'stopped') return { word: 'Stopped', tone: 'plain' };
  if (last.status === 'failed') return { word: 'Could not run', tone: 'bad' };
  if (last.sides.some(s => s.ok === false)) return { word: 'Not passed', tone: 'bad' };
  if (last.sides.every(s => s.ok === true)) return { word: 'Passed', tone: 'good' };
  return { word: 'Can’t tell', tone: 'plain' };
}
export const RUN_WORDS: Record<RunHead['status'], string> = { running: 'Running', done: 'Done', stopped: 'Stopped', failed: 'Failed' };

export const percent = (rate: number | null | undefined) => (rate === null || rate === undefined ? 'Not known yet' : `${Math.round(rate * 100)}%`);
/** The share that must pass, in the form: a whole percent. */
export const shareOf = (rate: number) => Math.round(rate * 100);
export const rateOf = (percentText: number) => Math.min(1, Math.max(0, percentText / 100));

/** How many of a case's runs passed, of how many there were. */
export function passedOf(attempts: Attempt[]): { passed: number; of: number } {
  return { passed: attempts.filter(a => a.outcome === 'passed').length, of: attempts.length };
}
export const OUTCOME_WORDS: Record<Attempt['outcome'], string> = { passed: 'Passed', failed: 'Failed', invalid: 'Not valid', skipped: 'Skipped' };
export const CHECK_WORDS = (ok: boolean) => (ok ? 'Held' : 'Did not hold');

/** The verdict of a comparison, in plain words: whether it is sure, or may be chance, and about how many cases it would take. */
export function verdictOf(c: Comparison): { head: string; detail: string } {
  const better = c.better.length;
  const worse = c.worse.length;
  const change = better === 0 && worse === 0 ? 'No case got better or worse.' : `${better} got better and ${worse} got worse.`;
  if (c.sure) return { head: 'Sure', detail: `${change} The difference is clear enough to be sure of it.` };
  const more = c.needed === null ? 'It is not known how many cases like these would be needed to be sure.' : `About ${c.needed} cases like these would be needed to be sure.`;
  return { head: 'May be chance', detail: `${change} This may be chance. ${more}` };
}
