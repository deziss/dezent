import { expect, test } from 'vitest';
import { ROWS, signatureOf, WIDE } from '../src/lib/signature';

test('a name always gives the same signature, which stays inside its square', () => {
  expect(signatureOf('planner')).toEqual(signatureOf('planner'));
  for (let i = 0; i < 300; i++) {
    const { bars, lead } = signatureOf(`agent ${i}`);
    expect(bars.length).toBe(ROWS);
    expect(lead).toBeLessThan(ROWS);
    for (const b of bars) expect(b.x >= 0 && b.x + b.width <= WIDE).toBe(true);
  }
});

test('few names share a signature, and pieces of one agent keep its bars', () => {
  const all = new Set(Array.from({ length: 100 }, (_, i) => JSON.stringify(signatureOf(`agent ${i}`))));
  expect(all.size).toBeGreaterThan(90);
  expect(signatureOf('reader', 'page 1').bars).toEqual(signatureOf('reader', 'page 2').bars);
});
