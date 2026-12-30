/* Small pieces of the Tests pages: the problems of a suite or run, in words, at their place. */
import type { SuiteProblem } from '@/lib/data/tests';

export function ProblemList({ list }: { list: SuiteProblem[] }) {
  if (!list.length) return null;
  return (
    <ul role="alert" className="grid gap-1 text-[13px] text-pretty text-bad">
      {list.map((p, i) => <li key={i}>{p.message.replace(/\.?$/, '.')}</li>)}
    </ul>
  );
}

/** Whether two documents are the same, as they are sent: the order of their keys is the one they were made in. */
export const sameDoc = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
