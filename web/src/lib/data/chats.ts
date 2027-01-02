/* Chats, and what stands beside one. */
import type { MediaItem } from './media';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { call } from '../api';
import type { MadeFile } from '../run';
import { useCan } from './can';

export interface ChatRow {
  id: string;
  /** The person's own agent that it is with. */
  own_agent?: string | null;
  title: string;
  agent: string;
  pinned: boolean;
  archived: boolean;
  created_at: string;
  updated_at: string;
  run_id: string | null;
  status: 'working' | 'waiting' | 'finished' | 'failed' | 'cancelled' | null;
}
export function useChats(search = '', archived = false) {
  return useQuery({
    queryKey: ['chats', search, archived],
    queryFn: async () => {
      const at = new URLSearchParams({ ...(search && { search }), ...(archived && { archived: 'true' }) });
      const found = await call<{ chats: ChatRow[] }>(`/threads${at.size ? `?${at}` : ''}`);
      return found.chats;
    },
    refetchInterval: q => (q.state.data?.some(c => c.status === 'working') ? 3_000 : 20_000),
    placeholderData: before => before,
  });
}
export interface Channel {
  id: string;
  name: string;
  chats: string[];
}
/** The groups of chats, each with the chats in it. */
export function useChannels() {
  const on = useCan()('channels');
  return useQuery({
    queryKey: ['channels'],
    queryFn: async (): Promise<Channel[]> => {
      const all = (await call<{ id: string; name: string; archived: boolean }[]>('/channels')).filter(c => !c.archived);
      return Promise.all(all.map(async c => ({ ...c, chats: (await call<{ threads: ChatRow[] }>(`/channels/${c.id}/threads`)).threads.map(t => t.id) })));
    },
    enabled: on,
  });
}
/** Makes a link to what is answered in a chat until now, and copies it. */
export async function share(chat: string) {
  const { link, key } = await call<{ link: string | null; key: string }>(`/threads/${chat}/shares`, { json: {} });
  const at = link ?? `${location.origin}/#shared=${key}`;
  await navigator.clipboard.writeText(at).then(() => toast('The link is copied. You can end it under Chats, Shared.'), () => toast(at, { duration: 30_000 }));
}
export interface ComputerState { running: boolean; hand: 'agent' | 'person'; shows: boolean; /** The chats that have a page open there, each its own. */ desks?: { thread_id: string; site: string }[] }
export const useComputer = (thread: string | null, on = true) =>
  useQuery({ queryKey: ['computer', thread], queryFn: () => call<ComputerState>(`/computer${thread ? `?thread_id=${thread}` : ''}`), enabled: on, refetchInterval: 3_000 });
/** The chats that agents opened from this one, to work in the background. */
export function useOpened(thread: string | null) {
  const can = useCan();
  return useQuery({
    queryKey: ['opened', thread], queryFn: () => call<ChatRow[]>(`/threads/${thread}/opened`), enabled: !!thread && can('channels'),
    refetchInterval: q => (q.state.data?.some(w => w.status === 'working') ? 3_000 : 15_000),
  });
}
/** What was said of the answers of a chat, by the answer's id. */
export const useRatings = (thread: string | null, on: boolean) =>
  useQuery({
    queryKey: ['ratings', thread],
    queryFn: async () => {
      type Said = { message_ids: string[]; scores: { name: string; value: unknown }[] };
      const { answers } = await call<{ answers: Said[] }>(`/threads/${thread}/feedback`);
      return new Map(answers.flatMap(a => a.message_ids.map(id => [id, a.scores] as const)));
    },
    enabled: on && !!thread,
  }).data;
export interface Given {
  id: string;
  name: string;
  size: number;
  added_at: string;
}
/** The files that the person gave a chat. */
export const useGiven = (thread: string | null) =>
  useQuery({ queryKey: ['given', thread], queryFn: () => call<Given[]>(`/threads/${thread}/attachments`), enabled: !!thread });
/** The pictures and videos that the person gave a chat: items of their library. */
export const useShown = (thread: string | null) =>
  useQuery({ queryKey: ['given', thread, 'pictures'], queryFn: () => call<(MediaItem & { given_at: string })[]>(`/threads/${thread}/pictures`), enabled: !!thread });
export const useFiles = (thread: string | null) =>
  useQuery({
    queryKey: ['files', thread],
    queryFn: () => call<(MadeFile & { made_at: string; revises: string | null })[]>(`/threads/${thread}/artifacts`),
    enabled: !!thread,
  });
