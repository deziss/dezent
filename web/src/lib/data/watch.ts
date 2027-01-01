/* Watching videos: what the server has for a person, and what they can ask of it. The calls that can ask a question
   first take `call` and the question from the page, so that a test can stand in for both. */
import { useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { call as ask, Refused, type Ask } from '../api';
import { actOf, RISK, siteOf, type Watched } from '../watch';

export interface WatchState {
  on: boolean;
  /** These are left out while it is off. */
  sites?: { site: string; agreed_at: string }[];
  watches?: Watched[];
  most_minutes?: number;
}

export function useWatch() {
  return useQuery({
    queryKey: ['watch'],
    queryFn: () => ask<WatchState>('/watch'),
    retry: false,
    // read again by itself only while something waits or plays
    refetchInterval: q => {
      const list = q.state.data?.watches ?? [];
      return list.some(w => w.status === 'waiting' || w.status === 'playing' || w.status === 'saving') ? 2500 : false;
    },
  });
}

export interface Deps {
  call: <T>(path: string, how?: Ask) => Promise<T>;
  /** A question with a yes and a no. */
  check: (title: string, say: string, yes?: string) => Promise<boolean>;
}
export interface Links {
  urls: string[];
  minutes: number;
  keep: boolean;
  /** Play it also when the library holds it. */
  again?: boolean;
}

const named = (sites: string[]) => (sites.length < 2 ? sites.join('') : `${sites.slice(0, -1).join(', ')} and ${sites.at(-1)}`);

/** Sends links, and asks what the server wants asked: new sites, and many at once. Null: the person said no. */
export async function sendLinks(links: Links, { call, check }: Deps): Promise<Watched[] | null> {
  const agreed = new Set<string>();
  let sure = false;
  for (;;) {
    try {
      return (await call<{ watches: Watched[] }>('/watch', { json: { ...links, sure } })).watches;
    } catch (e) {
      if (!(e instanceof Refused) || e.status !== 409) throw e;
      if (e.code === 'watch.site' && e.sites.some(s => !agreed.has(s))) {
        if (!(await check(`Play videos from ${named(e.sites)}?`, RISK, 'Yes, play'))) return null;
        for (const site of e.sites) {
          await call('/watch/sites', { json: { site } });
          agreed.add(site);
        }
      } else if (e.code === 'watch.many' && !sure) {
        if (!(await check(`Play ${links.urls.length} videos?`, 'They are played one after another, each in real time.', 'Play them all'))) return null;
        sure = true;
      } else throw e;
    }
  }
}

/** Stops one that waits or plays, or takes an ended one off the list. */
export async function endWatch(w: Pick<Watched, 'id' | 'status'>, call: Deps['call'] = ask) {
  const act = actOf(w.status);
  const at = `/watch/${encodeURIComponent(w.id)}`;
  if (act === 'stop') await call(`${at}/stop`, { method: 'POST' });
  else if (act === 'remove') await call(at, { method: 'DELETE' });
}

export const takeBack = (site: string) => ask<void>(`/watch/sites/${encodeURIComponent(site)}`, { method: 'DELETE' });

/** Opens a site in the person's browser and puts it in their hand; before the first time for a site it asks. */
export async function signIn(url: string, agreed: string[], { call, check }: Deps): Promise<boolean> {
  const site = siteOf(url);
  if (!agreed.some(s => s === site || s === new URL(url).hostname)) {
    if (!(await check(`Sign in to ${site}?`, `${RISK} Dezent keeps the sign-in sealed on the server. Your yes also covers playing videos from there.`, 'Yes, sign in'))) return false;
    await call('/watch/sites', { json: { site } });
  }
  await call('/computer/hand', { json: { to: 'person', show: url } });
  held(true);
  return true;
}
export async function giveBack(call: Deps['call'] = ask) {
  await call('/computer/hand', { json: { to: 'agent' } });
  held(false);
}

const HELD = 'dezent.held';
const store = () => (typeof localStorage === 'undefined' ? undefined : localStorage);
/** Whether the browser was left in the person's hand: kept, so that it is said on every page, also after a reload. */
export const useHeld = create<{ held: boolean }>(() => ({ held: store()?.getItem(HELD) === 'yes' }));
export function held(is: boolean) {
  if (is) store()?.setItem(HELD, 'yes');
  else store()?.removeItem(HELD);
  useHeld.setState({ held: is });
}
