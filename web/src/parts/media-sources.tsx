/* From your computer: folders of the person's own computer whose pictures and videos are taken into the library, by the
Files app. Each source is on or off; nothing is taken before the person has seen how many files there are. */
import { Link } from '@tanstack/react-router';
import { FolderOpenIcon, PlusIcon, RefreshCwIcon, Trash2Icon } from 'lucide-react';
import { toast } from 'sonner';
import { useState } from 'react';
import { why } from '@/lib/api';
import { addSource, estimateSource, lookSource, removeSource, switchSource, useDo, useSources } from '@/lib/data';
import { countsLine, estimateLine, lookedLine, SWITCH_HELP, takenIn, type Estimate, type Offer, type Source } from '@/lib/sources';
import { Button, Empty, Large, Lines, OnOff, Row, Section, Select, Sure } from '@/ui';

type Act = ReturnType<typeof useDo>;

export function FromComputer() {
  const list = useSources();
  const act = useDo();
  const [adding, setAdding] = useState(false);
  if (list.error) return <Section title="From your computer"><Empty>{why(list.error)}</Empty></Section>;
  if (!list.data) return <Section title="From your computer"><Lines n={2} /></Section>;
  const { apps, sources } = list.data;
  return (
    <Section
      title="From your computer"
      n={sources.length || undefined}
      end={apps.length ? <Button small look="line" onClick={() => setAdding(true)}><PlusIcon /> Add a folder</Button> : undefined}
    >
      {!apps.length ? (
        <Empty>No Files app is connected. Connect Files on a computer under <Link to="/apps" className="underline underline-offset-2">Apps</Link>, then come back here.</Empty>
      ) : sources.length ? (
        <ul>{sources.map(s => <SourceRow key={s.id} s={s} act={act} />)}</ul>
      ) : (
        <p className="text-[12.5px] text-quiet">No folder is taken from a computer yet. Add one, and its pictures and videos come into the library.</p>
      )}
      {adding && <AddFolder apps={apps} taken={sources} close={() => setAdding(false)} />}
    </Section>
  );
}

function SourceRow({ s, act }: { s: Source; act: Act }) {
  return (
    <Row
      icon={<FolderOpenIcon />}
      title={s.folder}
      say={`${s.app} · ${s.on ? 'on' : 'off'} · ${countsLine(s.counts)} · ${lookedLine(s)}`}
      end={
        <>
          <OnOff name={`Take pictures and videos from ${s.folder}`} on={s.on} set={on => void act(() => switchSource(s.id, on), on ? 'Taking from it.' : 'Stopped.')} />
          <Button small look="quiet" disabled={!s.on} onClick={() => void act(() => lookSource(s.id), 'Looking soon.')}><RefreshCwIcon /> Look now</Button>
          <Sure name={`Remove ${s.folder}`} icon={<Trash2Icon />} say="Remove?" go={() => void act(() => removeSource(s.id), 'Removed. Its items stay in the library.')} />
        </>
      }
      under={
        s.problem ? <p className="text-[12.5px] text-pretty text-bad">{s.problem}</p>
          : s.counts.last_refused ? <p className="text-[12.5px] text-pretty text-quiet">Last refused: {s.counts.last_refused}</p>
          : undefined
      }
    />
  );
}

/** Pick a connected Files app and one of its folders; the folder is counted, then the person says yes. */
function AddFolder({ apps, taken, close }: { apps: Offer[]; taken: Source[]; close: () => void }) {
  const act = useDo();
  const [name, setName] = useState(apps[0].app);
  const [pick, setPick] = useState<{ folder: string; est: Estimate | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const offer = apps.find(a => a.app === name) ?? apps[0];

  const choose = async (folder: string) => {
    setPick({ folder, est: null });
    try {
      const est = await estimateSource(offer.app, folder);
      setPick({ folder, est });
    } catch (e) {
      toast.error(why(e));
      setPick(null);
    }
  };
  const take = async () => {
    if (!pick) return;
    setBusy(true);
    const done = await act(() => addSource(offer.app, pick.folder), 'Taking from it.');
    setBusy(false);
    if (done) close();
  };

  return (
    <Large name="Add a folder from your computer" close={close}>
      <div className="grid content-start gap-4 overflow-y-auto p-5 text-pretty">
        {apps.length > 1 && <Select name="Files app" of={apps.map((a): [string, string] => [a.app, a.app])} value={name} set={setName} className="w-auto" />}
        {!offer.reachable ? (
          <p className="text-quiet">{offer.problem ?? 'The computer can’t be reached right now. Try again later.'}</p>
        ) : !offer.folders.length ? (
          <p className="text-quiet">The Files app offers no folder.</p>
        ) : (
          <ul className="grid gap-2">
            {offer.folders.map(f => {
              const added = takenIn(taken, offer.app, f.name);
              return (
                <li key={f.name} className="flex flex-wrap items-center gap-3 border-b pb-2 last:border-0">
                  <span className="min-w-0 flex-1 font-medium wrap-anywhere">{f.name}</span>
                  {added ? <span className="text-[12.5px] text-quiet">Added</span>
                    : f.send_media ? <Button small onClick={() => void choose(f.name)} disabled={!!pick}>Choose</Button>
                    : <span className="text-[12.5px] text-quiet">Off on the computer</span>}
                  {!added && !f.send_media && <p className="basis-full text-[12.5px] text-quiet">{SWITCH_HELP}</p>}
                </li>
              );
            })}
          </ul>
        )}
        {pick && (
          <div className="grid gap-3 rounded-xl border bg-card p-4">
            <p className="font-medium wrap-anywhere">{pick.folder}</p>
            <p>{pick.est ? estimateLine(pick.est) : 'Counting the files…'}</p>
            {pick.est?.note && <p className="text-[12.5px] text-quiet">{pick.est.note}</p>}
            <p className="text-[12.5px] text-quiet">Nothing is taken before you say yes. The folder is looked at every 5 minutes after that.</p>
            <div className="flex justify-end gap-2">
              <Button onClick={() => setPick(null)}>Cancel</Button>
              <Button look="solid" disabled={!pick.est || pick.est.pictures + pick.est.videos === 0 || busy} onClick={() => void take()}>Take them</Button>
            </div>
          </div>
        )}
      </div>
    </Large>
  );
}
