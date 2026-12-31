/* The runs: what they came to over the chosen days, then the runs themselves, newest first. The filters are in the
   address, so a view can be sent on, and Back goes to the view before. */
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { why } from '@/lib/api';
import { useAgents, useRunTotals, useRunList, type DayTotal, type RunRow } from '@/lib/data';
import { cn, count, lasted } from '@/lib/format';
import { Button, Empty, Lines, Page, Pills, Section, Select } from '@/ui';
import { Chart, type Metric } from './chart';
import { bars, byAgent, daysOf, filtersOf, type Filters, OUTCOME_WORDS, RESULTS, searchOf, SPANS, sinceOf, sumTotals, tokensOf } from './logic';
import { FULL, money, NOT_A_BILL, Result, stamp, Tile } from './parts';

export function List() {
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const f = filtersOf(search);
  const now = new Date();
  // the window starts at midnight UTC, so this text stays the same for the whole day
  const since = sinceOf(f.span, now).toISOString();
  const agent = f.agent || undefined;
  const outcome = f.result === 'all' ? undefined : f.result;
  const { data: agents } = useAgents();
  const totals = useRunTotals(since, agent);
  const runs = useRunList({ since, agent, outcome });
  const set = (to: Partial<Filters>) => void navigate({ to: '/runs', search: searchOf({ ...f, ...to }) });

  return (
    <Page title="Runs">
      <div className="flex flex-wrap items-center gap-2">
        <Pills name="Time" of={SPANS} value={f.span} go={span => set({ span: span as Filters['span'] })} />
        <Select name="Agent" className="h-9 max-w-52" value={f.agent} set={v => set({ agent: v })}
          of={[['', 'Every agent'], ...(agents ?? []).map(a => [a.name, a.label || a.name] as [string, string]), ...(f.agent && !agents?.some(a => a.name === f.agent) ? [[f.agent, f.agent] as [string, string]] : [])]} />
        <Select name="Result" value={f.result} set={v => set({ result: v as Filters['result'] })} of={RESULTS} />
      </div>
      {totals.error ? <Empty>{why(totals.error)}</Empty> : !totals.data ? <Lines /> : (
        <Totals rows={totals.data} days={daysOf(f.span, now)} result={f.result} />
      )}
      <Section title="Runs">
        <RunList state={runs} empty={!!totals.data && sumTotals(totals.data).runs === 0} clear={() => set({ result: 'all' })} />
      </Section>
    </Page>
  );
}

function Totals({ rows, days, result }: { rows: DayTotal[]; days: string[]; result: Filters['result'] }) {
  const sum = sumTotals(rows);
  const agents = byAgent(rows);
  const hasPrice = sum.cost !== null;
  const [asked, setAsked] = useState<Metric>('tokens');
  const metric: Metric = hasPrice ? asked : 'tokens';
  const chart = useMemo(() => bars(rows, days, metric), [rows, days, metric]);
  return (
    <Section title="Totals">
      {!sum.runs ? (
        <p className="border-y py-6 text-center text-quiet">No run in these days.</p>
      ) : (
        <>
          <dl className={cn('grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-line', hasPrice ? 'sm:grid-cols-4' : 'sm:grid-cols-3')}>
            <Tile name="Runs" value={FULL.format(sum.runs)} note={`${sum.failed} failed · ${sum.cancelled} cancelled`} />
            <Tile name="Failed" value={FULL.format(sum.failed)} note={sum.runs ? `${Math.round((sum.failed / sum.runs) * 100)} % of the runs` : undefined} />
            <Tile name="Tokens" value={FULL.format(sum.tokens)} note="input and output" className={hasPrice ? undefined : 'max-sm:col-span-2'} />
            {hasPrice && (
              <Tile name="Cost" value={money(sum.cost!)} note={sum.unpriced ? `${sum.unpriced} of ${sum.runs} runs have no price; their cost is not in this` : `all ${sum.runs} runs have a price`} />
            )}
          </dl>
          {!hasPrice && (
            <p className="text-pretty text-[12.5px] text-quiet">
              No cost is shown: none of these runs has a price. Set prices per model under <code className="text-ink">models</code> in <code className="text-ink">studio/keystone.yaml</code> (<code className="text-ink">price</code>, per million tokens).
            </p>
          )}
          {hasPrice && (
            <Pills name="What the chart shows" of={[['tokens', 'Tokens'], ['cost', 'Cost']]} value={metric} go={m => setAsked(m as Metric)} />
          )}
          <Chart bars={chart.bars} series={chart.series} metric={metric} rows={rows} />
          <AgentTable rows={agents} hasPrice={hasPrice} />
          <p className="text-[12.5px] text-quiet text-pretty">
            {NOT_A_BILL} Days are UTC.{result !== 'all' && ` These totals count every result; “${OUTCOME_WORDS[result]}” filters only the list below.`}
          </p>
        </>
      )}
    </Section>
  );
}

function AgentTable({ rows, hasPrice }: { rows: ReturnType<typeof byAgent>; hasPrice: boolean }) {
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <table className="nums w-full text-left text-[13px]">
        <thead className="text-[12.5px] text-quiet">
          <tr className="border-b">
            <th className="px-3 py-2 font-medium">Agent</th><th className="px-3 py-2 text-right font-medium">Runs</th>
            <th className="px-3 py-2 text-right font-medium">Failed</th><th className="px-3 py-2 text-right font-medium">Tokens</th>
            {hasPrice && <th className="px-3 py-2 text-right font-medium">Cost</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map(a => (
            <tr key={a.agent} className="border-b last:border-0">
              <td className="px-3 py-2"><Link to={`/agents/${encodeURIComponent(a.agent)}`} className="text-accent underline underline-offset-2">{a.agent}</Link></td>
              <td className="px-3 py-2 text-right">{a.runs}</td>
              <td className="px-3 py-2 text-right">{a.failed}</td>
              <td className="px-3 py-2 text-right">{FULL.format(a.tokens)}</td>
              {hasPrice && <td className="px-3 py-2 text-right">{a.cost === null ? <span className="text-quiet">No price</span> : `${money(a.cost)}${a.unpriced ? ` (${a.unpriced} unpriced)` : ''}`}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Runs = ReturnType<typeof useRunList>;
/** The runs, a page at a time. Each run is listed once, even when a page is read again. */
function RunList({ state, empty, clear }: { state: Runs; empty: boolean; clear: () => void }) {
  if (state.error) return <Empty>{why(state.error)}</Empty>;
  if (!state.data) return <Lines />;
  const seen = new Set<string>();
  const list: RunRow[] = state.data.pages.flatMap(p => p.runs).filter(r => (seen.has(r.run_id) ? false : (seen.add(r.run_id), true)));
  if (empty) return <Empty>No run in these days yet. {NOT_A_BILL}</Empty>;
  if (!list.length) return <Empty>No run matches these filters. <Button className="mt-4" onClick={clear}>Show every result</Button></Empty>;
  return (
    <div className="grid gap-3">
      <ul className="rounded-lg border bg-card px-3">
        {list.map(r => <RunLine key={r.run_id} run={r} />)}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3 text-[12.5px] text-quiet">
        <span className="nums">{count(list.length, 'run')} shown</span>
        {state.hasNextPage
          ? <Button small disabled={state.isFetchingNextPage} onClick={() => void state.fetchNextPage()}>{state.isFetchingNextPage ? 'Loading…' : 'Load more'}</Button>
          : <span>All of them are here.</span>}
      </div>
    </div>
  );
}

function RunLine({ run: r }: { run: RunRow }) {
  const tokens = tokensOf(r.tokens);
  return (
    <li className="border-b last:border-0">
      <Link to={`/runs/${encodeURIComponent(r.run_id)}`} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 py-3 hover:text-accent sm:grid-cols-[minmax(0,1fr)_7rem_6rem_6rem_6rem] sm:items-center">
        <span className="grid min-w-0">
          <span className="truncate font-medium">{r.private ? 'From a private chat' : r.question || 'No question kept'}</span>
          <span className="truncate text-[12.5px] text-quiet">{r.agent} · {stamp(r.created_at)}</span>
        </span>
        <span><Result outcome={r.outcome} /></span>
        <span className="nums text-right text-[12.5px] text-quiet max-sm:col-span-2 max-sm:text-left">{FULL.format(tokens)} tokens</span>
        <span className="nums text-right text-[12.5px] max-sm:hidden">{r.cost === null ? <span className="text-quiet">No price</span> : money(r.cost)}</span>
        <span className="nums text-right text-[12.5px] text-quiet max-sm:hidden">{lasted(r.seconds * 1000)}</span>
      </Link>
    </li>
  );
}
