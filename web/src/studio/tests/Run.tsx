/* The runs of one suite: start one against the version in use, a saved version, or two side by side, and the runs it had. */
import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Refused, why } from '@/lib/api';
import { useVersions } from '@/lib/data/specs';
import { startRun, useSuiteRuns, type Suite } from '@/lib/data/tests';
import { when } from '@/lib/format';
import { Button, Empty, Lines, Row, Section, Select } from '@/ui';
import { type Choice, choiceWords, lastWords, percent, RUN_WORDS, sidesOf } from './logic';
import { Tag } from '../agents/parts';

interface Props {
  suite: Suite;
  /** Unsaved changes: a run uses the suite as it is saved. */
  dirty: boolean;
}

export function RunSection({ suite, dirty }: Props) {
  const to = useNavigate();
  const versions = useVersions(suite.agent, !!suite.agent);
  const runs = useSuiteRuns(suite.id);
  const [mode, setMode] = useState<'one' | 'two'>('one');
  const [first, setFirst] = useState<Choice>('live');
  const [second, setSecond] = useState<Choice>('live');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = versions.data ?? [];
  const options: [string, string][] = [['live', 'The version in use'], ...list.map(v => [`v${v.version}`, choiceWords(`v${v.version}`, list)] as [string, string])];
  const running = (runs.data ?? []).find(r => r.status === 'running');
  const same = mode === 'two' && first === second;
  const note = dirty ? 'Save first, so that the run uses the suite as it is saved.'
    : running ? 'A run is going on. It is listed below.'
    : same ? 'Choose two different versions to compare.' : null;

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const run = await startRun(suite.id, sidesOf(mode === 'one' ? [first] : [first, second]));
      void to({ to: '/tests/runs/$run', params: { run: run.id } });
    } catch (e) {
      setError(e instanceof Refused && e.code === 'test.busy' ? 'This suite is running already. Its run is listed below.' : why(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Run it">
      <div className="grid gap-4 rounded-xl border bg-card p-4">
        <p className="text-[13px] text-pretty text-quiet">
          Asks each case of this suite of the agent, and checks the answers. Nothing is changed by a run: anything the agent would change is only noted.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-[12.5px] text-quiet">Against
            <Select name="Against" value={mode} set={v => setMode(v === 'two' ? 'two' : 'one')} className="min-w-44"
              of={[['one', 'One version'], ['two', 'Two versions side by side']]} />
          </label>
          <label className="grid gap-1 text-[12.5px] text-quiet">{mode === 'one' ? 'Version' : 'First version'}
            <Select name={mode === 'one' ? 'Version' : 'First version'} value={first} set={v => setFirst(v as Choice)} of={options} className="min-w-44" />
          </label>
          {mode === 'two' && (
            <label className="grid gap-1 text-[12.5px] text-quiet">Second version
              <Select name="Second version" value={second} set={v => setSecond(v as Choice)} of={options} className="min-w-44" />
            </label>
          )}
          <Button look="solid" disabled={busy || !!note} onClick={() => void start()}>{busy ? 'Starting…' : 'Run it'}</Button>
        </div>
        {note && <p className="text-[12.5px] text-pretty text-quiet">{note}</p>}
        {error && <p role="alert" className="text-[13px] text-pretty text-bad">{error}</p>}
      </div>
      <div className="grid gap-2">
        <h3 className="text-[12.5px] font-semibold text-quiet">Past runs</h3>
        {runs.error && <Empty>{why(runs.error)}</Empty>}
        {!runs.data && !runs.error && <Lines n={2} />}
        {runs.data && !runs.data.length && <p className="text-[13px] text-quiet">No run yet.</p>}
        <ul>
          {(runs.data ?? []).map(r => {
            const result = lastWords(r);
            return (
              <Row key={r.id}
                title={<span className="font-medium">{RUN_WORDS[r.status]}</span>}
                say={`${when(r.started_at)} · ${r.sides.map(s => `${s.label}: ${percent(s.rate)} passed`).join(' · ')}`}
                end={<Tag tone={result.tone === 'bad' ? 'bad' : 'plain'}>{result.word}</Tag>}
                go={() => void to({ to: '/tests/runs/$run', params: { run: r.id } })} />
            );
          })}
        </ul>
      </div>
    </Section>
  );
}
