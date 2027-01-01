/* Videos that a browser plays and records: the links a person pastes, and how each one reads in the list. */

export type WatchStatus = 'waiting' | 'playing' | 'saving' | 'done' | 'failed' | 'stopped';
export interface Watched {
  id: string;
  url: string;
  site: string;
  by: 'person' | 'agent';
  most_seconds: number;
  keep: boolean;
  status: WatchStatus;
  problem: string | null;
  seconds: number | null;
  /** Why the recording ended where it did. */
  stopped: 'ended' | 'time' | 'size' | 'asked' | 'broken' | null;
  /** Its item in the library. */
  item: string | null;
  made_at: string;
  ended_at: string | null;
}

/** What the server says before the first yes for a site, and before a first sign-in. */
export const RISK = 'YouTube’s, Instagram’s and other sites’ terms may forbid automated use. An account can be blocked, and that risk is yours.';

const asAddress = (word: string): string | null => {
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(word);
  // without `https://`, only what can be nothing else: `www.…`, or a host with something behind it
  if (!scheme && !/^(www\.[^/]+|([a-z0-9-]+\.)+[a-z]{2,}\/)/i.test(word)) return null;
  try {
    const url = new URL(scheme ? word : `https://${word}`);
    if (!/^https?:$/.test(url.protocol) || !url.hostname.includes('.') || url.username || url.password) return null;
    return scheme ? word : url.href;
  } catch {
    return null;
  }
};

/** What was pasted, one per line or divided by spaces: the addresses, each once, and the words that are none. */
export function parseLinks(text: string): { urls: string[]; bad: string[] } {
  const urls = new Set<string>();
  const bad: string[] = [];
  for (const raw of text.split(/\s+/)) {
    const word = raw.replace(/^[<("'“]+/, '').replace(/[>"'”,;]+$/, '');
    if (!word) continue;
    const found = asAddress(word);
    if (found) urls.add(found);
    else bad.push(word);
  }
  return { urls: [...urls], bad };
}

/** The site of an address, as it is named to a person. */
export const siteOf = (url: string) => new URL(url).hostname.toLowerCase().replace(/^(www|m)\./, '');
/** An address short enough for a line. */
export const shortOf = (url: string) => url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');

export function stateOfWatch(w: { status: WatchStatus }): { label: string; tone: 'ok' | 'busy' | 'bad' | 'quiet' } {
  switch (w.status) {
    case 'waiting': return { label: 'Waiting', tone: 'quiet' };
    case 'playing': return { label: 'Playing', tone: 'busy' };
    case 'saving': return { label: 'Saving', tone: 'busy' };
    case 'done': return { label: 'Done', tone: 'ok' };
    case 'failed': return { label: 'Failed', tone: 'bad' };
    case 'stopped': return { label: 'Stopped', tone: 'quiet' };
    default: return { label: w.status, tone: 'quiet' };
  }
}

/** Why a recording is shorter than its video, where it is. */
export function cutOf(w: Pick<Watched, 'stopped' | 'most_seconds'>): string | null {
  switch (w.stopped) {
    case 'time': return `Cut at ${Math.round(w.most_seconds / 60)} min`;
    case 'size': return 'Cut: the recording got too big';
    case 'asked': return 'You stopped it';
    case 'broken': return 'The picture broke off';
    default: return null;
  }
}

/** What can be done with one: stop it, or take it off the list. While it is saved, nothing. */
export const actOf = (status: WatchStatus): 'stop' | 'remove' | null =>
  status === 'waiting' || status === 'playing' ? 'stop' : status === 'saving' ? null : 'remove';

/** Whether the list must be read again by itself. */
export const going = (watches: { status: WatchStatus }[]) => watches.some(w => w.status === 'waiting' || w.status === 'playing' || w.status === 'saving');
