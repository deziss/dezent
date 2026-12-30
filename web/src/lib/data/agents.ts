/* The agents that can be asked. */
import { useQuery } from '@tanstack/react-query';
import { call } from '../api';
import { client, list } from './client';

export interface Agent {
  name: string;
  label: string;
  description: string;
  role?: string | null;
}
export interface OwnAgent {
  id: string;
  name: string;
  /** Its trade in a word or two. */
  label: string;
  does: string;
  instructions: string;
  tools: string[];
  depth: string | null;
  /** How it looks: shape, colour and what it wears, as the person chose them. */
  look: string;
  state: 'waits' | 'trouble' | 'working' | 'on' | 'paused' | 'ready';
  /** Its one lasting chat. */
  thread_id: string;
  /** What was said last with it. */
  last: { text: string; at: string } | null;
  /** A group chat of these bots, if any. */
  members: string[];
  created_at: string;
  jobs: { id: string; name: string; goal: string; runs: string; state: string; trouble: string | null; next_at: string | null; thread_id: string | null }[];
}
const AGENTS = { queryKey: ['agents'], queryFn: () => call<Agent[]>('/agents'), staleTime: 60_000 };
export const useAgents = () => useQuery(AGENTS);
/** The agent that is asked when none was chosen; waits for the list where it isn't there yet. */
export const firstAgent = async () => (await client.ensureQueryData(AGENTS))[0].name;
export const useOwn = list<OwnAgent>('own', '/own-agents', 'agents', 20_000);
