import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, test, vi } from 'vitest';
import { Refused, type Ask } from '../src/lib/api';
import { actOf, cutOf, going, parseLinks, RISK, siteOf, stateOfWatch, type Watched, type WatchStatus } from '../src/lib/watch';

// the pages are drawn as text: there is no browser here, only what its modules ask for when they are loaded
vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
const at = vi.hoisted(() => ({ item: 'gone' }));
vi.mock('@tanstack/react-router', () => ({
  createBrowserHistory: () => ({ location: { pathname: '/', search: '' }, subscribe: () => {} }),
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
  useParams: () => at, useSearch: () => ({}), useNavigate: () => () => {},
}));
const stored = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v), removeItem: (k: string) => stored.delete(k) });

const { endWatch, giveBack, sendLinks, signIn, useHeld } = await import('../src/lib/data/watch');
const { Watch } = await import('../src/parts/watch');
const { MediaOne } = await import('../src/parts/media-one');

beforeEach(() => (stored.clear(), useHeld.setState({ held: false })));

/** A server that refuses as told, once each, and keeps what it was sent. */
function server(refusals: Refused[] = []) {
  const sent: [string, unknown, string | undefined][] = [];
  const call = async <T,>(path: string, ask?: Ask) => {
    sent.push([path, ask?.json, ask?.method]);
    const no = path === '/watch' ? refusals.shift() : undefined;
    if (no) throw no;
    return { watches: [] } as T;
  };
  return { sent, call };
}
const refused = (code: string, sites: string[] = []) => new Refused(409, code, 'no', null, [], sites);
const links = { urls: ['https://youtu.be/a', 'https://www.instagram.com/reel/b'], minutes: 10, keep: false };

test('several pasted links are each taken once, and what is no web address is named', () => {
  const found = parseLinks('https://youtu.be/a  youtube.com/watch?v=b\nwww.vimeo.com/3, <https://example.org/x>\nhello file.mp4 ftp://example.org/f https://youtu.be/a\n');
  expect(found.urls).toEqual(['https://youtu.be/a', 'https://youtube.com/watch?v=b', 'https://www.vimeo.com/3', 'https://example.org/x']);
  expect(found.bad).toEqual(['hello', 'file.mp4', 'ftp://example.org/f']);
  expect(parseLinks('   ')).toEqual({ urls: [], bad: [] });
  expect(siteOf('https://www.youtube.com/watch?v=1')).toBe('youtube.com');
});

test('a new site is one question with the sites and the risk; after a yes the same links are sent again', async () => {
  const { sent, call } = server([refused('watch.site', ['youtube.com', 'instagram.com'])]);
  const check = vi.fn(async () => true);
  await sendLinks(links, { call, check });
  expect(check).toHaveBeenCalledExactlyOnceWith('Play videos from youtube.com and instagram.com?', RISK, 'Yes, play');
  expect(sent.map(s => [s[0], s[1]])).toEqual([
    ['/watch', { ...links, sure: false }],
    ['/watch/sites', { site: 'youtube.com' }],
    ['/watch/sites', { site: 'instagram.com' }],
    ['/watch', { ...links, sure: false }],
  ]);
});

test('many links are asked about with their number, then sent as sure', async () => {
  const urls = Array.from({ length: 21 }, (_, n) => `https://example.org/${n}`);
  const { sent, call } = server([refused('watch.many')]);
  const check = vi.fn(async () => true);
  await sendLinks({ ...links, urls }, { call, check });
  expect(check.mock.calls[0]).toContain('Play 21 videos?');
  expect(sent.at(-1)![1]).toEqual({ ...links, urls, sure: true });
});

test('a no sends nothing more, and another refusal is passed on', async () => {
  const one = server([refused('watch.site', ['youtube.com'])]);
  expect(await sendLinks(links, { call: one.call, check: async () => false })).toBeNull();
  expect(one.sent).toHaveLength(1);
  const two = server([new Refused(400, 'watch.address', 'this is no public address')]);
  await expect(sendLinks(links, { call: two.call, check: async () => true })).rejects.toThrow('no public address');
  // a server that asks the same again is not answered for ever
  const three = server([refused('watch.site', ['youtube.com']), refused('watch.site', ['youtube.com'])]);
  await expect(sendLinks(links, { call: three.call, check: async () => true })).rejects.toThrow();
});

const STATES: WatchStatus[] = ['waiting', 'playing', 'saving', 'done', 'failed', 'stopped'];
test('each state has its word, and Stop is there only while it waits or plays', async () => {
  expect(STATES.map(status => stateOfWatch({ status }).label)).toEqual(['Waiting', 'Playing', 'Saving', 'Done', 'Failed', 'Stopped']);
  expect(STATES.map(actOf)).toEqual(['stop', 'stop', null, 'remove', 'remove', 'remove']);
  expect(STATES.map(status => going([{ status }]))).toEqual([true, true, true, false, false, false]);
  expect(cutOf({ stopped: 'time', most_seconds: 600 })).toBe('Cut at 10 min');
  expect(cutOf({ stopped: 'ended', most_seconds: 600 })).toBeNull();
  const { sent, call } = server();
  for (const status of STATES) await endWatch({ id: status, status }, call);
  expect(sent.map(([path, , method]) => `${method} ${path}`)).toEqual(['POST /watch/waiting/stop', 'POST /watch/playing/stop', 'DELETE /watch/done', 'DELETE /watch/failed', 'DELETE /watch/stopped']);
});

test('signing in asks before a site is new, takes the browser with that page, and gives it back', async () => {
  const { sent, call } = server();
  const check = vi.fn(async () => true);
  expect(await signIn('https://www.youtube.com/', [], { call, check })).toBe(true);
  expect(check).toHaveBeenCalledWith('Sign in to youtube.com?', expect.stringContaining(RISK), 'Yes, sign in');
  expect(sent.map(s => [s[0], s[1]])).toEqual([['/watch/sites', { site: 'youtube.com' }], ['/computer/hand', { to: 'person', show: 'https://www.youtube.com/' }]]);
  expect([useHeld.getState().held, stored.size]).toEqual([true, 1]);
  await giveBack(call);
  expect(sent.at(-1)!.slice(0, 2)).toEqual(['/computer/hand', { to: 'agent' }]);
  expect([useHeld.getState().held, stored.size]).toEqual([false, 0]);
  check.mockClear();
  await signIn('https://youtube.com/', ['youtube.com'], { call, check });
  expect(check).not.toHaveBeenCalled();
  expect(await signIn('https://vimeo.com/', [], { call, check: async () => false })).toBe(false);
  expect(sent.filter(s => s[0] === '/computer/hand')).toHaveLength(3);
});

const draw = (page: ReactNode, data: [unknown[], unknown][]) => {
  const client = new QueryClient();
  for (const [key, value] of data) client.setQueryData(key, value);
  return renderToStaticMarkup(<QueryClientProvider client={client}>{page}</QueryClientProvider>);
};
const me = (role: string): [unknown[], unknown] => [['me'], { role }];

test('switched off: one line, and the two lines of .env for an admin', () => {
  const admin = draw(<Watch />, [[['watch'], { on: false }], me('admin')]);
  expect(admin).toContain('DEZENT_BROWSER=ready');
  expect(admin).toContain('COMPOSE_FILE=compose.yaml:compose.browser.yaml');
  expect(admin).not.toContain('<textarea');
  const user = draw(<Watch />, [[['watch'], { on: false }], me('user')]);
  expect(user).toContain('isn’t set up');
  expect(user).not.toContain('DEZENT_BROWSER');
});

const watched = (status: WatchStatus, more: Partial<Watched> = {}): Watched => ({
  id: status, url: `https://youtu.be/${status}`, site: 'youtube.com', by: 'person', most_seconds: 600, keep: false, status,
  problem: null, seconds: null, stopped: null, item: null, made_at: '2026-12-31T10:00:00Z', ended_at: null, ...more,
});

test('the page lists each video with its state, Stop, and the way to its item; a browser in hand is shown with Done', () => {
  const watches = [watched('waiting'), watched('playing'), watched('done', { item: 'i1' }), watched('failed', { problem: 'the page asked for a captcha' })];
  const data: [unknown[], unknown][] = [[['watch'], { on: true, sites: [{ site: 'youtube.com', agreed_at: '2026-12-01T00:00:00Z' }], watches, most_minutes: 30 }], me('user')];
  const page = draw(<Watch />, [...data, [['computer', null], { running: true, hand: 'agent', shows: false }]]);
  expect(page.match(/aria-label="Stop /g)).toHaveLength(2);
  expect(page).toContain('href="/library/media/i1"');
  expect(page).toContain('the page asked for a captcha');
  expect(page).toContain('Take back youtube.com');
  expect(page).toContain('Forget my sign-ins');
  expect(page).not.toContain('Done, give it back');
  const taken = draw(<Watch />, [...data, [['computer', null], { running: true, hand: 'person', shows: true }]]);
  expect(taken).toContain('Done, give it back');
  expect(taken).toContain('aria-label="The browser’s screen"');
  expect(taken).not.toMatch(/terminal|computer/i);
});

test('a media item whose recording was deleted says so, has no player, and leads to the page', () => {
  const item = {
    id: 'gone', name: 'A talk', kind: 'video', media_type: 'video/webm', bytes: 0, width: null, height: null, seconds: 62, added_at: '2026-12-31T10:00:00Z',
    source: 'browser', source_address: 'https://youtu.be/a', status: 'done', problem: null, progress: 100, attempts: 1, title: null, summary: 'About bread.', tags: [],
    read_with: {}, file: null, thumb: '/library/items/gone/thumb', details: {}, pieces: [{ n: 0, step: 'spoken', what: 'spoken', at_seconds: 5, text: 'flour' }],
  };
  const page = draw(<MediaOne />, [[['media-item', 'gone'], item]]);
  expect(page).toContain('The recording was deleted after reading.');
  expect(page).toContain('href="https://youtu.be/a"');
  expect(page).toContain('Open the page');
  expect(page).not.toMatch(/<video|Download the file|Read again|Go to 0:05/);
  const odd = draw(<MediaOne />, [[['media-item', 'gone'], { ...item, source_address: 'javascript:alert(1)' }]]);
  expect(odd).not.toContain('Open the page');
});
