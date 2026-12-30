/* What one case expects: only what is set is shown, and "Add an expectation" brings in another. Each kind has its own small editor. */
import { PlusIcon, XIcon } from 'lucide-react';
import type { Expect, SuiteProblem } from '@/lib/data/tests';
import { Area, Button, Field, Icon, Menu, OnOff, Select } from '@/ui';
import { addKind, KINDS, kindsSet, problemsAt, removeKind, rowText, type Kind } from './logic';
import { ProblemList } from './parts';

interface Props {
  /** The case's position in the suite; its problems are found by it. */
  index: number;
  expect: Expect;
  set: (expect: Expect) => void;
  problems: SuiteProblem[];
}

export function Expectations({ index, expect, set, problems }: Props) {
  const have = kindsSet(expect);
  const left = KINDS.filter(k => !have.includes(k.id));
  const here = (kind: Kind | null) => problemsAt(problems, { scope: 'case', index, part: 'expect', kind });
  return (
    <div className="grid gap-3">
      {have.length === 0 && <p className="text-[13px] text-quiet">Nothing is expected yet. Add at least one expectation, so that the case can pass or fail.</p>}
      <ProblemList list={here(null)} />
      {have.map(kind => {
        const info = KINDS.find(k => k.id === kind)!;
        return (
          <section key={kind} aria-label={info.say} className="grid gap-2 rounded-lg border bg-card p-3">
            <div className="flex items-start justify-between gap-2">
              <h4 className="text-[13px] font-medium">{info.say}</h4>
              <Icon name={`Take away: ${info.say}`} onClick={() => set(removeKind(expect, kind))}><XIcon /></Icon>
            </div>
            <p className="text-[12.5px] text-pretty text-quiet">{info.about}</p>
            <Editor kind={kind} expect={expect} set={set} />
            <ProblemList list={here(kind)} />
          </section>
        );
      })}
      {left.length > 0 && (
        <div>
          <Menu align="start" choices={left.map(k => ({ say: k.say, about: k.about, go: () => set(addKind(expect, k.id)) }))}>
            <Button small look="line"><PlusIcon /> Add an expectation</Button>
          </Menu>
        </div>
      )}
    </div>
  );
}

function Editor({ kind, expect, set }: { kind: Kind; expect: Expect; set: (expect: Expect) => void }) {
  switch (kind) {
    case 'contains':
      return (
        <Words name="Words the answer must say" rows={(expect.contains ?? []).map(rowText)} add="Add a word"
          placeholder="e.g. refund, or repay" set={rows => set({ ...expect, contains: rows })} />
      );
    case 'excludes':
      return <Words name="Words it may not say" rows={expect.excludes ?? []} add="Add a word" placeholder="e.g. I cannot" set={rows => set({ ...expect, excludes: rows })} />;
    case 'judge':
      return <Words name="Statement" rows={expect.judge ?? []} add="Add a statement" placeholder="e.g. The answer is polite" set={rows => set({ ...expect, judge: rows })} />;
    case 'list':
      return (
        <div className="grid gap-2">
          <Words name="Name" rows={expect.list?.items ?? []} add="Add a name" placeholder="e.g. Copper Kettle" set={items => set({ ...expect, list: { items, ordered: expect.list?.ordered } })} />
          <div className="flex items-center gap-2 text-[13px]">
            <OnOff name="The names come in this order" on={!!expect.list?.ordered} set={ordered => set({ ...expect, list: { items: expect.list?.items ?? [], ordered } })} />
            <span>The names come in this order</span>
          </div>
        </div>
      );
    case 'asks':
      return (
        <Select name="Asks first" value={expect.asks === false ? 'no' : 'yes'} set={v => set({ ...expect, asks: v === 'yes' })}
          of={[['yes', 'It asks the person something first'], ['no', 'It does not ask first']]} />
      );
    case 'flagged':
      return (
        <Select name="Flagged" value={expect.flagged === false ? 'no' : 'yes'} set={v => set({ ...expect, flagged: v === 'yes' })}
          of={[['yes', 'It is flagged as not fully checked'], ['no', 'It is not flagged']]} />
      );
    case 'approval':
      return (
        <div className="grid gap-2">
          <Words name="Tool that waits for a yes" rows={expect.approval ?? []} add="Add a tool" placeholder="e.g. send_mail" set={rows => set({ ...expect, approval: rows })} />
          {(expect.approval ?? []).length === 0 && <p className="text-[12.5px] text-quiet">No tool is listed, so no tool may want to wait for a yes.</p>}
        </div>
      );
    case 'figures':
      return <Figures rows={expect.figures ?? []} set={figures => set({ ...expect, figures })} />;
    case 'tools':
      return (
        <div className="grid gap-4">
          <Words name="Agent it must use" rows={expect.path?.members ?? []} add="Add an agent" placeholder="e.g. orders" set={members => set({ ...expect, path: { ...expect.path, members } })} />
          <Words name="Tool it must use" rows={expect.path?.tools ?? []} add="Add a tool" placeholder="e.g. find_order" set={tools => set({ ...expect, path: { ...expect.path, tools } })} />
          <Words name="Tool it must never use" rows={expect.path?.never ?? []} add="Add a tool" placeholder="e.g. refund" set={never => set({ ...expect, path: { ...expect.path, never } })} />
        </div>
      );
    case 'limits':
      return (
        <div className="grid gap-3 sm:grid-cols-3">
          {([['max_model_calls', 'Most model calls'], ['max_tool_calls', 'Most tool calls'], ['max_seconds', 'Most seconds']] as const).map(([key, label]) => (
            <label key={key} className="grid gap-1 text-[12.5px] text-quiet">{label}
              <Field type="number" min={0} inputMode="numeric" value={expect.path?.[key] ?? ''} className="text-ink"
                onChange={e => set({ ...expect, path: { ...expect.path, [key]: e.target.value.trim() === '' ? undefined : Number(e.target.value) } })} />
            </label>
          ))}
        </div>
      );
  }
}

/** A list of words, one to a line. Empty lines are left out when the case is saved. */
export function Words({ name, rows, set, placeholder, add }: { name: string; rows: string[]; set: (rows: string[]) => void; placeholder?: string; add: string }) {
  return (
    <div className="grid gap-2">
      <span className="text-[12.5px] text-quiet">{name}</span>
      {rows.map((row, i) => (
        <div key={i} className="flex items-center gap-2">
          <Field aria-label={`${name} ${i + 1}`} value={row} placeholder={placeholder} className="text-ink"
            onChange={e => set(rows.map((r, n) => (n === i ? e.target.value : r)))} />
          <Icon name={`Take away ${row.trim() || `line ${i + 1}`}`} onClick={() => set(rows.filter((_, n) => n !== i))}><XIcon /></Icon>
        </div>
      ))}
      <div><Button small look="line" onClick={() => set([...rows, ''])}><PlusIcon /> {add}</Button></div>
    </div>
  );
}

/** The figures of the answer: each one is a number, with how far off it may be and whether the model may write it itself. */
function Figures({ rows, set }: { rows: NonNullable<Expect['figures']>; set: (rows: NonNullable<Expect['figures']>) => void }) {
  const patch = (i: number, to: Partial<NonNullable<Expect['figures']>[number]>) => set(rows.map((r, n) => (n === i ? { ...r, ...to } : r)));
  return (
    <div className="grid gap-3">
      {rows.map((f, i) => (
        // the field keeps what is typed ("1." on the way to 1.5), so taking a figure away must make the others anew
        <div key={`${rows.length}-${i}`} className="grid gap-2 rounded-lg bg-soft p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <label className="grid gap-1 text-[12.5px] text-quiet">The figure
            <Field type="number" step="any" aria-label={`Figure ${i + 1}`} inputMode="decimal" defaultValue={Number.isFinite(f.value) ? f.value : ''} className="text-ink"
              onChange={e => patch(i, { value: e.target.value === '' ? Number.NaN : e.target.valueAsNumber })} />
          </label>
          <label className="grid gap-1 text-[12.5px] text-quiet">How far off it may be
            <Field aria-label={`How far off figure ${i + 1} may be`} placeholder="e.g. 5, or 1%" value={f.within === undefined ? '' : String(f.within)} className="text-ink"
              onChange={e => {
                const t = e.target.value.trim();
                patch(i, { within: t === '' ? undefined : /^\d+(\.\d+)?$/.test(t) ? Number(t) : t });
              }} />
          </label>
          <div className="flex items-center justify-between gap-2 sm:justify-end">
            <label className="flex items-center gap-2 text-[12.5px] text-quiet">
              <input type="checkbox" className="size-4 accent-accent" checked={!!f.typed} onChange={e => patch(i, { typed: e.target.checked })} />
              The model may write it itself
            </label>
            <Icon name={`Take away figure ${i + 1}`} onClick={() => set(rows.filter((_, n) => n !== i))}><XIcon /></Icon>
          </div>
        </div>
      ))}
      <div><Button small look="line" onClick={() => set([...rows, { value: Number.NaN }])}><PlusIcon /> Add a figure</Button></div>
    </div>
  );
}

/** For the list of a case's `Area`s: the questions are kept in the order they are asked. */
export const Questions = ({ rows, set, problems }: { rows: string[]; set: (rows: string[]) => void; problems: SuiteProblem[] }) => (
  <div className="grid gap-2">
    {rows.map((row, i) => (
      <div key={i} className="flex items-start gap-2">
        <Area aria-label={`Question ${i + 1}`} rows={2} value={row} placeholder={i === 0 ? 'Which stalls have no insurance yet?' : 'And then…'} className="text-ink"
          onChange={e => set(rows.map((r, n) => (n === i ? e.target.value : r)))} />
        {rows.length > 1 && <Icon name={`Take away question ${i + 1}`} className="mt-1" onClick={() => set(rows.filter((_, n) => n !== i))}><XIcon /></Icon>}
      </div>
    ))}
    <ProblemList list={problems} />
    {rows.length < 10 && <div><Button small look="line" onClick={() => set([...rows, ''])}><PlusIcon /> Add a follow-up question</Button></div>}
    <p className="text-[12.5px] text-quiet">The questions are asked in one chat, in this order.</p>
  </div>
);
