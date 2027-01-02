import { expect, test } from 'vitest';
import type { Job } from '@/lib/data/work';
import { bodyOf, EMPTY, formOf, isHere, missing, triggerOf } from '@/studio/jobs/logic';
import { filled, READY } from '@/studio/jobs/ready';
import { ALL } from '@/studio/agents/presets';

const ZONE = 'Asia/Kolkata';
const NOW = new Date('2027-01-02T10:00:00Z').getTime();
const whole = { ...EMPTY, name: 'A', goal: 'B' };
const job = (trigger: Job['trigger']) => ({ name: 'A', goal: 'B', entry: 'x', tell: 'always', asks: true, trigger }) as Job;

test('a form names only what its kind of schedule takes', () => {
  expect(triggerOf({ ...whole, when: 'week', on: ['friday', 'monday'], at: ['17:00', '', '08:30', '17:00'] }, ZONE))
    .toEqual({ kind: 'schedule', schedule: { every: 'week', on: ['monday', 'friday'], at: ['08:30', '17:00'], timezone: ZONE } });
  expect(triggerOf({ ...whole, when: 'minutes', minutes: '30' }, ZONE)).toEqual({ kind: 'schedule', schedule: { every: 'minutes', minutes: 30, timezone: ZONE } });
  expect(triggerOf({ ...whole, when: 'month', day: 'last' }, ZONE)).toEqual({ kind: 'schedule', schedule: { every: 'month', day: 'last', at: ['08:30'], timezone: ZONE } });
  expect(triggerOf({ ...whole, when: 'webhook' }, ZONE)).toEqual({ kind: 'webhook' });
});
test('a job comes back from its form as it was', () => {
  const schedule = { every: 'month' as const, at: ['08:30:00'], day: 3, timezone: ZONE };
  expect(triggerOf(formOf(job({ kind: 'schedule', schedule })), ZONE)).toEqual({ kind: 'schedule', schedule: { ...schedule, at: ['08:30'] } });
  const at = '2027-03-01T09:15:00.000Z';
  expect(triggerOf(formOf(job({ kind: 'once', at })), ZONE)).toEqual({ kind: 'once', at });
  expect(bodyOf(formOf(job({ kind: 'band' })), ZONE, false)).toEqual({ name: 'A', goal: 'B', tell: 'always', asks: true, trigger: undefined });
});
test('what is missing is said', () => {
  expect(missing(EMPTY, NOW)).toMatch(/name/);
  expect(missing({ ...EMPTY, name: 'A' }, NOW)).toMatch(/do/);
  expect(missing(whole, NOW)).toBeNull();
  expect(missing({ ...whole, when: 'week', on: [] }, NOW)).toMatch(/day/);
  expect(missing({ ...whole, at: [''] }, NOW)).toMatch(/time/);
  expect(missing({ ...whole, when: 'minutes', minutes: '5' }, NOW)).toMatch(/15/);
  expect(missing({ ...whole, when: 'once', once: '' }, NOW)).toMatch(/to come/);
  expect(missing({ ...whole, when: 'once', once: '2020-01-01T10:00' }, NOW)).toMatch(/to come/);
});
test('every ready-made job can be saved as it is, and is for an agent there is', () => {
  const agents = [{ name: 'assistant', label: 'Assistant', description: '' }];
  for (const r of READY) {
    expect(missing(filled(r, agents), NOW), r.label).toBeNull();
    expect(filled(r, agents).entry).toBe('assistant');
    expect(['assistant', ...ALL.map(p => p.name)]).toContain(r.agent);
  }
});
test('an address that only this computer has is known', () => {
  expect(['localhost', '127.0.0.1', 'x.localhost'].every(isHere)).toBe(true);
  expect(isHere('dezent.example.org')).toBe(false);
});
