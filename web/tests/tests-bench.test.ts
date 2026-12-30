import { expect, test } from 'vitest';
import type { Attempt, Comparison, RunHead, SuiteDoc, SuiteProblem } from '../src/lib/data/tests';
import {
  addKind, blankSuite, choiceWords, cleanSuite, kindsSet, lastWords, newCaseId, passedOf, percent, placeOf, problemsAt, rateOf, removeKind, rowText,
  shareOf, sidesOf, verdictOf,
} from '../src/studio/tests/logic';

const doc = (over: Partial<SuiteDoc> = {}): SuiteDoc => ({ ...blankSuite('festival', ' Which stalls are free? '), name: '  Stalls  ', about: ' ', ...over });

test('an expectation is set with a first value, and taken away again without touching the others', () => {
  let e = addKind({}, 'tools');
  expect(kindsSet(e)).toEqual(['tools']);
  expect(e.path).toEqual({ members: [] });
  e = addKind(addKind(e, 'limits'), 'asks');
  expect(kindsSet(e)).toEqual(['asks', 'tools', 'limits']);
  e = removeKind(e, 'limits');
  expect(e.path).toEqual({ members: [] });
  expect(kindsSet(removeKind(e, 'tools'))).toEqual(['asks']);
  expect(addKind(e, 'asks')).toBe(e); // already there: unchanged
});

test('a case is cleaned before it is sent: trimmed, blanks dropped, words with commas are any one of them', () => {
  const out = cleanSuite(doc({
    cases: [{
      id: ' case-1 ', ask: ['  Which stalls are free?  ', '   '], expect: {
        contains: ['refund, repay', '  ', '  insurance  '],
        excludes: ['', ' maybe '],
        list: { items: ['', 'Copper Kettle'], ordered: true },
        approval: [],
        path: { members: ['', ' '], never: ['refund'], max_seconds: 60 },
        judge: [''],
      }, about: '  ', today: '', critical: false,
    }],
  }));
  expect(out.name).toBe('Stalls');
  expect(out.about).toBe('');
  const [c] = out.cases;
  expect(c).toEqual({
    id: 'case-1', ask: ['Which stalls are free?'], expect: {
      contains: [['refund', 'repay'], 'insurance'], excludes: ['maybe'], list: { items: ['Copper Kettle'], ordered: true },
      approval: [], path: { never: ['refund'], max_seconds: 60 },
    },
  });
});

test('rows of tools left blank are no answer, while no row at all says that none may wait', () => {
  const approval = (rows: string[]) => cleanSuite(doc({ cases: [{ id: 'a', ask: ['q'], expect: { approval: rows } }] })).cases[0]!.expect.approval;
  expect([approval([]), approval([' ']), approval([' order '])]).toEqual([[], undefined, ['order']]);
});

test('a figure that is not a number is sent as it is, so that the server says where it is wrong', () => {
  const out = cleanSuite(doc({ cases: [{ id: 'a', ask: ['q'], expect: { figures: [{ value: Number.NaN, within: '', typed: true }] } }] }));
  expect(out.cases[0]!.expect.figures).toEqual([{ value: Number.NaN, typed: true }]);
});

test('a problem of the server is shown where it belongs', () => {
  expect(placeOf('name')).toEqual({ scope: 'suite', field: 'name' });
  expect(placeOf('cases')).toEqual({ scope: 'suite', field: 'cases' });
  expect(placeOf('cases[2]')).toEqual({ scope: 'case', index: 2, part: 'other' });
  expect(placeOf('cases[2].id')).toEqual({ scope: 'case', index: 2, part: 'id' });
  expect(placeOf('cases[1].ask[1]')).toEqual({ scope: 'case', index: 1, part: 'ask' });
  expect(placeOf('cases[0].results.find_order')).toEqual({ scope: 'case', index: 0, part: 'results' });
  expect(placeOf('cases[2].expect.figures[0].value')).toEqual({ scope: 'case', index: 2, part: 'expect', kind: 'figures' });
  expect(placeOf('cases[0].expect.path.max_seconds')).toEqual({ scope: 'case', index: 0, part: 'expect', kind: 'limits' });
  expect(placeOf('cases[0].expect.path.never[0]')).toEqual({ scope: 'case', index: 0, part: 'expect', kind: 'tools' });
  expect(placeOf('cases[0].expect.unknown')).toEqual({ scope: 'case', index: 0, part: 'expect', kind: null });

  const list: SuiteProblem[] = [
    { where: 'cases[2].expect.figures[0].value', message: 'agent: a figure is a number.' },
    { where: 'cases[2].expect.figures[1].within', message: 'a margin is 5 or a percent.' },
    { where: 'cases[2].expect.asks', message: 'asks is yes or no.' },
    { where: 'runs', message: 'runs is 1 to 10.' },
  ];
  const at = (want: Parameters<typeof problemsAt>[1]) => problemsAt(list, want).map(p => p.message);
  expect(at({ scope: 'case', index: 2, part: 'expect', kind: 'figures' })).toEqual(['agent: a figure is a number.', 'a margin is 5 or a percent.']);
  expect(at({ scope: 'case', index: 2, part: 'expect', kind: 'asks' })).toEqual(['asks is yes or no.']);
  expect(at({ scope: 'case', index: 1, part: 'expect', kind: 'asks' })).toEqual([]);
  expect(at({ scope: 'suite', field: 'runs' })).toEqual(['runs is 1 to 10.']);
});

test('words with commas go into a row and come back out of it', () => {
  expect(rowText(['refund', 'repay'])).toBe('refund, repay');
  expect(rowText('refund')).toBe('refund');
});

test('a run has its sides as the version in use, one saved version, or two', () => {
  expect(sidesOf(['live'])).toEqual([{}]);
  expect(sidesOf(['live', 'v3'])).toEqual([{}, { version: 3 }]);
  expect(choiceWords('v3', [{ version: 3 }])).toBe('Version 3');
  expect(choiceWords('live', [])).toBe('The version in use');
});

test('the last result of a suite is said in one word, and never by colour alone', () => {
  const run = (over: Partial<RunHead>): RunHead => ({
    id: 'r', suite: 's', suite_version: 1, status: 'done', error: null, started_at: '', ended_at: null, done: 1, total: 1, mine: true,
    sides: [{ label: 'x', source: 'live', version: null, ok: true, passed: 1, failed: 0, unknown: 0, rate: 1, seconds: 1, tokens: 1 }], ...over,
  });
  expect(lastWords(null)).toEqual({ word: 'Not run yet', tone: 'plain' });
  expect(lastWords(run({ status: 'running' })).word).toBe('Running');
  expect(lastWords(run({ status: 'stopped' })).word).toBe('Stopped');
  expect(lastWords(run({ status: 'failed' }))).toEqual({ word: 'Could not run', tone: 'bad' });
  expect(lastWords(run({}))).toEqual({ word: 'Passed', tone: 'good' });
  expect(lastWords(run({ sides: [{ ...run({}).sides[0]!, ok: false }] }))).toEqual({ word: 'Not passed', tone: 'bad' });
  expect(lastWords(run({ sides: [{ ...run({}).sides[0]!, ok: null }] }))).toEqual({ word: 'Can’t tell', tone: 'plain' });
});

test('a comparison says in words whether it is sure, or may be chance, and how many cases it would take', () => {
  const base: Comparison = { better: ['a'], worse: ['b', 'c'], sure: false, needed: 12 };
  expect(verdictOf(base).head).toBe('May be chance');
  expect(verdictOf(base).detail).toContain('About 12 cases like these would be needed to be sure.');
  expect(verdictOf({ ...base, needed: null }).detail).toContain('It is not known how many cases');
  expect(verdictOf({ better: [], worse: [], sure: true, needed: null })).toEqual({
    head: 'Sure', detail: 'No case got better or worse. The difference is clear enough to be sure of it.',
  });
});

test('shares, passes and new ids', () => {
  expect(percent(null)).toBe('Not known yet');
  expect(percent(2 / 3)).toBe('67%');
  expect(shareOf(0.5)).toBe(50);
  expect(rateOf(150)).toBe(1);
  expect(rateOf(-3)).toBe(0);
  const attempt = (outcome: Attempt['outcome']) => ({ outcome }) as Attempt;
  expect(passedOf([attempt('passed'), attempt('failed'), attempt('passed')])).toEqual({ passed: 2, of: 3 });
  expect(newCaseId([])).toBe('case-1');
  expect(newCaseId(['case-1', 'case-2'])).toBe('case-3');
  expect(newCaseId(['case-1', 'case-3'])).toBe('case-4');
});
