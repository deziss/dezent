/* Where the person is: a page, a chat, and what stands beside it. Each has an address of its own, so a link leads back. */
import { createBrowserHistory } from '@tanstack/react-router';
import { create } from 'zustand';

export interface Place {
  page: string;
  chat: string | null;
  /** The panel beside the chat, or none. */
  panel: string | null;
  /** The page of the settings that is open. */
  settings: string | null;
}
/** The address of each page. A chat and a page of the settings have their name behind it. */
export const PATHS: Record<string, string> = {
  chats: '/chats', assistant: '/assistant', bots: '/bots', projects: '/projects', agents: '/agents', apps: '/apps', runs: '/runs', tests: '/tests', jobs: '/jobs', away: '/jobs/away',
  skills: '/skills', yours: '/skills/yours',
  folder: '/library/files', notes: '/library/notes', todos: '/library/todos', media: '/library/media', watch: '/library/watch', needs: '/needs', requests: '/needs/requests', login: '/login',
};
const PAGES = new Map(Object.entries(PATHS).map(([page, path]) => [path, page]));

export function placeOf(path: string, search = ''): Place {
  const none = { chat: null, panel: null, settings: null };
  const [, first, second] = path.split('/');
  if (first === 'settings') return { ...none, page: 'settings', settings: second ? decodeURIComponent(second) : 'general' };
  // one item of the media library: its own address under the media page
  if (first === 'library' && second === 'media') return { ...none, page: 'media' };
  if (!first || first === 'chat') return { ...none, page: 'chat', chat: second ? decodeURIComponent(second) : null, panel: new URLSearchParams(search).get('panel') };
  return { ...none, page: PAGES.get(path.replace(/\/+$/, '')) ?? first };
}
export function addressOf({ page, chat, panel, settings }: Place) {
  if (page === 'settings') return `/settings/${settings ?? 'general'}`;
  if (page !== 'chat') return PATHS[page] ?? '/';
  return `${chat ? `/chat/${encodeURIComponent(chat)}` : '/'}${panel ? `?panel=${encodeURIComponent(panel)}` : ''}`;
}

/** Where `go` leads from `was`: what is not said stays, as long as it belongs to the page. */
export function next(was: Place, to: Partial<Place>): Place {
  const page = to.settings ? 'settings' : (to.page ?? (to.chat ? 'chat' : was.page));
  const inChat = page === 'chat';
  const before = was.page === 'chat' ? was : null;
  return {
    page,
    chat: inChat ? (to.chat !== undefined ? to.chat : (before?.chat ?? null)) : null,
    panel: inChat ? (to.panel !== undefined ? to.panel : (before?.panel ?? null)) : null,
    settings: page === 'settings' ? (to.settings ?? was.settings) : null,
  };
}

/** The router reads the same one (router.tsx). */
export const address = createBrowserHistory();
const read = () => placeOf(address.location.pathname, address.location.search);
export const usePlace = create<Place>(read);
address.subscribe(() => usePlace.setState(read()));

export function go(to: Partial<Place>, { replace = false } = {}) {
  const place = next(usePlace.getState(), to);
  usePlace.setState(place);
  const at = addressOf(place);
  if (at === address.location.pathname + address.location.search) return;
  address[replace ? 'replace' : 'push'](at);
}
export const beside = (panel: string | null) => go({ panel }, { replace: true });
export const toChat = (chat: string, panel: string | null = null) => go({ page: 'chat', chat, panel });
