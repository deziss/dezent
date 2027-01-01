/* The uploads of pictures and videos to the library: two at a time, each with its progress, and a reason when the server refuses. */
import { create } from 'zustand';
import { config } from './config';
import { client } from './data/client';
import type { MediaItem } from './data/media';
import { reasonOf, type Kind } from './media';

export type UploadState = 'waiting' | 'sending' | 'saved' | 'there' | 'refused' | 'cancelled';
export interface Upload {
  id: string;
  name: string;
  size: number;
  kind: Kind;
  state: UploadState;
  /** From 0 to 1, while the file goes up. */
  sent: number;
  /** Why it was refused, in the server's words. */
  reason?: string;
  item?: MediaItem;
}

/** The server takes two at a time from one person. */
const AT_ONCE = 2;
const sending = new Map<string, XMLHttpRequest>();
/** The line: what waits to go up, in the order it was chosen. */
const pending: { id: string; file: File }[] = [];
let seq = 0;
export const useUploads = create<{ list: Upload[] }>(() => ({ list: [] }));

const change = (id: string, to: Partial<Upload>) => useUploads.setState(s => ({ list: s.list.map(u => (u.id === id ? { ...u, ...to } : u)) }));

/** Puts files in the line. They go up as the line allows. */
export function addUploads(files: { file: File; kind: Kind }[]) {
  const more: Upload[] = files.map(({ file, kind }) => {
    const id = `u${++seq}`;
    pending.push({ id, file });
    return { id, name: file.name, size: file.size, kind, state: 'waiting', sent: 0 };
  });
  useUploads.setState(s => ({ list: [...s.list, ...more] }));
  pump();
}

/** Whether anything is still waiting or going up: leaving the page then asks first. */
export const working = () => useUploads.getState().list.some(u => u.state === 'waiting' || u.state === 'sending');

export function cancelUpload(id: string) {
  const xhr = sending.get(id);
  if (xhr) xhr.abort();
  else {
    const at = pending.findIndex(p => p.id === id);
    if (at >= 0) pending.splice(at, 1);
    change(id, { state: 'cancelled' });
  }
}
export const cancelAll = () => useUploads.getState().list.filter(u => u.state === 'waiting' || u.state === 'sending').forEach(u => cancelUpload(u.id));
/** Takes away what is over, so the list shows what is still to do. */
export const clearFinished = () => useUploads.setState(s => ({ list: s.list.filter(u => u.state === 'waiting' || u.state === 'sending') }));

function pump() {
  while (sending.size < AT_ONCE && pending.length) {
    const next = pending.shift()!;
    send(next.id, next.file);
  }
}

function send(id: string, file: File) {
  const xhr = new XMLHttpRequest();
  sending.set(id, xhr);
  change(id, { state: 'sending', sent: 0 });
  const name = file.name.slice(0, 200);
  xhr.open('POST', `${config().server}/library/items?name=${encodeURIComponent(name)}`);
  xhr.upload.onprogress = e => e.lengthComputable && change(id, { sent: e.loaded / e.total });
  const over = () => {
    sending.delete(id);
    void client.invalidateQueries({ queryKey: ['media'] });
    pump();
  };
  xhr.onload = () => {
    const body = parse(xhr.responseText);
    if (xhr.status === 201 || xhr.status === 200) change(id, { state: xhr.status === 200 ? 'there' : 'saved', sent: 1, item: body as MediaItem });
    else change(id, { state: 'refused', reason: reasonOf(xhr.status, body) });
    over();
  };
  xhr.onerror = () => {
    change(id, { state: 'refused', reason: 'The server can’t be reached right now. Send it again.' });
    over();
  };
  xhr.onabort = () => {
    change(id, { state: 'cancelled' });
    over();
  };
  xhr.send(file);
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
