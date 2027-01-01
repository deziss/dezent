/* The library of pictures and videos: what the server has for a person, and what they can do with it. */
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { call } from '../api';
import type { Kind, Query, Status } from '../media';

export interface Found {
  text: string;
  at_seconds: number | null;
  what: 'seen' | 'text' | 'spoken' | 'summary' | string;
  score: number;
}
export interface MediaItem {
  id: string;
  name: string;
  kind: Kind;
  media_type: string;
  bytes: number;
  width: number | null;
  height: number | null;
  seconds: number | null;
  added_at: string;
  source: string;
  source_address: string | null;
  status: Status;
  problem: string | null;
  progress: number;
  attempts: number;
  title: string | null;
  summary: string | null;
  tags: string[];
  read_with: Record<string, string | null>;
  file: string;
  thumb: string;
  /** With a search: the pieces that match, best first. */
  found?: Found[];
}
export interface MediaList {
  items: MediaItem[];
  next: string | null;
  counts: Partial<Record<'waiting' | 'reading' | 'done' | 'failed', number>>;
  bytes: number;
  most_bytes: number;
  models: { vision: string | null; hearing: string | null; embedding: string | null };
}
export interface Timed {
  text: string;
  at_seconds: number | null;
}
export interface Product {
  name: string;
  price: string | null;
  at_seconds: number | null;
}
/** What was read from the item. Every group may be empty; the page leaves empty ones out. */
export interface Details {
  title: string;
  kind: string;
  summary: string;
  visible_text: Timed[];
  links: Timed[];
  names: Timed[];
  products: Product[];
  places: Timed[];
  dates: Timed[];
  steps: Timed[];
  tags: string[];
  language: string;
  notes: string[];
  sound: 'none' | 'read' | 'not read' | string;
  parts: number;
}
export interface Piece {
  n: number;
  step: string;
  what: 'seen' | 'text' | 'spoken' | 'summary' | string;
  at_seconds: number | null;
  text: string;
}
export interface MediaDetail extends MediaItem {
  details: Partial<Details>;
  pieces: Piece[];
}

/** The server names a file and its thumbnail with the `/api` in front, as a browser sees them; the client adds that itself. */
const local = (item: MediaItem): MediaItem => ({ ...item, file: item.file.replace(/^\/api(?=\/)/, ''), thumb: item.thumb.replace(/^\/api(?=\/)/, '') });

/** The address of the list with its filters: what the server is asked for. */
export function listPath(query: Query, cursor?: string | null) {
  const p = new URLSearchParams({ limit: '50' });
  if (query.q) p.set('q', query.q);
  if (query.kind !== 'all') p.set('kind', query.kind);
  if (query.status !== 'all') p.set('status', query.status);
  if (query.tag) p.set('tag', query.tag);
  if (cursor) p.set('cursor', cursor);
  return `/library/items?${p}`;
}

/** The items with the filters and the search; more are read when they are asked for. */
export function useMediaList(query: Query) {
  return useInfiniteQuery({
    queryKey: ['media', query],
    queryFn: async ({ pageParam }) => {
      const page = await call<MediaList>(listPath(query, pageParam));
      return { ...page, items: page.items.map(local) };
    },
    initialPageParam: null as string | null,
    getNextPageParam: last => last.next,
    // read again by itself only while something waits or is read
    refetchInterval: q => {
      const pages = q.state.data?.pages ?? [];
      return pages.some(p => p.items.some(i => i.status === 'waiting' || i.status === 'reading')) ? 2500 : false;
    },
  });
}

export function useMediaItem(id: string) {
  return useQuery({
    queryKey: ['media-item', id],
    queryFn: async () => {
      const found = await call<MediaDetail>(`/library/items/${encodeURIComponent(id)}`);
      return { ...found, ...local(found) };
    },
    refetchInterval: q => (q.state.data && (q.state.data.status === 'waiting' || q.state.data.status === 'reading') ? 2500 : false),
    retry: false,
  });
}

/** Estimate of the model requests for pictures and videos: one call for the pictures, one for each video (the server counts each video on its own), eight at a time. */
export async function estimateRequests(pictures: number, lengths: number[]): Promise<number> {
  const ask = (body: { pictures: number; video_seconds: number }) => call<{ requests: number }>('/library/estimate', { json: body });
  let total = pictures ? (await ask({ pictures, video_seconds: 0 })).requests : 0;
  for (let at = 0; at < lengths.length; at += 8) {
    const part = await Promise.all(lengths.slice(at, at + 8).map(video_seconds => ask({ pictures: 0, video_seconds })));
    total += part.reduce((sum, c) => sum + c.requests, 0);
  }
  return total;
}

export const readAgain = (id: string) => call<{ again: boolean }>(`/library/items/${encodeURIComponent(id)}/again`, { method: 'POST' });
export const removeItem = (id: string) => call<void>(`/library/items/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const removeAll = () => call<{ deleted: number }>('/library/items', { method: 'DELETE', json: { confirm: 'delete all' } });
