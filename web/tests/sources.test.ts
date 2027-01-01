import { expect, test } from 'vitest';
import { countsLine, estimateLine, lookedLine, sourceSay, takenIn, type Source } from '../src/lib/sources';

const source = (over: Partial<Source> = {}): Source => ({
  id: 's1', app: 'dezent-files', folder: 'Pictures', on: true, problem: null, last_looked_at: null, added_at: '2026-12-01T10:00:00Z',
  counts: { taken: 0, already: 0, refused: 0, last_refused: null }, ...over,
});

test('the counts say what was taken, what was there already, and what was refused', () => {
  expect(countsLine({ taken: 12, already: 3, refused: 1, last_refused: 'too big' })).toBe('12 taken, 3 already there, 1 refused');
});

test('a source that was never looked at says so; one that was says when', () => {
  expect(lookedLine(source())).toBe('not looked at yet');
  expect(lookedLine(source({ last_looked_at: '2026-12-01T10:05:00Z' }))).toMatch(/^last look /);
});

test('a row says its app, whether it is on, and its counts', () => {
  expect(sourceSay(source({ on: false }))).toBe('dezent-files · off · 0 taken, 0 already there, 0 refused · not looked at yet');
});

test('a folder is taken for one app only: the same name elsewhere is a new source', () => {
  const list = [source()];
  expect(takenIn(list, 'dezent-files', 'Pictures')).toBe(true);
  expect(takenIn(list, 'dezent-files', 'Downloads')).toBe(false);
  expect(takenIn(list, 'other', 'Pictures')).toBe(false);
});

test('the question before taking says how many files, and the requests for pictures, and that videos depend on length', () => {
  expect(estimateLine({ pictures: 2, videos: 1, capped: false, requests: 7, note: '' }))
    .toBe('2 pictures and 1 video. Reading the pictures takes at most 7 model requests. Each video takes more, depending on its length.');
  expect(estimateLine({ pictures: 0, videos: 3, capped: true, requests: 0, note: '' }))
    .toBe('0 pictures and 3 videos at least (the folder is large). Each video takes more, depending on its length.');
  expect(estimateLine({ pictures: 0, videos: 0, capped: false, requests: 0, note: '' })).toBe('No pictures or videos are in this folder yet.');
});
