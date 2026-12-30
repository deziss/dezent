/* How an agent is told apart at a glance: four bars, whose lengths and places come from its name. */
export const ROWS = 4;
/** The width the bars stand in. */
export const WIDE = 18;
export interface Bar {
  x: number;
  width: number;
}
export interface Signature {
  bars: Bar[];
  /** The one bar that has a colour, and shows how the agent is. */
  lead: number;
}

const hash = (text: string) => {
  let h = [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
};
const LENGTHS = [5, 9, 13, WIDE];

/** The same name always has the same signature. `piece`: one of many of the same agent differs in its coloured bar. */
export function signatureOf(name: string, piece?: string): Signature {
  const h = hash(name);
  const bars = Array.from({ length: ROWS }, (_, n) => {
    const bits = h >>> (n * 4);
    const width = LENGTHS[bits & 3];
    return { x: ((WIDE - width) * ((bits >>> 2) % 3)) / 2, width };
  });
  return { bars, lead: (piece === undefined ? h >>> 20 : hash(piece)) % ROWS };
}
