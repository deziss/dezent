/* A job as its form holds it, and as the server takes it. Plain functions, so tests can hold them. */
import type { Job, Schedule } from '../../lib/data/work';

export type When = 'workday' | 'day' | 'week' | 'month' | 'minutes' | 'once' | 'webhook' | 'kept';
export interface JobForm {
  name: string;
  goal: string;
  entry: string;
  when: When;
  /** Times of the day, as `08:30`. */
  at: string[];
  on: string[];
  /** The day of a month: `1` to `31`, or `last`. */
  day: string;
  minutes: string;
  /** For `once`, as a field for date and time has it. */
  once: string;
  tell: 'changes' | 'always';
  asks: boolean;
}
export const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
/** The server looks no more often (`standing.min_minutes`). */
export const LEAST_MINUTES = 15;
export const EMPTY: JobForm = {
  name: '', goal: '', entry: '', when: 'workday', at: ['08:30'], on: ['monday'], day: '1', minutes: '60', once: '', tell: 'changes', asks: false,
};

const two = (n: number) => String(n).padStart(2, '0');
/** A moment as a field for date and time shows it, on the clock of this browser. */
export const local = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
};

/** The form of a job that is there. What it watches in a chat can't be written in a form, and is kept. */
export function formOf(job: Job): JobForm {
  const { trigger: t } = job;
  const s = t.schedule;
  const form: JobForm = { ...EMPTY, name: job.name, goal: job.goal, entry: job.entry, tell: job.tell, asks: job.asks };
  if (t.kind === 'webhook') return { ...form, when: 'webhook' };
  if (t.kind === 'once' && t.at) return { ...form, when: 'once', once: local(t.at) };
  if (t.kind !== 'schedule' || !s) return { ...form, when: 'kept' };
  return {
    ...form, when: s.every, at: s.at?.length ? s.at.map(a => a.slice(0, 5)) : EMPTY.at, on: s.on?.length ? s.on : EMPTY.on,
    day: String(s.day ?? EMPTY.day), minutes: String(s.minutes ?? EMPTY.minutes),
  };
}

/** What is still missing, in words; null: it can be saved. */
export function missing(f: JobForm, now = Date.now()): string | null {
  if (!f.name.trim()) return 'Give it a name.';
  if (!f.goal.trim()) return 'Say what it should do.';
  if (!['minutes', 'once', 'webhook', 'kept'].includes(f.when) && !f.at.some(Boolean)) return 'Choose a time.';
  if (f.when === 'week' && !f.on.length) return 'Choose a day.';
  if (f.when === 'minutes' && !(Number.isInteger(Number(f.minutes)) && Number(f.minutes) >= LEAST_MINUTES)) return `Every ${LEAST_MINUTES} minutes is the most often.`;
  if (f.when === 'once' && !(new Date(f.once).getTime() > now)) return 'Choose a time that is still to come.';
  return null;
}

/** When it runs, as the server takes it; undefined: as it is. */
export function triggerOf(f: JobForm, timezone: string): Record<string, unknown> | undefined {
  if (f.when === 'kept') return undefined;
  if (f.when === 'webhook') return { kind: 'webhook' };
  if (f.when === 'once') return { kind: 'once', at: new Date(f.once).toISOString() };
  const schedule: Schedule = { every: f.when, timezone };
  if (f.when === 'minutes') schedule.minutes = Number(f.minutes);
  else schedule.at = [...new Set(f.at.filter(Boolean))].sort();
  if (f.when === 'week') schedule.on = DAYS.filter(d => f.on.includes(d));
  if (f.when === 'month') schedule.day = f.day === 'last' ? 'last' : Number(f.day);
  return { kind: 'schedule', schedule };
}

/** What is sent. The agent of a job that is there stays: its chat is with that one. */
export const bodyOf = (f: JobForm, timezone: string, isNew: boolean) => ({
  name: f.name.trim(), goal: f.goal.trim(), tell: f.tell, asks: f.asks, trigger: triggerOf(f, timezone), ...(isNew && f.entry && { entry: f.entry }),
});

/** Whether another system can't reach this address. */
export const isHere = (host: string) => /^(localhost|127\.|\[::1\]|.*\.localhost$)/.test(host);
