/* Files, notes and what is remembered. */
import { send } from '../api';
import { list } from './client';

export interface FolderFile {
  path: string;
  size: number;
  by: string | null;
  at: string;
  as_of: string | null;
  /** The chat it was written in. */
  thread_id?: string | null;
}
export const COLOURS = ['white', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'] as const;
export type Colour = (typeof COLOURS)[number];
export interface Note {
  id: string;
  title: string;
  text: string;
  colour?: Colour | null;
  updated_at?: string;
  created_at: string;
  thread_id: string | null;
}
export interface Remembered {
  id: string;
  kind: string;
  title: string;
  text: string;
  part: string | null;
  at: string;
  changed_at: string | null;
  source: string;
  editable: string[];
}
export const useNotes = list<Note>('notes', '/notes', 'notes');
export const useFolder = list<FolderFile>('folder', '/folder', 'files', 20_000);
export async function download(at: string, name: string) {
  saveAs(await (await send(at)).blob(), name);
}
export function saveAs(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
