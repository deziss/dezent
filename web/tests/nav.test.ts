import { expect, test, vi } from 'vitest';

vi.mock('@tanstack/react-router', () => ({ createBrowserHistory: () => ({ location: { pathname: '/', search: '' }, subscribe: () => {} }) }));
const { addressOf, next, PATHS, placeOf } = await import('../src/lib/nav');

test('every place has an address that leads back to it', () => {
  const none = { chat: null, panel: null, settings: null };
  for (const page of Object.keys(PATHS)) expect(placeOf(addressOf({ ...none, page }))).toEqual({ ...none, page });
  const chat = { ...none, page: 'chat', chat: 'a/b 1', panel: 'board' };
  const [path, search] = addressOf(chat).split('?');
  expect(path).toBe('/chat/a%2Fb%201');
  expect(placeOf(path, `?${search}`)).toEqual(chat);
  expect(placeOf('/settings/people')).toEqual({ ...none, page: 'settings', settings: 'people' });
  expect(placeOf('/')).toEqual({ ...none, page: 'chat' });
});

test('a panel stays with its chat, and goes when one leaves it', () => {
  const at = placeOf('/chat/one', '?panel=board');
  expect(addressOf(next(at, { panel: 'activity' }))).toBe('/chat/one?panel=activity');
  expect(addressOf(next(at, { page: 'jobs' }))).toBe('/jobs');
  expect(addressOf(next(at, { settings: 'accounts' }))).toBe('/settings/accounts');
  expect(addressOf(next(placeOf('/jobs'), { chat: 'two' }))).toBe('/chat/two');
  expect(addressOf(next(at, { page: 'chat', chat: null, panel: null }))).toBe('/');
});
