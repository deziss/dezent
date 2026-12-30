/* The bridges between the agent pages and the Tests pages: a suite of an agent run against its draft in the editor, and the
   "Make a test of this" of a run. */
import { FlaskConicalIcon } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { why } from '@/lib/api';
import type { Doc } from '@/lib/data/specs';
import { problemsOf, startRun, useSuiteRun, useSuites, type SuiteProblem } from '@/lib/data/tests';
import { Button, Menu, Select } from '@/ui';
import { lastWords, NEW, percent } from './logic';
import { ProblemList } from './parts';

/** The suites of one agent, run against the draft on the page beside the version in use. Nothing is saved by a run. */
export function AgentSuites({ name, doc, ready }: { name: string; doc: Doc; ready: boolean }) {
  const suites = useSuites(name);
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState(false);
  const [started, setStarted] = useState<{ id: string; doc: Doc } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<SuiteProblem[]>([]);
  const list = suites.data ?? [];
  const pick = list.some(s => s.id === chosen) ? chosen : (list[0]?.id ?? '');

  const run = async () => {
    setBusy(true);
    setError(null);
    setProblems([]);
    try {
      const run = await startRun(pick, [{}, { spec: doc }]);
      setStarted({ id: run.id, doc });
    } catch (e) {
      setProblems(problemsOf(e));
      setError(why(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Suites of this agent" className="grid gap-3 border-t pt-5">
      <h2 className="text-[12.5px] font-semibold text-quiet">Suites of this agent</h2>
      <p className="max-w-[64ch] text-pretty text-quiet">
        Run a suite against this draft, beside the version in use. Nothing is saved, and you stay on this page.
      </p>
      {suites.data && !list.length && (
        <p className="text-pretty text-quiet">
          No suite tests this agent yet.{' '}
          <Link to="/tests/$name" params={{ name: NEW }} search={{ agent: name }} className="text-accent underline underline-offset-2">Make one</Link>.
        </p>
      )}
      {list.length > 0 && (
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid min-w-0 flex-1 basis-56 gap-1 text-[12.5px] text-quiet">Suite
            <Select name="Suite" value={pick} set={setChosen} className="w-full text-ink" of={list.map(s => [s.id, `${s.name || 'Untitled suite'} · ${s.cases} cases`] as [string, string])} />
          </label>
          <Button look="line" disabled={busy || !ready || !pick} title={ready ? undefined : 'Fix what is marked in Edit first'} onClick={() => void run()}>
            <FlaskConicalIcon /> {busy ? 'Starting…' : 'Run against this draft'}
          </Button>
        </div>
      )}
      {list.length > 0 && !ready && <p className="text-[12.5px] text-quiet">Fix what is marked in Edit first.</p>}
      {started && <Progress run={started.id} old={JSON.stringify(started.doc) !== JSON.stringify(doc)} />}
      <ProblemList list={problems} />
      {error && <p role="alert" className="text-pretty text-bad">{error}</p>}
      {list.length > 0 && <Link to="/tests" search={{ agent: name }} className="w-fit text-[12.5px] text-accent underline underline-offset-2">All suites of this agent</Link>}
    </section>
  );
}

/** How the run goes, beside the draft it is of: leaving the page would lose a draft that isn't saved. */
function Progress({ run: id, old }: { run: string; old: boolean }) {
  const { data: run, error } = useSuiteRun(id);
  if (error) return <p role="alert" className="text-pretty text-bad">{why(error)}</p>;
  if (!run) return null;
  const draft = run.sides[1];
  const word = run.status !== 'done' ? lastWords(run).word
    : draft?.ok ? 'The draft passed' : draft?.ok === false ? 'The draft did not pass' : 'Can’t tell whether the draft passes';
  return (
    <div role="status" className="grid gap-1 rounded-xl border bg-card p-4 text-[13px]">
      <p className="font-medium">{word}{run.status === 'running' && <span className="nums font-normal text-quiet"> · {run.done} of {run.total} done</span>}</p>
      <p className="nums text-quiet">{run.sides.map(s => `${s.label}: ${percent(s.rate)}`).join(' · ')}</p>
      {old && <p className="text-pretty text-warn">You changed the draft since. This is about how it was.</p>}
      <a href={`/tests/runs/${id}`} target="_blank" rel="noreferrer" className="w-fit text-accent underline underline-offset-2">See each answer (opens a new tab)</a>
    </div>
  );
}

/** From a run: a test with its question, as a new suite or added to one of the same agent. Nothing is saved until the page is. */
export function MakeTest({ agent, question }: { agent: string; question: string }) {
  const to = useNavigate();
  const suites = useSuites(agent);
  const choices = [
    { say: 'A new suite', about: 'A suite for this agent, with this question as its first case.', go: () => void to({ to: '/tests/$name', params: { name: NEW }, search: { agent, ask: question } }) },
    ...(suites.data ?? []).map((s, i) => ({
      head: i === 0 ? 'Or add it to a suite' : undefined,
      say: s.name || 'Untitled suite',
      about: `${s.cases} cases`,
      go: () => void to({ to: '/tests/$name', params: { name: s.id }, search: { ask: question } }),
    })),
  ];
  return (
    <Menu align="end" choices={choices}>
      <Button small look="line"><FlaskConicalIcon /> Make a test of this</Button>
    </Menu>
  );
}
