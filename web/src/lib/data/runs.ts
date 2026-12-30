/* What ran: the runs of the studio, their totals by agent and day, and one run with its steps. The server keeps them for a
   while and says nothing of who asked. Days in the totals are UTC. */
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { call } from '../api';

export type Outcome = 'ok' | 'failed' | 'cancelled';

/** One model call, tool call, check or agent, in the order they were recorded. `ms` is how long it took: no start. */
export interface Step {
  kind: 'model' | 'tool' | 'check' | 'agent';
  name: string;
  agent: string;
  outcome: string;
  ms: number;
  /** The checks that refused a draft at this step. */
  problems?: string[];
}
export interface RunRow {
  run_id: string;
  agent: string;
  /** The short code that the person passes on, and that finds the answer. */
  code: string;
  outcome: Outcome;
  /** The code of the error the person was given. */
  error: string | null;
  flags: string[];
  /** The checks that sent a draft back before it went out. */
  sent_back: string[];
  /** Keys: `in`, `out`, and of these `cached`, `stored`, `reasoning`. */
  tokens: Record<string, number>;
  /** Null: its models have no price. Never 0 for unknown. */
  cost: number | null;
  seconds: number;
  created_at: string;
  /** Its chat was private: the question, answer and flags are then empty. */
  private: boolean;
  question: string;
  text: string;
}
export interface RunDetail extends RunRow {
  steps: Step[];
}
export interface DayTotal {
  day: string;
  agent: string;
  runs: number;
  failed: number;
  cancelled: number;
  tokens: Record<string, number>;
  /** Of the runs that have a price; null when none has. */
  cost: number | null;
  /** Runs whose cost is not known. */
  unpriced: number;
  seconds: number;
}
interface RunPage {
  runs: RunRow[];
  /** Where the next page starts; null: this is the last. */
  next: string | null;
}

/** Only what is set is sent: an empty value is the same as none. */
const query = (of: Record<string, string | undefined>) =>
  new URLSearchParams(Object.entries(of).filter((e): e is [string, string] => !!e[1])).toString();

export interface RunsAsked {
  /** ISO time with its zone: the runs from then on. */
  since: string;
  agent?: string;
  outcome?: Outcome;
}
/** The runs, newest first, a page at a time. `fetchNextPage` goes on from the `next` of the last page. */
export function useRunList(asked: RunsAsked) {
  return useInfiniteQuery({
    queryKey: ['run-list', asked.since, asked.agent ?? '', asked.outcome ?? ''],
    queryFn: ({ pageParam }) => call<RunPage>(`/runs?${query({ limit: '50', since: asked.since, agent: asked.agent, outcome: asked.outcome, after: pageParam })}`),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: last => last.next ?? undefined,
  });
}

/** What the runs came to for each agent and UTC day, from `since` on. The result is not in it: it counts all of them. */
export function useRunTotals(since: string, agent?: string) {
  return useQuery({
    queryKey: ['run-totals', since, agent ?? ''],
    queryFn: async () => (await call<{ totals: DayTotal[] }>(`/runs/totals?${query({ since, agent })}`)).totals,
    staleTime: 30_000,
  });
}

/** One run. Not found: the server says so, and it is not asked again. */
export const useRun = (id: string) =>
  useQuery({ queryKey: ['run', id], queryFn: () => call<RunDetail>(`/runs/${encodeURIComponent(id)}`), retry: false });
