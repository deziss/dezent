/* The pure part of the runs page: its windows, filters, sums and bars. Nothing here reads the server, so it is tested
   on its own (web/tests/runs.test.ts). */
import type { DayTotal, Outcome } from '@/lib/data/runs';

/** Named so that the address reads plainly: a number would be quoted there by the router. */
export type Span = 'today' | '7d' | '30d' | '90d';
export const SPANS: [Span, string][] = [['today', 'Today'], ['7d', '7 days'], ['30d', '30 days'], ['90d', '90 days']];
const DAYS: Record<Span, number> = { today: 1, '7d': 7, '30d': 30, '90d': 90 };
export const RESULTS: [string, string][] = [['all', 'Any result'], ['ok', 'Done'], ['failed', 'Failed'], ['cancelled', 'Cancelled']];
export const OUTCOME_WORDS: Record<Outcome, string> = { ok: 'Done', failed: 'Failed', cancelled: 'Cancelled' };

export interface Filters {
  span: Span;
  /** '': every agent. */
  agent: string;
  result: 'all' | Outcome;
}
export const DEFAULT: Filters = { span: '7d', agent: '', result: 'all' };

const text = (v: unknown) => (v === undefined || v === null ? '' : String(v));

/** The address says it in words: the router may read `7` as a number, so everything goes through text. Defaults are left out, so a plain `/runs` is the default view. */
export function filtersOf(search: Record<string, unknown>): Filters {
  const span = text(search.span);
  const result = text(search.result);
  return {
    span: SPANS.find(([s]) => s === span)?.[0] ?? DEFAULT.span,
    agent: text(search.agent),
    result: (RESULTS.some(([r]) => r === result) ? result : 'all') as Filters['result'],
  };
}
export function searchOf(f: Filters): Record<string, string> {
  return {
    ...(f.span !== DEFAULT.span && { span: f.span }),
    ...(f.agent && { agent: f.agent }),
    ...(f.result !== 'all' && { result: f.result }),
  };
}

const DAY = 86_400_000;
const midnight = (now: Date) => Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
/** The start of the window, at midnight UTC: whole days, today among them, as the server counts them. */
export const sinceOf = (span: Span, now: Date) => new Date(midnight(now) - (DAYS[span] - 1) * DAY);
/** Each UTC day of the window, `YYYY-MM-DD`, the oldest first. */
export const daysOf = (span: Span, now: Date) =>
  Array.from({ length: DAYS[span] }, (_, n) => new Date(sinceOf(span, now).getTime() + n * DAY).toISOString().slice(0, 10));

/** Cached and stored input, and reasoning output, are parts of `in` and `out`: they are not counted again. */
const PART_OF = new Set(['cached', 'stored', 'reasoning']);
const KIND_WORDS: Record<string, string> = { in: 'Input', out: 'Output', cached: 'Cached input', stored: 'Written to cache', reasoning: 'Reasoning' };
export const isPart = (kind: string) => PART_OF.has(kind);
export const kindWords = (kind: string) => KIND_WORDS[kind] ?? kind;
export const tokensOf = (kinds: Record<string, number>) =>
  Object.entries(kinds).reduce((sum, [kind, n]) => (isPart(kind) ? sum : sum + n), 0);

export interface Sum {
  runs: number;
  failed: number;
  cancelled: number;
  tokens: number;
  /** Every kind of token as it was counted. */
  kinds: Record<string, number>;
  /** Of the runs that have a price. Null when none has: then there is no money to show, and 0 would be a lie. */
  cost: number | null;
  /** Runs without a price: their tokens count, their cost does not. */
  unpriced: number;
  seconds: number;
}
/** What some totals came to. A run without a price adds its tokens and nothing to the cost. */
export function sumTotals(rows: DayTotal[]): Sum {
  const kinds: Record<string, number> = {};
  const sum = { runs: 0, failed: 0, cancelled: 0, unpriced: 0, seconds: 0 };
  let cost: number | null = null;
  for (const r of rows) {
    sum.runs += r.runs;
    sum.failed += r.failed;
    sum.cancelled += r.cancelled;
    sum.unpriced += r.unpriced;
    sum.seconds += r.seconds;
    for (const [kind, n] of Object.entries(r.tokens)) kinds[kind] = (kinds[kind] ?? 0) + n;
    if (r.cost !== null) cost = (cost ?? 0) + r.cost;
  }
  return { ...sum, tokens: tokensOf(kinds), kinds, cost };
}

export interface AgentSum extends Sum {
  agent: string;
}
/** Each agent's totals, the busiest first. */
export function byAgent(rows: DayTotal[]): AgentSum[] {
  const names = [...new Set(rows.map(r => r.agent))];
  return names
    .map(agent => ({ agent, ...sumTotals(rows.filter(r => r.agent === agent)) }))
    .sort((a, b) => b.runs - a.runs || a.agent.localeCompare(b.agent));
}

/** Agents beside each other in one day's bar; more than this fold into "Other", since the palette holds this many. */
export const MOST_SERIES = 5;
export const OTHER = 'Other';
export interface Bar {
  day: string;
  total: number;
  /** Runs of this day that have no price. */
  unpriced: number;
  parts: { agent: string; value: number }[];
}
/** One bar per UTC day, split by agent. The agents with the most of what is shown keep their own series; the rest are
 *  "Other". The series stand in alphabetical order, so a colour stays with its agent while the window stays the same. */
export function bars(rows: DayTotal[], days: string[], metric: 'tokens' | 'cost') {
  const of = (a: AgentSum) => (metric === 'tokens' ? a.tokens : (a.cost ?? 0));
  const volume = byAgent(rows).sort((a, b) => of(b) - of(a)); // where they are level, the one with more runs
  const kept = new Set(volume.slice(0, MOST_SERIES).map(a => a.agent));
  const named = (agent: string) => (kept.has(agent) ? agent : OTHER);
  const series = [...new Set(volume.map(a => named(a.agent)))].sort((a, b) => (a === OTHER ? 1 : b === OTHER ? -1 : a.localeCompare(b)));
  const value = (r: DayTotal) => (metric === 'tokens' ? tokensOf(r.tokens) : (r.cost ?? 0));
  const out: Bar[] = days.map(day => {
    const of = rows.filter(r => r.day === day);
    const parts = series.map(agent => ({ agent, value: of.filter(r => named(r.agent) === agent).reduce((s, r) => s + value(r), 0) }));
    return { day, total: parts.reduce((s, p) => s + p.value, 0), unpriced: of.reduce((s, r) => s + r.unpriced, 0), parts };
  });
  return { bars: out, series };
}

/** How long each step took, as a share of the longest. The steps have no start times, so these are not placed in time. */
export const shares = (ms: number[]) => {
  const most = Math.max(0, ...ms);
  return ms.map(m => (most ? m / most : 0));
};
