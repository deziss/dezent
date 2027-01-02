import { expect, test } from 'vitest';
import { withLinks } from '@/lib/library-links';

const at = '/library/media/ccbe2495-92b0-407f-9aae-15135e9e4d9c';
test('an address of the library that is written out becomes a short link, and a link stays as it is', () => {
  expect(withLinks(`Rs 480 (${at}?at=72).`)).toBe(`Rs 480 ([library, 1:12](${at}?at=72)).`);
  expect(withLinks(`Rs 480 (${at})`)).toBe(`Rs 480 ([library](${at}))`);
  expect(withLinks(`[library](${at})`)).toBe(`[library](${at})`);
});
