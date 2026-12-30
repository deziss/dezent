/* One run: what was asked and answered, how it ended, what the checks said, what it cost, and its steps. Nobody is named
   as the one who asked: the server does not say it. */
import { Link, useNavigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { Refused, why } from '@/lib/api';
import { type RunDetail, type Step, useRun } from '@/lib/data';
import { cn, lasted } from '@/lib/format';
import { Text } from '@/parts/text';
import { Empty, Lines, Page, Section } from '@/ui';
import { MakeTest } from '@/studio/tests/AgentTests';
import { OUTCOME_WORDS, shares, tokensOf } from './logic';
import { FULL, Kinds, money, Result, stamp } from './parts';

const KIND = { model: 'Model call', tool: 'Tool', check: 'Check', agent: 'Agent' } as const;

export function One({ id }: { id: string }) {
  const navigate = useNavigate();
  const { data: run, error } = useRun(id);
  const back = { say: 'All runs', go: () => void navigate({ to: '/runs' }) };
  if (error instanceof Refused && error.status === 404) {
    return <Page title="Run" back={back}><Empty>There is no run with this id. Runs are kept for a limited time, so it may have gone.</Empty></Page>;
  }
  if (error) return <Page title="Run" back={back}><Empty>{why(error)}</Empty></Page>;
  if (!run) return <Page title="Run" back={back}><Lines /></Page>;
  return (
    <Page title="Run" back={back} buttons={!run.private && run.question.trim() && <MakeTest agent={run.agent} question={run.question} />}>
      <p className="nums -mt-2 text-[12.5px] text-quiet">{run.code} · {stamp(run.created_at)}</p>
      <Summary run={run} />
      <Section title="Question">
        {run.private ? <Private /> : <Words text={run.question} />}
      </Section>
      <Section title="Answer">
        {run.private ? <Private /> : run.text
          ? <div className="answer max-w-[68ch]"><Text>{run.text}</Text></div>
          : <p className="text-quiet">No answer was kept: the run did not end with one.</p>}
      </Section>
      <Checks run={run} />
      <Section title="Tokens">
        <Kinds kinds={run.tokens} />
        <p className="text-[12.5px] text-quiet">{FULL.format(tokensOf(run.tokens))} in all.</p>
      </Section>
      <Section title="Steps" n={run.steps.length}>
        <Steps steps={run.steps} />
      </Section>
    </Page>
  );
}

const Private = () => <p className="text-pretty text-quiet">This run was in a private chat, so its text is not shown here.</p>;
const Words = ({ text }: { text: string }) =>
  text ? <p className="max-w-[68ch] whitespace-pre-line text-pretty">{text}</p> : <p className="text-quiet">No question was kept.</p>;

function Summary({ run }: { run: RunDetail }) {
  const row = (name: string, value: ReactNode) => (
    <div className="contents"><dt className="text-quiet">{name}</dt><dd className="min-w-0 wrap-anywhere">{value}</dd></div>
  );
  return (
    <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-[13px] sm:grid-cols-[8rem_minmax(0,1fr)]">
      {row('Agent', <Link to={`/agents/${encodeURIComponent(run.agent)}`} className="text-accent underline underline-offset-2">{run.agent}</Link>)}
      {row('Result', <Result outcome={run.outcome} />)}
      {run.error && row('Error', <span className="text-bad">{run.error}</span>)}
      {row('Took', lasted(run.seconds * 1000))}
      {row('Cost', run.cost === null
        ? <span className="text-quiet">No price for its model, so no cost. Its tokens are counted below.</span>
        : money(run.cost))}
      {row('Tokens', FULL.format(tokensOf(run.tokens)))}
    </dl>
  );
}

/** The flags and the drafts a check sent back. A private chat's flags are left out, as its answer is. */
function Checks({ run }: { run: RunDetail }) {
  const none = !run.flags.length && !run.sent_back.length;
  return (
    <Section title="What the checks said">
      {none ? <p className="text-quiet">No check said anything about it{run.private ? ' (the flags of a private chat are not shown)' : ''}.</p> : (
        <ul className="grid gap-2 text-[13px]">
          {run.sent_back.map((name, n) => <li key={`s-${n}`} className="rounded-lg border bg-card px-3 py-2"><b className="font-medium">Sent a draft back</b>: {name}</li>)}
          {run.flags.map((flag, n) => <li key={`f-${n}`} className="rounded-lg border bg-card px-3 py-2 text-pretty">{flag}</li>)}
        </ul>
      )}
    </Section>
  );
}

/** Each step as a bar of its duration, in the order it was recorded. The steps have no start, so no clock is drawn. */
function Steps({ steps }: { steps: Step[] }) {
  if (!steps.length) return <p className="text-quiet">No steps were kept.</p>;
  const share = shares(steps.map(s => s.ms));
  return (
    <div className="grid gap-2">
      <p className="text-[12.5px] text-pretty text-quiet">Each bar is how long a step took, against the longest one. They are listed in the order they were recorded; they carry no start times, so they are not placed on a clock.</p>
      <ol className="grid gap-px overflow-hidden rounded-lg border bg-line">
        {steps.map((s, n) => (
          <li key={n} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 bg-card px-3 py-2 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_6rem]">
            <span className="grid min-w-0">
              <span className="truncate text-[13px]">{s.name}</span>
              <span className="truncate text-[12px] text-quiet">{KIND[s.kind]} · {s.agent}{s.problems?.length ? ` · sent back by ${s.problems.join(', ')}` : ''}</span>
            </span>
            <span className={cn('nums text-right text-[12.5px] whitespace-nowrap', s.outcome === 'ok' ? 'text-quiet' : 'font-medium text-bad')}>
              {s.ms.toLocaleString()} ms{s.outcome !== 'ok' && ` · ${OUTCOME_WORDS[s.outcome as keyof typeof OUTCOME_WORDS] ?? s.outcome}`}
            </span>
            <span className="relative col-span-2 h-2 rounded-full bg-soft sm:col-span-1" aria-hidden>
              <i className={cn('absolute inset-y-0 left-0 rounded-full', s.outcome === 'ok' ? 'bg-accent' : 'bg-bad')} style={{ width: `${share[n] * 100}%`, minWidth: share[n] ? 3 : 0 }} />
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
