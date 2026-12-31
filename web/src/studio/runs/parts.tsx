/* The small pieces of the runs page. A result always says its words, the colour only comes with them. */
import { CheckIcon, MinusIcon, XIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Outcome } from '@/lib/data/runs';
import { cn } from '@/lib/format';
import { isPart, kindWords, OUTCOME_WORDS } from './logic';

export const FULL = new Intl.NumberFormat();
export const SHORT = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
/** The currency of the prices is not known here, so no sign is put before a cost. */
export const money = (n: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 }).format(n);
/** A day of the totals, named in UTC: the server counts its days so. */
export const dayName = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** Where the time of a run is, said in the person's own zone. */
export const stamp = (at: string) =>
  new Date(at).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Said on every page of the runs: they are kept for a while, and they are not a bill. */
export const NOT_A_BILL = 'Runs are kept for a limited time. These totals are not a bill: they count the tokens the models reported.';

export function Tile({ name, value, note, className }: { name: string; value: ReactNode; note?: ReactNode; className?: string }) {
  return (
    <div className={cn('grid min-w-0 content-start gap-0.5 bg-card px-3.5 py-3', className)}>
      <dt className="text-[12.5px] text-quiet">{name}</dt>
      <dd className="nums text-xl font-semibold wrap-anywhere">{value}</dd>
      {note && <p className="text-[12.5px] text-pretty text-quiet">{note}</p>}
    </div>
  );
}

const ICON = { ok: CheckIcon, failed: XIcon, cancelled: MinusIcon } as const;
export function Result({ outcome }: { outcome: Outcome }) {
  const Icon = ICON[outcome];
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-[12.5px] whitespace-nowrap', outcome === 'failed' ? 'font-medium text-bad' : 'text-quiet')}>
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {OUTCOME_WORDS[outcome]}
    </span>
  );
}

/** What the tokens were, kind by kind. The parts of input and output stand under them. */
/** Each part under what it is a part of. */
const ORDER = ['in', 'cached', 'stored', 'out', 'reasoning'];
const place = (kind: string) => (ORDER.includes(kind) ? ORDER.indexOf(kind) : ORDER.length);
export function Kinds({ kinds }: { kinds: Record<string, number> }) {
  // the parts of input and output are shown only where there were some
  const shown = Object.entries(kinds).filter(([kind, n]) => !isPart(kind) || n > 0).sort(([a], [b]) => place(a) - place(b));
  if (!shown.length) return <p className="text-[12.5px] text-quiet">No tokens were reported.</p>;
  return (
    <dl className="nums grid grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-[13px]">
      {shown.map(([kind, n]) => (
        <div key={kind} className={cn('contents', isPart(kind) && '*:text-quiet')}>
          <dt className={cn(isPart(kind) && 'pl-4')}>{isPart(kind) ? `of which ${kindWords(kind).toLowerCase()}` : kindWords(kind)}</dt>
          <dd className="text-right">{FULL.format(n)}</dd>
        </div>
      ))}
    </dl>
  );
}
