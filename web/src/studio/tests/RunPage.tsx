/* One run of a suite: how it goes, what each side scored, the cases side by side, and what each run of a case said. With two
   sides, which cases got better or worse, and whether that is sure or may be chance. Results are never shown by colour alone. */
import { ArrowDownIcon, ArrowUpIcon, CheckIcon, MinusIcon, XIcon } from 'lucide-react';
import { useNavigate } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { why } from '@/lib/api';
import { useDo } from '@/lib/data';
import { type Attempt, stopRun, type SuiteRun, useSuite, useSuiteRun } from '@/lib/data/tests';
import { cn, lasted } from '@/lib/format';
import { Text } from '@/parts/text';
import { Button, Empty, Lines, Page, Section } from '@/ui';
import { FULL, stamp } from '../runs/parts';
import { Tag } from '../agents/parts';
import { CHECK_WORDS, OUTCOME_WORDS, passedOf, percent, RUN_WORDS, verdictOf } from './logic';

export function RunPage({ id }: { id: string }) {
  const to = useNavigate();
  const { data: run, error } = useSuiteRun(id);
  const suite = useSuite(run?.suite ?? '', !!run);
  const back = run ? { say: suite.data?.name || 'The suite', go: () => void to({ to: '/tests/$name', params: { name: run.suite } }) } : { say: 'All tests', go: () => void to({ to: '/tests' }) };
  if (error) return <Page title="Run" back={back}><Empty>{why(error)}</Empty></Page>;
  if (!run) return <Page title="Run" back={back}><Lines /></Page>;
  return <Detail run={run} title={suite.data?.name || 'Test run'} back={back} />;
}

function Detail({ run, title, back }: { run: SuiteRun; title: string; back: { say: string; go: () => void } }) {
  const act = useDo();
  const [open, setOpen] = useState<string | null>(null);
  const running = run.status === 'running';
  return (
    <Page title={title} back={back}>
      <p className="nums -mt-2 text-[12.5px] text-quiet">{RUN_WORDS[run.status]} · started {stamp(run.started_at)}{run.ended_at ? ` · ended ${stamp(run.ended_at)}` : ''}</p>
      {running && (
        <div className="grid gap-2 rounded-xl border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[13.5px]"><span className="nums">{run.done}</span> of <span className="nums">{run.total}</span> done so far.</p>
            <Button small look="line" onClick={() => void act(() => stopRun(run.id), 'Stopping. What is done is kept.')}>Stop</Button>
          </div>
          <div role="progressbar" aria-label="Done so far" aria-valuemin={0} aria-valuemax={run.total} aria-valuenow={run.done} className="h-2 overflow-hidden rounded-full bg-soft">
            <i className="busy block h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${run.total ? (run.done / run.total) * 100 : 0}%` }} />
          </div>
        </div>
      )}
      {run.status === 'failed' && <p role="alert" className="text-pretty text-bad">The run could not finish{run.error ? `: ${run.error}` : '.'}</p>}
      {run.status === 'stopped' && <p className="text-pretty text-quiet">The run was stopped{run.error ? `: ${run.error}` : ''}. What was done is kept below.</p>}

      <Section title="Sides">
        <div className={cn('grid gap-3', run.sides.length > 1 ? 'sm:grid-cols-2' : '')}>
          {run.sides.map((side, i) => {
            const verdict = side.ok === null ? (running ? { word: 'Still running', icon: <MinusIcon />, tone: 'quiet' } : { word: 'Can’t tell', icon: <MinusIcon />, tone: 'quiet' })
              : side.ok ? { word: 'Passed', icon: <CheckIcon />, tone: 'ok' } : { word: 'Not passed', icon: <XIcon />, tone: 'bad' };
            return (
              <section key={i} aria-label={side.label} className="grid gap-3 rounded-xl border bg-card p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-medium">{side.label}</h3>
                  <span className={cn('inline-flex items-center gap-1.5 text-[12.5px]', verdict.tone === 'bad' && 'font-medium text-bad')}>{verdict.icon}{verdict.word}</span>
                </div>
                <dl className="nums grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
                  <dt className="text-quiet">Share that passed</dt><dd>{percent(side.rate)}</dd>
                  <dt className="text-quiet">Runs</dt><dd>{side.passed} passed, {side.failed} failed{side.unknown ? `, ${side.unknown} that say nothing` : ''}</dd>
                  <dt className="text-quiet">Took</dt><dd>{side.seconds === null ? 'Not known yet' : lasted(side.seconds * 1000)}</dd>
                  <dt className="text-quiet">Tokens per run</dt><dd>{side.tokens === null ? 'Not known yet' : FULL.format(side.tokens)}</dd>
                </dl>
              </section>
            );
          })}
        </div>
      </Section>

      <Section title="Cases" n={run.cases.length}>
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full min-w-[28rem] border-collapse text-[13px]">
            <thead>
              <tr className="border-b bg-soft text-left text-[12.5px] text-quiet">
                <th scope="col" className="px-3 py-2 font-medium">Case</th>
                {run.sides.map((side, i) => <th key={i} scope="col" className="px-3 py-2 font-medium">{side.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {run.cases.map(c => {
                const expanded = open === c.id;
                return (
                  <tr key={c.id} className="border-b last:border-0">
                    <th scope="row" className="px-3 py-2 text-left font-normal">
                      <button type="button" aria-expanded={expanded} aria-controls={`case-run-${c.id}`} onClick={() => setOpen(expanded ? null : c.id)}
                        className="grid text-left hover:underline underline-offset-2">
                        <span>{c.about || c.ask[0]}</span>
                        <span className="text-[12px] text-quiet">{c.critical ? 'Must pass every time' : c.id}</span>
                      </button>
                    </th>
                    {c.sides.map((attempts, i) => <td key={i} className="px-3 py-2"><Count attempts={attempts} /></td>)}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {run.cases.map(c => open === c.id && (
          <div key={c.id} id={`case-run-${c.id}`} className="grid gap-4 rounded-xl border bg-card p-4">
            <h3 className="font-medium">{c.about || c.id}</h3>
            <ol className="grid list-decimal gap-1 pl-5 text-[13px]">{c.ask.map((q, n) => <li key={n}>{q}</li>)}</ol>
            {c.sides.map((attempts, i) => (
              <div key={i} className="grid gap-3">
                <h4 className="text-[12.5px] font-semibold text-quiet">{run.sides[i]?.label}</h4>
                {attempts.length === 0 && <p className="text-[13px] text-quiet">Not run yet.</p>}
                {attempts.map(a => <AttemptView key={a.number} attempt={a} />)}
              </div>
            ))}
          </div>
        ))}
      </Section>

      {run.comparison && run.sides.length === 2 && <Compared run={run} />}
    </Page>
  );
}

function Count({ attempts }: { attempts: Attempt[] }) {
  if (!attempts.length) return <span className="text-quiet">Waiting</span>;
  const { passed, of } = passedOf(attempts);
  const Icon = passed === of ? CheckIcon : passed === 0 ? XIcon : MinusIcon;
  return (
    <span className={cn('nums inline-flex items-center gap-1.5 whitespace-nowrap', passed < of && 'font-medium')}>
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {passed} of {of} passed
    </span>
  );
}

const OUTCOME_ICON = { passed: CheckIcon, failed: XIcon, invalid: MinusIcon, skipped: MinusIcon } as const;
function AttemptView({ attempt: a }: { attempt: Attempt }) {
  const Icon = OUTCOME_ICON[a.outcome];
  return (
    <article aria-label={`Run ${a.number}`} className="grid gap-3 rounded-lg bg-soft p-3">
      <header className="flex flex-wrap items-center gap-2 text-[13px]">
        <span className="font-medium">Run {a.number}</span>
        <span className="inline-flex items-center gap-1.5"><Icon className="size-3.5" aria-hidden />{OUTCOME_WORDS[a.outcome]}</span>
        <span className="nums text-quiet">{a.seconds.toFixed(1)} s · {FULL.format(a.tokens)} tokens</span>
      </header>
      {a.why && <p className="text-[13px] text-pretty text-quiet">{a.why}</p>}
      {a.turns.map((t, n) => (
        <div key={n} className="grid gap-1.5">
          <p className="text-[12.5px] text-quiet">Asked: <span className="text-ink">{t.asked}</span></p>
          <div className="answer max-w-[68ch]"><Text>{t.text || 'No answer.'}</Text></div>
        </div>
      ))}
      {a.findings.length > 0 && (
        <div className="grid gap-1.5">
          <p className="text-[12.5px] font-medium">What each check said</p>
          <ul className="grid gap-1.5 text-[13px]">
            {a.findings.map((f, n) => (
              <li key={n} className="grid gap-0.5">
                <span className="flex flex-wrap items-center gap-1.5">
                  {f.ok ? <CheckIcon className="size-3.5" aria-hidden /> : <XIcon className="size-3.5 text-bad" aria-hidden />}
                  <span className={cn(!f.ok && 'font-medium text-bad')}>{CHECK_WORDS(f.ok)}</span>
                  <span className="text-quiet">· {f.check}</span>
                </span>
                {f.said && <span className="pl-5 text-pretty text-quiet">{f.said}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {a.tools.length > 0 && (
        <div className="grid gap-1.5">
          <p className="text-[12.5px] font-medium">Tools used</p>
          <ul className="grid gap-2 text-[13px]">
            {a.tools.map((t, n) => (
              <li key={n} className="grid gap-1 rounded-md bg-card px-3 py-2">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{t.name}</span>
                  {t.failed && <Tag tone="bad">Failed</Tag>}
                  {t.given && <Tag>Given in the case</Tag>}
                </span>
                <code className="text-[12px] break-all text-quiet">{JSON.stringify(t.args)}</code>
                {t.returned && <code className="text-[12px] break-all">{t.returned}</code>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {a.would.length > 0 && (
        <div className="grid gap-1.5">
          <p className="text-[12.5px] font-medium">What it would have done</p>
          <ul className="grid gap-1.5 text-[13px]">
            {a.would.map((w, n) => (
              <li key={n} className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{w.tool}</span>
                <code className="text-[12px] break-all text-quiet">{JSON.stringify(w.args)}</code>
                {w.asks && <Tag tone="warn">Would wait for your yes</Tag>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}

function Compared({ run }: { run: SuiteRun }) {
  const c = run.comparison!;
  const verdict = verdictOf(c);
  const name = (id: string) => run.cases.find(x => x.id === id)?.about || id;
  return (
    <Section title="Compared">
      <div className="grid gap-3 rounded-xl border bg-card p-4">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          <Tag tone={c.sure ? 'write' : 'warn'}>{verdict.head}</Tag>
        </p>
        <p className="text-pretty text-[13.5px]">{verdict.detail}</p>
        <CaseList icon={<ArrowUpIcon />} head="Got better" ids={c.better.map(name)} empty="No case got better." />
        <CaseList icon={<ArrowDownIcon />} head="Got worse" ids={c.worse.map(name)} empty="No case got worse." bad />
      </div>
    </Section>
  );
}

function CaseList({ icon, head, ids, empty, bad }: { icon: ReactNode; head: string; ids: string[]; empty: string; bad?: boolean }) {
  return (
    <div className="grid gap-1.5 text-[13px]">
      <p className={cn('flex items-center gap-1.5 font-medium', bad && 'text-bad')}>{icon}{head}</p>
      {ids.length ? <ul className="list-disc pl-5">{ids.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="text-quiet">{empty}</p>}
    </div>
  );
}
