/* The versions of an agent: who saved what and when, two of them side by side, and bringing an earlier one back. Bringing back
   is a change, so it is marked, and it is kept as a new version rather than rewriting the history. */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { why } from '@/lib/api';
import { useDo } from '@/lib/data';
import { compareVersions, rollBack, useVersions, type One, type Version } from '@/lib/data/specs';
import { when } from '@/lib/format';
import { Button, Empty, Lines, Select } from '@/ui';
import { describeChange } from './draft';
import { useWho } from './who';
import { Tag } from './parts';

interface Props {
  name: string;
  saved: One | null;
  dirty: boolean;
}

export function History({ name, saved, dirty }: Props) {
  const { data, error } = useVersions(name, !!saved);
  if (!saved) return <Empty>No versions yet. The first save makes version 1.</Empty>;
  if (error) return <Empty>{why(error)}</Empty>;
  if (!data) return <Lines />;
  return (
    <div className="grid gap-6">
      <Versions name={name} list={data} inUse={saved.in_use ?? 0} dirty={dirty} />
      {data.length > 1 && <Compare name={name} list={data} />}
    </div>
  );
}

function Versions({ name, list, inUse, dirty }: { name: string; list: Version[]; inUse: number; dirty: boolean }) {
  const act = useDo();
  const who = useWho();
  if (!list.length) {
    return <Empty>The versions of this agent are in the database, and this server keeps none. Its file is the only version.</Empty>;
  }
  return (
    <section aria-label="Versions" className="grid gap-1">
      <h2 className="text-[12.5px] font-semibold text-quiet">Versions</h2>
      <ul>
        {list.map(v => (
          <li key={v.version} className="grid gap-1.5 border-b py-3 last:border-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="nums font-medium">{v.version === 0 ? 'The file' : `Version ${v.version}`}</span>
              {v.in_use && <Tag tone="write">In use</Tag>}
              {v.restores !== null && <Tag>Brings back version {v.restores}</Tag>}
              {v.unreadable && <Tag tone="bad">This server can’t read it</Tag>}
            </div>
            <p className="text-[12.5px] text-quiet">
              {who(v.created_by)}, {when(v.created_at)}
            </p>
            {v.note && <p className="text-[13px] text-pretty">“{v.note}”</p>}
            {v.version !== inUse && !v.unreadable && (
              <div>
                <Button small look="line" disabled={dirty} title={dirty ? 'Save or discard your changes first' : undefined}
                  onClick={() => void act(() => rollBack(name, v.version, inUse, `back to version ${v.version}`), `Version ${v.version} is in use again, as a new version.`)}>
                  Use this one again
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      <p className="text-[12.5px] text-quiet">Using one again makes a new version with its settings. Nothing is lost from the history.</p>
    </section>
  );
}

/** Two versions, and what is different between them. */
function Compare({ name, list }: { name: string; list: Version[] }) {
  const numbers = list.map(v => v.version);
  const [before, setBefore] = useState(numbers[1] ?? numbers[0]);
  const [after, setAfter] = useState(numbers[0]);
  const same = before === after;
  const found = useQuery({
    queryKey: ['compare', name, before, after], enabled: !same,
    queryFn: async () => (await compareVersions(name, before, after)).changes,
  });
  const label = (v: number) => (v === 0 ? 'The file' : `Version ${v}`);
  const options = numbers.map(v => [String(v), label(v)] as [string, string]);
  return (
    <section aria-label="Compare versions" className="grid gap-3">
      <h2 className="text-[12.5px] font-semibold text-quiet">Compare</h2>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-[12.5px] text-quiet">From
          <Select name="From version" value={String(before)} set={v => setBefore(Number(v))} of={options} className="min-w-40" />
        </label>
        <label className="grid gap-1 text-[12.5px] text-quiet">To
          <Select name="To version" value={String(after)} set={v => setAfter(Number(v))} of={options} className="min-w-40" />
        </label>
      </div>
      {same && <p className="text-quiet">Choose two different versions.</p>}
      {!same && !found.data && !found.error && <Lines n={2} />}
      {found.error && <p className="text-bad">{why(found.error)}</p>}
      {found.data && found.data.length === 0 && <p className="text-quiet">These two versions are the same.</p>}
      {found.data && found.data.length > 0 && (
        <ul className="grid gap-2">
          {found.data.map((c, i) => {
            const d = describeChange(c);
            return (
              <li key={i} className="grid gap-1 rounded-lg bg-soft px-3 py-2 text-[13px]">
                <span className="font-medium">{d.field}</span>
                <span className="grid gap-0.5 text-pretty">
                  <span className="text-quiet line-through decoration-quiet/50">{d.before}</span>
                  <span>{d.after}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
