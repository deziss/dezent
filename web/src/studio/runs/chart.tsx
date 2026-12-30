/* What each day came to, by agent: one column a UTC day, its parts stacked. The readout says the day under the pointer or
   the focus, so no value has to be read off the height; the table under it holds every day. */
import { useState } from 'react';
import './runs.css';
import type { DayTotal } from '@/lib/data/runs';
import { cn } from '@/lib/format';
import { type Bar, OTHER, sumTotals } from './logic';
import { dayName, FULL, money, SHORT } from './parts';

export type Metric = 'tokens' | 'cost';
const slot = (agent: string, n: number) => (agent === OTHER ? 'runs-other' : `runs-s${n + 1}`);

export function Chart({ bars, series, metric, rows }: { bars: Bar[]; series: string[]; metric: Metric; rows: DayTotal[] }) {
  const [at, setAt] = useState<number>();
  const most = Math.max(1, ...bars.map(b => b.total));
  const shown = bars[at ?? bars.length - 1];
  const fmt = (n: number) => (metric === 'tokens' ? FULL.format(n) : money(n));
  const readout = (b: Bar) =>
    b.parts.filter(p => p.value > 0).map(p => `${p.agent} ${fmt(p.value)}`).join(' · ') || 'No runs';
  const unpriced = (b: Bar) => (metric === 'cost' && b.unpriced ? `, ${b.unpriced} without a price` : '');
  return (
    <div className="runs-chart grid min-w-0 gap-2">
      <p className="nums min-h-5 text-[12.5px] text-quiet" aria-live="polite">
        <b className="font-medium text-ink">{dayName(shown.day)}</b>: {fmt(shown.total)} {metric === 'tokens' ? 'tokens' : ''}{unpriced(shown)}
        {series.length > 1 && <span className="block text-pretty">{readout(shown)}</span>}
      </p>
      <div className="flex h-40 items-end gap-0.5 border-b" onPointerLeave={() => setAt(undefined)}>
        {bars.map((b, n) => (
          <button key={b.day} type="button" aria-label={`${dayName(b.day)}: ${fmt(b.total)}${unpriced(b)}. ${readout(b)}`}
            onPointerEnter={() => setAt(n)} onFocus={() => setAt(n)} onBlur={() => setAt(undefined)}
            className="flex h-full min-w-0 flex-1 flex-col-reverse gap-0.5 rounded-sm focus-visible:outline-2 focus-visible:outline-accent">
            {b.parts.map((p, i) => {
              if (!p.value) return null;
              const top = b.parts.slice(i + 1).every(q => !q.value);
              return <i key={p.agent} className={cn('block w-full', slot(p.agent, series.indexOf(p.agent)), top && 'rounded-t-[3px]', n === at ? 'opacity-100' : 'opacity-85')} style={{ height: `${(p.value / most) * 100}%`, minHeight: 2 }} />;
            })}
          </button>
        ))}
      </div>
      <p className="nums flex justify-between text-[12.5px] text-quiet"><span>{dayName(bars[0].day)}</span><span>{dayName(bars[bars.length - 1].day)}</span></p>
      {series.length > 1 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px]">
          {series.map((agent, i) => (
            <li key={agent} className="flex items-center gap-1.5"><i className={cn('size-2.5 rounded-sm', slot(agent, i))} aria-hidden />{agent}</li>
          ))}
        </ul>
      )}
      <details className="text-[12.5px]">
        <summary className="cursor-pointer text-quiet hover:text-ink">Each day as a table</summary>
        <DayTable bars={bars} rows={rows} metric={metric} />
      </details>
    </div>
  );
}

/** Each day of the chart in words: the table that stands for the bars. */
function DayTable({ bars, rows, metric }: { bars: Bar[]; rows: DayTotal[]; metric: Metric }) {
  return (
    <div className="mt-2 overflow-x-auto">
      <table className="nums w-full text-left text-[13px]">
        <thead className="text-[12.5px] text-quiet">
          <tr><th className="py-1.5 font-medium">Day (UTC)</th><th className="py-1.5 text-right font-medium">Runs</th><th className="py-1.5 text-right font-medium">Tokens</th><th className="py-1.5 text-right font-medium">Cost</th></tr>
        </thead>
        <tbody>
          {[...bars].reverse().map(b => {
            const day = sumTotals(rows.filter(r => r.day === b.day));
            return (
              <tr key={b.day} className="border-t">
                <td className="py-1.5">{dayName(b.day)}</td>
                <td className="py-1.5 text-right">{day.runs}</td>
                <td className="py-1.5 text-right">{SHORT.format(day.tokens)}</td>
                <td className="py-1.5 text-right">{day.cost === null ? (day.runs ? 'No price' : '') : `${money(day.cost)}${day.unpriced ? ` (${day.unpriced} unpriced)` : ''}`}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {metric === 'cost' && <p className="pt-2 text-[12.5px] text-quiet">Cost counts only the runs that have a price.</p>}
    </div>
  );
}
