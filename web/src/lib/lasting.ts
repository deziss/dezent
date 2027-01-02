/* The order of the lasting conversation: what was said, what the assistant told by itself, calls, and work in the background, by time. */
import type { Message } from './chat';

export interface Ended {
  /** When the call ended. */
  at: string;
  seconds: number;
}
export type Line<W> = { key: string; at?: string; /** A line with the time stands over it. */ stamp?: boolean } & (
  | { question: Message; answer?: Message }
  | { news: Message }
  | { call: Ended }
  | { work: W }
);
/** The bot whose one lasting chat this is; a chat that was deleted is followed by one with a number. */
export const botOf = (thread: string) => /^bot-([^-]+)(-\d+)?$/.exec(thread)?.[1];
/** The lasting chat with the agent of `role: assistant`, which has the name of it (studio/keystone.yaml). */
export const isAssistant = (thread: string) => /^assistant(-\d+)?$/.test(thread);
/** Where a lasting chat is read with the news in it; none for any other chat. */
export const lastingPath = (thread: string) => {
  const bot = botOf(thread);
  return bot ? `/own-agents/${bot}/chat` : isAssistant(thread) ? '/assistant' : undefined;
};
/** What an agent wrote into another's chat, which begins with who it was. Without a name: whose turn it is in a group. */
export function wrote(text: string) {
  const [, name, said] = /^([^:\n]{1,80}): ([\s\S]+)$/.exec(text) ?? [];
  return name ? { name, said } : undefined;
}
export const turnOf = (text: string) => /^(.+) is next$/.exec(text)?.[1];
/** What one of a group says that has nothing to add: nobody has to read it. */
export const NOTHING = /^nothing to tell\.?$/i;
const HOUR = 3_600_000;

export function inOrder<W extends { id: string; created_at: string }>(messages: Message[], calls: Ended[], works: W[]): Line<W>[] {
  const lines: Line<W>[] = [];
  messages.forEach((m, i) => {
    if (m.news) return void lines.push({ key: m.id, at: m.at, news: m });
    if (m.role !== 'user') return;
    const next = messages.slice(i + 1).find(o => !o.news);
    lines.push({ key: m.id, at: m.at, question: m, answer: next?.role === 'assistant' ? next : undefined });
  });
  // each stands after the last thing that was there before it
  const more: Line<W>[] = [...calls.map(c => ({ key: `call-${c.at}`, at: c.at, call: c })), ...works.map(w => ({ key: `work-${w.id}`, at: w.created_at, work: w }))];
  for (const one of more.sort((a, b) => Date.parse(a.at!) - Date.parse(b.at!))) {
    const before = lines.findLastIndex(l => l.at && Date.parse(l.at) <= Date.parse(one.at!));
    lines.splice(before + 1, 0, one);
  }
  let last = 0;
  for (const l of lines) {
    const at = l.at ? Date.parse(l.at) : 0;
    if (!at) continue;
    if (at - last > HOUR || new Date(at).toDateString() !== new Date(last).toDateString()) l.stamp = true;
    last = Math.max(last, at);
  }
  return lines;
}

/** The first sentences of an answer as plain words. */
export function opening(text: string, most = 220) {
  const said = text.split(/\n\s*(?:\||#|\*\*[A-Z]|[-*] )/)[0].replace(/\*\*|`|\[(.*?)\]\(.*?\)/g, '$1').replace(/\s+/g, ' ').trim();
  if (said.length <= most) return said;
  const end = said.slice(0, most).lastIndexOf('. ');
  return end > 60 ? said.slice(0, end + 1) : `${said.slice(0, most - 1).trimEnd()}…`;
}
