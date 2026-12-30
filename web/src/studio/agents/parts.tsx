/* Small pieces of the agent pages: tags, the problems of a draft, and the mark of a tool that writes. */
import { PencilLineIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Problem } from '@/lib/data/specs';
import { cn } from '@/lib/format';

/** Amber is for what needs a person, red for what failed; the blue of the accent marks what can be done or changes things. */
const TONES = {
  plain: 'bg-soft text-quiet',
  warn: 'bg-warn-soft text-warn',
  bad: 'bg-bad/10 text-bad',
  write: 'bg-accent-soft text-accent',
};
export function Tag({ tone = 'plain', children, className }: { tone?: keyof typeof TONES; children: ReactNode; className?: string }) {
  return <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] leading-5 whitespace-nowrap', TONES[tone], className)}>{children}</span>;
}

/** A tool that changes something outside the agent, so that it is said before it is used. */
export const Writes = () => (
  <Tag tone="write"><PencilLineIcon className="size-3" aria-hidden />Changes things</Tag>
);

/** What is wrong with a draft, in words. `where`: the field it is at, when it is shown there. */
export function Problems({ list, className }: { list: Problem[]; className?: string }) {
  if (!list.length) return null;
  return (
    <ul role="alert" className={cn('grid gap-1 text-[13px] text-pretty text-bad', className)}>
      {list.map((p, i) => (
        <li key={i}>{p.message.replace(/\.?$/, '.')}{p.fix ? <span className="text-quiet"> {p.fix.replace(/\.?$/, '.')}</span> : null}</li>
      ))}
    </ul>
  );
}
