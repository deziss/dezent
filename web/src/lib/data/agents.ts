/* The agents that can be asked. */
import { useQuery } from '@tanstack/react-query';
import { call } from '../api';
import type { Message } from '../chat';
import { HERE } from '../format';
import { lastingPath } from '../lasting';
import { client, list } from './client';
import type { Schedule } from './work';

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
/** The one lasting chat with the assistant or with a bot, with what was told there meanwhile. */
export interface Lasting { thread_id: string; agent: string; messages: Message[]; running: string | null }
/** The server notes the time zone at the first visit, for what the assistant looks after by itself. */
export const readAssistant = () => call<Lasting>(`/assistant?timezone=${encodeURIComponent(HERE)}`);
export function useLasting(thread: string | null) {
  const path = thread ? lastingPath(thread) : undefined;
  return useQuery({ queryKey: ['lasting', thread], queryFn: () => call<Lasting>(path!), enabled: !!path, refetchInterval: 5_000 }).data;
}

/** A bot that is filled in already. */
export interface ReadyBot { name: string; does: string; label?: string; instructions?: string; tools?: string[]; depth?: string | null; when?: Schedule | null; goal?: string; tell?: 'changes' | 'always' }
export interface AboutBots { tools: { name: string; label: string; about: string }[]; depths: string[]; most: number; instructions_chars: number; ready?: ReadyBot[] }
export const useAboutBots = () => useQuery({ queryKey: ['own-about'], queryFn: () => call<AboutBots>('/own-agents/about'), staleTime: 60_000 });
export interface BotWork { goal: string; trigger: object; tell: string }
/** What the server read from somebody's words; at most one question, where the job can't begin without the answer. */
export interface Described {
  agent: { name: string; label: string; does: string; instructions: string; tools?: string[] };
  job: BotWork | null;
  question: { ask: string; options: string[] } | null;
}
export const describeBot = (json: { text: string; before?: object; question?: string }) => call<Described>(`/own-agents/describe?timezone=${encodeURIComponent(HERE)}`, { json });
