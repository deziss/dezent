/* The folders of a person's own computer that are taken into the library: what the server says of them, and how it reads.
Pure, so that they are tested without a browser. The API never sends an address or a key, and nothing here needs one. */

export interface Folder {
  name: string;
  /** The switch on the computer: off until the person turns it on there. */
  send_media: boolean;
}
export interface Offer {
  app: string;
  reachable: boolean;
  problem: string | null;
  folders: Folder[];
}
export interface Counts {
  taken: number;
  already: number;
  refused: number;
  last_refused: string | null;
}
export interface Source {
  id: string;
  app: string;
  folder: string;
  on: boolean;
  problem: string | null;
  last_looked_at: string | null;
  added_at: string;
  counts: Counts;
}
export interface Estimate {
  pictures: number;
  videos: number;
  /** The folder is larger than what is counted; the numbers are at least these. */
  capped: boolean;
  /** Model requests at most for the pictures. Videos take more, depending on their length. */
  requests: number;
  note: string;
}

/** Why a folder can't be taken, in a person's words: the switch is the computer's, so it is set there. */
export const SWITCH_HELP =
  'Pictures and videos are off for this folder on the computer. Turn them on there: set "send_media" to true in its options in the dezent-files config, restart dezent-files serve, and see docs/files.md.';

export const countsLine = (c: Counts) => `${c.taken} taken, ${c.already} already there, ${c.refused} refused`;

export const lookedLine = (s: Source) => (s.last_looked_at ? `last look ${new Date(s.last_looked_at).toLocaleString()}` : 'not looked at yet');

/** What a row says under the folder's name: the app, whether it is on, the counts and the last look. */
export const sourceSay = (s: Source) => `${s.app} · ${s.on ? 'on' : 'off'} · ${countsLine(s.counts)} · ${lookedLine(s)}`;

export const takenIn = (sources: Source[], app: string, folder: string) =>
  sources.some(s => s.app === app && s.folder === folder);

/** The question before anything is taken: how many files, and the most model requests they can cost. */
export function estimateLine(e: Estimate): string {
  const pictures = `${e.pictures} ${e.pictures === 1 ? 'picture' : 'pictures'}`;
  const videos = `${e.videos} ${e.videos === 1 ? 'video' : 'videos'}`;
  const count = `${pictures} and ${videos}${e.capped ? ' at least (the folder is large)' : ''}`;
  if (e.pictures + e.videos === 0) return 'No pictures or videos are in this folder yet.';
  const requests = e.pictures ? ` Reading the pictures takes at most ${e.requests.toLocaleString()} model requests.` : '';
  const length = e.videos ? ' Each video takes more, depending on its length.' : '';
  return `${count}.${requests}${length}`;
}
