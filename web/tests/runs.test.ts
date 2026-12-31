import { expect, test } from 'vitest';
import type { DayTotal } from '../src/lib/data/runs';
import { bars, byAgent, daysOf, filtersOf, OTHER, searchOf, shares, sinceOf, sumTotals, tokensOf } from '../src/studio/runs/logic';

const day = (d: string, agent: string, over: Partial<DayTotal> = {}): DayTotal => ({
  day: d, agent, runs: 1, failed: 0, cancelled: 0, tokens: { in: 10, out: 2 }, cost: 0.5, unpriced: 0, seconds: 1, ...over,
});

test('totals sum what is priced and count an unpriced run as tokens without a cost', () => {
  const rows = [
    day('2026-12-29', 'desk', { runs: 2, tokens: { in: 30, out: 6 }, cost: 0.5, unpriced: 0 }),
    day('2026-12-30', 'desk', { runs: 3, failed: 1, tokens: { in: 40, out: 4 }, cost: null, unpriced: 3, seconds: 9 }),
  ];
  const sum = sumTotals(rows);
  expect(sum).toMatchObject({ runs: 5, failed: 1, unpriced: 3, tokens: 80, cost: 0.5, seconds: 10 });
  expect(sumTotals(rows.slice(1))).toMatchObject({ cost: null, unpriced: 3, tokens: 44 }); // never 0 for unknown
  expect(sumTotals([])).toMatchObject({ runs: 0, cost: null, tokens: 0 });
});

test('cached input, stored input and reasoning are parts of input and output, so they are not counted twice', () => {
  expect(tokensOf({ in: 100, out: 20, cached: 60, stored: 5, reasoning: 8 })).toBe(120);
  expect(tokensOf({ in: 3 })).toBe(3);
});

test('the address says the filters, and the same filters come back from it', () => {
  const asked = { span: '30d' as const, agent: 'desk', result: 'failed' as const };
  expect(searchOf(asked)).toEqual({ span: '30d', agent: 'desk', result: 'failed' });
  expect(filtersOf(searchOf(asked))).toEqual(asked);
  expect(searchOf(filtersOf({}))).toEqual({}); // a plain address is the default view
  // the router may read a number as a number: an agent named so is still its name
  expect(filtersOf({ agent: 42 })).toEqual({ span: '7d', agent: '42', result: 'all' });
  expect(filtersOf({ span: '12', result: 'odd' })).toEqual({ span: '7d', agent: '', result: 'all' });
});

test('windows are whole UTC days, today among them', () => {
  const now = new Date('2026-12-30T15:20:00Z');
  expect(sinceOf('today', now).toISOString()).toBe('2026-12-30T00:00:00.000Z');
  expect(sinceOf('7d', now).toISOString()).toBe('2026-12-24T00:00:00.000Z');
  expect(daysOf('7d', now)).toEqual(['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30']);
  expect(daysOf('90d', now)).toHaveLength(90);
  // the same window late in the day as early: the time of day does not move it
  expect(sinceOf('30d', new Date('2026-12-30T00:01:00Z')).getTime()).toBe(sinceOf('30d', now).getTime());
});

test('agents are listed busiest first, and the chart keeps five agents and folds the rest into Other', () => {
  const days = ['2026-12-29', '2026-12-30'];
  const rows = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((agent, n) =>
    day(days[n % 2], agent, { runs: n + 1, tokens: { in: 100 * (n + 1), out: 0 }, cost: n === 6 ? null : 1, unpriced: n === 6 ? 1 : 0 }));
  expect(byAgent(rows).map(a => a.agent)).toEqual(['g', 'f', 'e', 'd', 'c', 'b', 'a']);
  const chart = bars(rows, days, 'tokens');
  expect(chart.series).toEqual(['c', 'd', 'e', 'f', 'g', OTHER]); // the five busiest, in name order, then Other
  expect(chart.series.at(-1)).toBe(OTHER);
  const last = chart.bars.at(-1)!;
  expect(last.day).toBe('2026-12-30');
  const other = last.parts.find(p => p.agent === OTHER)!;
  expect(other.value).toBe(rows.filter(r => r.day === '2026-12-30' && ['a', 'b'].includes(r.agent)).reduce((s, r) => s + r.tokens.in, 0));
  expect(chart.bars.reduce((s, b) => s + b.total, 0)).toBe(rows.reduce((s, r) => s + r.tokens.in, 0));
});

test('the agent that used the most is never folded into Other, however few its runs or late its name', () => {
  const rows = ['a', 'b', 'c', 'd', 'e', 'z'].map((agent, n) =>
    day('2026-12-30', agent, { runs: agent === 'z' ? 1 : 9, tokens: { in: agent === 'z' ? 900 : 10 + n, out: 0 }, cost: agent === 'a' ? 5 : 1, unpriced: 0 }));
  expect(bars(rows, ['2026-12-30'], 'tokens').series).toEqual(['b', 'c', 'd', 'e', 'z', OTHER]);
  expect(bars(rows, ['2026-12-30'], 'cost').series).toContain('a');
});

test('a cost bar leaves unpriced runs out of the height and says how many they were', () => {
  const rows = [day('2026-12-30', 'desk', { cost: 0.25, unpriced: 0 }), day('2026-12-30', 'planner', { cost: null, unpriced: 4 })];
  const chart = bars(rows, ['2026-12-30'], 'cost');
  expect(chart.bars[0]).toMatchObject({ total: 0.25, unpriced: 4 });
});

test('step bars are the share of the longest step, and no step has a share from nothing', () => {
  const ms = Array.from({ length: 40 }, (_, n) => (n === 17 ? 900 : n * 10));
  const share = shares(ms);
  expect(share).toHaveLength(40);
  expect(Math.max(...share)).toBe(1);
  expect(share[17]).toBe(1);
  expect(shares([0, 0])).toEqual([0, 0]);
  expect(shares([])).toEqual([]);
});
