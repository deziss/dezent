/* The media library: which files a person may add, when to ask first, how times and states read, and the address of a search. */

export type Kind = 'picture' | 'video';
export type Status = 'waiting' | 'reading' | 'done' | 'partly' | 'failed';

/** More files than this are asked about first: how many, their size, and the model requests they cost. */
export const MANY = 20;
/** A video whose length the browser can't read counts as the longest one the server takes. */
export const LONGEST_S = 30 * 60;

const PICTURE_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'gif', 'bmp', 'tif', 'tiff']);
const VIDEO_EXT = new Set(['mp4', 'mov', 'webm', 'm4v', 'avi', 'mkv', '3gp']);
const ending = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');

/** What a file is: by its type, or by its name when the type says nothing. Null: it is no picture or video, and is left out. */
export function kindOf(file: { name: string; type: string }): Kind | null {
  if (file.type.startsWith('image/')) return 'picture';
  if (file.type.startsWith('video/')) return 'video';
  const e = ending(file.name);
  return PICTURE_EXT.has(e) ? 'picture' : VIDEO_EXT.has(e) ? 'video' : null;
}

/** Sorts what was chosen: the pictures and videos to send, and how many were left out. */
export function sortFiles<F extends { name: string; type: string }>(files: F[]): { takes: { file: F; kind: Kind }[]; left: number } {
  const takes: { file: F; kind: Kind }[] = [];
  let left = 0;
  for (const file of files) {
    const kind = kindOf(file);
    if (kind) takes.push({ file, kind });
    else left++;
  }
  return { takes, left };
}

/** Whether a number of files is asked about before any of them is sent. */
export const asksFirst = (count: number) => count > MANY;

/** What the server gets for an estimate: the pictures, and the length of each video in seconds (unknown: the longest). */
export function estimateOf(takes: { kind: Kind }[], seconds: (number | null)[]) {
  let pictures = 0;
  const lengths: number[] = [];
  let video = 0;
  for (const take of takes) {
    if (take.kind === 'picture') pictures++;
    else lengths.push(seconds[video++] ?? LONGEST_S);
  }
  return { pictures, lengths };
}

/** A time as the player shows it: 0:12, 1:02, 1:02:03. */
export function clock(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '';
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`;
}

/** A size as a person reads it: bytes, KB, MB, or GB for the quota. */
export function bytesOf(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(n < 10 * 1024 ** 3 ? 1 : 0)} GB`;
}

/** The second in an address (`?at=12`): a whole number of seconds, or none. */
export function atOf(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  return value !== undefined && value !== null && value !== '' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : undefined;
}

/** What a person sees of a state: the words, and how it looks. */
export function stateOf(item: { status: string; progress: number; problem?: string | null }): { label: string; tone: 'ok' | 'busy' | 'warn' | 'bad' | 'quiet' } {
  switch (item.status) {
    case 'waiting': return { label: 'Waiting to be read', tone: 'quiet' };
    case 'reading': return { label: `Reading, ${Math.round(item.progress)}%`, tone: 'busy' };
    case 'done': return { label: 'Read', tone: 'ok' };
    case 'partly': return { label: 'Partly read', tone: 'warn' };
    case 'failed': return { label: 'Failed', tone: 'bad' };
    default: return { label: item.status, tone: 'quiet' };
  }
}

/** The filters and the search, as they are in the address. */
export interface Query {
  q: string;
  kind: 'all' | Kind;
  status: 'all' | Status;
  tag: string;
}
export const NO_QUERY: Query = { q: '', kind: 'all', status: 'all', tag: '' };

const KINDS = ['all', 'picture', 'video'] as const;
const STATUSES = ['all', 'waiting', 'reading', 'done', 'partly', 'failed'] as const;
/** Reads the address. Values come as strings or, when they look like numbers, as numbers. */
export function queryOf(search: Record<string, unknown>): Query {
  const text = (key: string) => String(search[key] ?? '').trim().slice(0, 500);
  const kind = text('kind') as Query['kind'];
  const status = text('status') as Query['status'];
  return {
    q: text('q'),
    kind: (KINDS as readonly string[]).includes(kind) ? kind : 'all',
    status: (STATUSES as readonly string[]).includes(status) ? status : 'all',
    tag: text('tag').slice(0, 60),
  };
}
/** Writes the address: the filters that are not the ones everybody starts with are kept. */
export function searchOf(query: Query): Record<string, string> {
  const out: Record<string, string> = {};
  if (query.q) out.q = query.q;
  if (query.kind !== 'all') out.kind = query.kind;
  if (query.status !== 'all') out.status = query.status;
  if (query.tag) out.tag = query.tag;
  return out;
}

/** The words of a search, for showing where they are in a text. */
export const wordsOf = (q: string) => q.split(/\s+/).filter(Boolean).slice(0, 12);

/** Whether something is still being read or sent, so that the list must be read again by itself. */
export const busy = (statuses: string[]) => statuses.some(s => s === 'waiting' || s === 'reading');

/** The address of an item, with the second it opens at. */
export const addressOf = (id: string, at?: number | null) => `/library/media/${encodeURIComponent(id)}${at !== undefined && at !== null ? `?at=${Math.floor(at)}` : ''}`;

/** The server's words for a refusal, or a plain one for the codes it has none for. */
export function reasonOf(status: number, body: unknown): string {
  const detail = (body as { detail?: { reason?: unknown } } | null)?.detail;
  if (typeof detail?.reason === 'string') return detail.reason;
  if (status === 413) return 'This is too big to keep.';
  if (status === 422) return 'This file can’t be read as a picture or a video.';
  if (status === 409) return 'The file was saved at the same moment: send it again.';
  return `The server refused it (${status}).`;
}
