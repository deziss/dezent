import { expect, test } from 'vitest';
import { addressOf, asksFirst, atOf, busy, clock, estimateOf, kindOf, LONGEST_S, MANY, NO_QUERY, queryOf, reasonOf, searchOf, sortFiles, stateOf, wordsOf } from '../src/lib/media';

const file = (name: string, type = '') => ({ name, type });

test('a picture or a video is taken by its type, or by its name when the type says nothing', () => {
  expect(kindOf(file('shot.png', 'image/png'))).toBe('picture');
  expect(kindOf(file('reel.mp4', 'video/mp4'))).toBe('video');
  expect(kindOf(file('reel.MOV', ''))).toBe('video');
  expect(kindOf(file('shot.JPG', 'application/octet-stream'))).toBe('picture');
  expect(kindOf(file('notes.pdf', 'application/pdf'))).toBeNull();
  expect(kindOf(file('.DS_Store', ''))).toBeNull();
  expect(kindOf(file('noext', ''))).toBeNull();
});

test('files that are no picture or video are left out and counted', () => {
  const { takes, left } = sortFiles([file('a.jpg', 'image/jpeg'), file('b.txt', 'text/plain'), file('c.webm', 'video/webm'), file('d.zip', '')]);
  expect(takes.map(t => [t.file.name, t.kind])).toEqual([['a.jpg', 'picture'], ['c.webm', 'video']]);
  expect(left).toBe(2);
});

test('more than twenty files are asked about first, twenty are not', () => {
  expect(MANY).toBe(20);
  expect(asksFirst(20)).toBe(false);
  expect(asksFirst(21)).toBe(true);
});

test('the estimate takes the pictures and each video’s length; a video without a length counts as the longest', () => {
  const takes = [{ kind: 'picture' as const }, { kind: 'video' as const }, { kind: 'picture' as const }, { kind: 'video' as const }];
  expect(estimateOf(takes, [12, null])).toEqual({ pictures: 2, lengths: [12, LONGEST_S] });
  expect(estimateOf([], [])).toEqual({ pictures: 0, lengths: [] });
});

test('times read as the player shows them', () => {
  expect(clock(0)).toBe('0:00');
  expect(clock(12.9)).toBe('0:12');
  expect(clock(62)).toBe('1:02');
  expect(clock(3723)).toBe('1:02:03');
  expect(clock(null)).toBe('');
  expect(clock(Number.NaN)).toBe('');
});

test('a second in the address is a whole number of seconds, or none', () => {
  expect(atOf('12')).toBe(12);
  expect(atOf(12)).toBe(12);
  expect(atOf('12.9')).toBe(12);
  expect(atOf('-3')).toBeUndefined();
  expect(atOf('soon')).toBeUndefined();
  expect(atOf(undefined)).toBeUndefined();
  expect(atOf('')).toBeUndefined();
});

test('the address of an item opens at its second', () => {
  expect(addressOf('abc', 12)).toBe('/library/media/abc?at=12');
  expect(addressOf('abc', 12.7)).toBe('/library/media/abc?at=12');
  expect(addressOf('abc')).toBe('/library/media/abc');
});

test('the filters and the search are read from the address, and written back without the defaults', () => {
  expect(queryOf({})).toEqual(NO_QUERY);
  expect(queryOf({ q: 'dog', kind: 'video', status: 'failed', tag: 'travel' })).toEqual({ q: 'dog', kind: 'video', status: 'failed', tag: 'travel' });
  // a number that is in the address comes back as a number
  expect(queryOf({ tag: 2024 }).tag).toBe('2024');
  // a value that is no kind or state is ignored
  expect(queryOf({ kind: 'audio', status: 'nope' })).toEqual(NO_QUERY);
  expect(searchOf(NO_QUERY)).toEqual({});
  expect(searchOf({ q: 'dog', kind: 'picture', status: 'all', tag: '' })).toEqual({ q: 'dog', kind: 'picture' });
  const back = queryOf(searchOf({ q: 'a b', kind: 'video', status: 'partly', tag: 'x' }));
  expect(back).toEqual({ q: 'a b', kind: 'video', status: 'partly', tag: 'x' });
});

test('a long search is cut, and its words are split for marking', () => {
  expect(queryOf({ q: 'x'.repeat(900) }).q).toHaveLength(500);
  expect(wordsOf('  red   car ')).toEqual(['red', 'car']);
  expect(wordsOf('')).toEqual([]);
});

test('each state says what a person needs to know', () => {
  expect(stateOf({ status: 'waiting', progress: 0 }).label).toBe('Waiting to be read');
  expect(stateOf({ status: 'reading', progress: 42.4 })).toEqual({ label: 'Reading, 42%', tone: 'busy' });
  expect(stateOf({ status: 'done', progress: 100 }).label).toBe('Read');
  expect(stateOf({ status: 'partly', progress: 100 }).label).toBe('Partly read');
  expect(stateOf({ status: 'failed', progress: 10, problem: 'x' })).toEqual({ label: 'Failed', tone: 'bad' });
});

test('the list is read again by itself only while something waits or is read', () => {
  expect(busy(['done', 'failed'])).toBe(false);
  expect(busy(['done', 'reading'])).toBe(true);
  expect(busy(['waiting'])).toBe(true);
  expect(busy([])).toBe(false);
});

test('a refusal says what the server said, and a plain reason when it gave none', () => {
  expect(reasonOf(413, { detail: { code: 'library.quota', reason: 'the library is full: remove something or ask for a bigger quota' } })).toBe(
    'the library is full: remove something or ask for a bigger quota',
  );
  expect(reasonOf(422, null)).toMatch(/picture or a video/);
  expect(reasonOf(413, null)).toBe('This is too big to keep.');
  expect(reasonOf(409, null)).toMatch(/send it again/);
  expect(reasonOf(500, null)).toBe('The server refused it (500).');
});
