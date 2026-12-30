/* One case of a suite: its questions, what it expects, the tool results it is given, its date and whether it must pass every time.
   A case opens to its form; a closed one only says what it is. */
import { PlusIcon, XIcon } from 'lucide-react';
import { useState } from 'react';
import { useAgentParts } from '@/lib/data/specs';
import { type Case, type SuiteProblem, useToolNames } from '@/lib/data/tests';
import { cn } from '@/lib/format';
import { Button, Field, Icon, OnOff, Select } from '@/ui';
import { Tag } from '../agents/parts';
import { Expectations, Questions } from './Expect';
import { kindsSet, problemsAt } from './logic';
import { ProblemList } from './parts';

interface Props {
  index: number;
  item: Case;
  set: (item: Case) => void;
  remove: () => void;
  open: boolean;
  toggle: () => void;
  /** All the problems of the suite; the ones of this case are found by its index. */
  problems: SuiteProblem[];
}

export function CaseCard({ index, item, set, remove, open, toggle, problems }: Props) {
  const mine = (part: 'id' | 'ask' | 'about' | 'today' | 'critical' | 'results' | 'other') => problemsAt(problems, { scope: 'case', index, part });
  const shown = item.ask.find(q => q.trim()) ?? 'No question yet';
  const expects = kindsSet(item.expect).length;
  const bad = problems.some(p => p.where.startsWith(`cases[${index}]`));
  return (
    <li className={cn('rounded-xl border bg-card', bad && 'border-bad/40')} aria-label={`Case ${index + 1}`}>
      <div className="flex items-center gap-2 p-2">
        <button type="button" aria-expanded={open} aria-controls={`case-${index}`} onClick={toggle}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-soft">
          <span className="nums w-6 shrink-0 text-[12.5px] text-quiet">{index + 1}</span>
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="truncate text-[13.5px]">{item.about?.trim() || shown}</span>
            <span className="flex flex-wrap items-center gap-x-2 text-[12px] text-quiet">
              <span>{item.ask.length === 1 ? '1 question' : `${item.ask.length} questions`}</span>
              <span>· {expects === 1 ? '1 expectation' : `${expects} expectations`}</span>
              {item.critical && <Tag tone="warn">Must pass every time</Tag>}
              {bad && <Tag tone="bad">Needs a look</Tag>}
            </span>
          </span>
        </button>
        <Icon name={`Take away case ${index + 1}`} onClick={remove}><XIcon /></Icon>
      </div>
      <div id={`case-${index}`} hidden={!open} className="grid gap-5 border-t px-4 py-4">
        <ProblemList list={[...mine('id'), ...mine('other')]} />
        <section className="grid gap-2" aria-label="Questions">
          <h3 className="text-[12.5px] font-semibold text-quiet">Questions</h3>
          <Questions rows={item.ask} set={ask => set({ ...item, ask })} problems={mine('ask')} />
        </section>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-1.5 text-[13px] font-medium">Name of this case (optional)
            <Field value={item.about ?? ''} placeholder="Stalls with no insurance" className="font-normal" maxLength={200}
              onChange={e => set({ ...item, about: e.target.value })} aria-describedby={`case-${index}-about`} />
            <span id={`case-${index}-about`} className="text-[12.5px] font-normal text-quiet">Shown in the results, instead of the question.</span>
            <ProblemList list={mine('about')} />
          </label>
          <label className="grid gap-1.5 text-[13px] font-medium">The date it is asked on (optional)
            <Field type="date" value={item.today ?? ''} className="font-normal"
              onChange={e => set({ ...item, today: e.target.value || undefined })} />
            <ProblemList list={mine('today')} />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <OnOff name={`Must pass every time: case ${index + 1}`} on={!!item.critical} set={critical => set({ ...item, critical: critical || undefined })} />
          <span className="text-[13px]">Must pass every time</span>
          <ProblemList list={mine('critical')} />
        </div>
        <section className="grid gap-2" aria-label="What to expect">
          <h3 className="text-[12.5px] font-semibold text-quiet">What to expect</h3>
          <Expectations index={index} expect={item.expect} problems={problems} set={expect => set({ ...item, expect })} />
        </section>
        <section className="grid gap-2" aria-label="Tool results">
          <h3 className="text-[12.5px] font-semibold text-quiet">Tool results in this case</h3>
          <p className="text-[12.5px] text-pretty text-quiet">What a tool gives in this case instead of really being called. Nothing is changed by it.</p>
          <Results item={item} set={set} problems={mine('results')} />
        </section>
      </div>
    </li>
  );
}

/** A tool and what it gives. Text is given as it is; anything else is written as JSON, and is left out until it reads as JSON. */
interface Row {
  tool: string;
  text: string;
  format: 'text' | 'json';
}
const valueOf = (row: Row): unknown => {
  if (row.format === 'text') return row.text;
  try {
    return JSON.parse(row.text) as unknown;
  } catch {
    return undefined;
  }
};
const rowsOf = (results: Record<string, unknown> | undefined): Row[] =>
  Object.entries(results ?? {}).map(([tool, value]) => (typeof value === 'string'
    ? { tool, text: value, format: 'text' }
    : { tool, text: JSON.stringify(value ?? null, null, 2), format: 'json' }));

function Results({ item, set, problems }: { item: Case; set: (item: Case) => void; problems: SuiteProblem[] }) {
  const names = useToolNames(useAgentParts().data);
  // the rows are kept here, so that text that is not JSON yet stays as it is typed
  const [rows, setRows] = useState<Row[]>(() => rowsOf(item.results));
  const update = (next: Row[]) => {
    setRows(next);
    const results: Record<string, unknown> = {};
    for (const row of next) {
      const value = valueOf(row);
      if (row.tool.trim() && value !== undefined) results[row.tool] = value;
    }
    set({ ...item, results: Object.keys(results).length ? results : undefined });
  };
  return (
    <div className="grid gap-3">
      {rows.map((row, i) => (
        <div key={i} className="grid gap-2 rounded-lg bg-soft p-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid min-w-0 flex-1 gap-1 text-[12.5px] text-quiet">The tool
              <Select name="The tool" value={row.tool} className="w-full text-ink"
                set={tool => update(rows.map((r, n) => (n === i ? { ...r, tool } : r)))}
                of={[['', 'Choose a tool'], ...[...new Set([row.tool, ...names].filter(Boolean))].map(n => [n, n] as [string, string])]} />
            </label>
            <label className="grid gap-1 text-[12.5px] text-quiet">Written as
              <Select name="Written as" value={row.format} of={[['json', 'JSON'], ['text', 'Text']]}
                set={v => update(rows.map((r, n) => (n === i ? { ...r, format: v === 'text' ? 'text' : 'json' } : r)))} />
            </label>
            <Icon name={`Take away the result of ${row.tool || 'this tool'}`} onClick={() => update(rows.filter((_, n) => n !== i))}><XIcon /></Icon>
          </div>
          <label className="grid gap-1 text-[12.5px] text-quiet">What it gives
            <textarea aria-label={`What ${row.tool || 'the tool'} gives`} rows={3} spellCheck={false} value={row.text}
              aria-invalid={row.format === 'json' && valueOf(row) === undefined}
              onChange={e => update(rows.map((r, n) => (n === i ? { ...r, text: e.target.value } : r)))}
              className="w-full resize-y rounded-lg border bg-card px-3.5 py-2.5 font-mono text-[12.5px] text-ink focus:border-accent focus:outline-none" />
          </label>
          {row.format === 'json' && valueOf(row) === undefined && <p className="text-[12.5px] text-bad">This is not complete JSON yet. It is kept once it reads as JSON.</p>}
        </div>
      ))}
      <ProblemList list={problems} />
      <div><Button small look="line" onClick={() => setRows([...rows, { tool: '', text: '', format: 'text' }])}><PlusIcon /> Add a tool result</Button></div>
    </div>
  );
}
