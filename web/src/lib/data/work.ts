/* What waits, what runs by itself, and what is still to do. */
import { useQuery } from '@tanstack/react-query';
import { call } from '../api';
import { useCan } from './can';
import { list } from './client';

export interface Waits {
  kind: 'chat' | 'request' | 'standing' | 'todo' | 'draft' | 'account' | 'computer';
  what: string;
  id: string;
  title: string;
  since: string;
  detail: string | null;
}
export interface Went {
  kind: 'standing' | 'chat';
  id: string;
  title: string;
  at: string;
  outcome?: string | null;
  because?: string | null;
  told?: string | boolean | null;
  why?: string | null;
  moved?: string[];
  error?: string | null;
  thread_id?: string | null;
  when?: string | null;
}
export interface Activity {
  waiting: Waits[];
  coming: Went[];
  done: Went[];
  working: Went[];
}
export interface Job {
  id: string;
  name: string;
  goal: string;
  /** The agent that does it. */
  entry: string;
  state: string;
  runs: string;
  trouble: string | null;
  next_at: string | null;
  last_run_at: string | null;
  thread_id: string | null;
  created_at: string;
  /** Whether each run is told, or only what is new. */
  tell: 'changes' | 'always';
  /** It may ask the person, and waits for the answer. */
  asks: boolean;
  trigger: { kind: string; schedule?: Schedule; at?: string };
  can: string[];
}
/** When something is done again. */
export interface Schedule {
  every: 'day' | 'workday' | 'week' | 'month' | 'minutes';
  at?: string[];
  on?: string[];
  day?: number | 'last' | null;
  minutes?: number | null;
  timezone?: string;
}
/** One time that a job worked. */
export interface JobRun {
  id: string;
  thread_id: string;
  cause: { kind: string; words: string };
  due_at: string;
  started_at: string | null;
  asked_at: string | null;
  ended_at: string | null;
  outcome: 'finished' | 'waiting' | 'failed' | 'cancelled' | null;
  text: string;
  moved: { words: string }[];
  told: boolean;
  error: string | null;
}
export interface Todo {
  id: string;
  title: string;
  note: string;
  state: string;
  due: string | null;
  report: string | null;
  by_agent: boolean;
}
export const useWaiting = () =>
  useQuery({
    queryKey: ['waiting'],
    queryFn: async () => (await call<{ waiting: Waits[] }>('/waiting')).waiting,
    refetchInterval: 10_000,
    refetchIntervalInBackground: true, // they may be needed while they look elsewhere
  });
export const useJobs = list<Job>('jobs', '/standing', 'standing', 20_000);
/** What jobs told that the person has not looked at: how many, by the job's id. */
export function useUnread() {
  const on = useCan()('standing');
  const { data = [] } = useQuery({
    queryKey: ['unread'], queryFn: async () => (await call<{ news: { agent: string }[] }>('/standing/news?unseen=true')).news, enabled: on, refetchInterval: 20_000,
  });
  return (job: string) => data.filter(n => n.agent === job).length;
}
/** What these jobs did, the last first. */
export function useRuns(jobs: string[]) {
  return useQuery({
    queryKey: ['runs', jobs.join()],
    queryFn: async () => (await Promise.all(jobs.map(j => call<{ runs: JobRun[] }>(`/standing/${j}/runs`)))).flatMap(r => r.runs).sort((a, b) => b.due_at.localeCompare(a.due_at)),
    enabled: jobs.length > 0,
    refetchInterval: q => (q.state.data?.some(r => !r.ended_at && !r.asked_at) ? 3_000 : 20_000),
  });
}
export const useTodos = list<Todo>('todos', '/todos', 'todos', 30_000);
