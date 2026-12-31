/* One suite: its name, what it is about, the agent it tests, how often each case runs, the share that must pass, and whether it
   is required. Its cases come under it, then the runs of it. Saving, a newer version and deleting work as the agent editor's do. */
import { PlusIcon, Trash2Icon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { toast } from 'sonner';
import { Refused, why } from '@/lib/api';
import { client, useAgents, useDo } from '@/lib/data';
import { problemsOf, removeSuite, saveSuite, useSuite, type Suite, type SuiteDoc, type SuiteProblem } from '@/lib/data/tests';
import { Area, Button, Empty, Field, Lines, OnOff, Page, Select, Sure } from '@/ui';
import { LeaveNotice, Notice, useLeaving } from '@/studio/notice';
import { CaseCard } from './Case';
import { blankCase, blankSuite, cleanSuite, docOf, NEW, newCaseId, problemsAt, rateOf, shareOf } from './logic';
import { ProblemList, sameDoc } from './parts';
import { RunSection } from './Run';

interface Props {
  id: string;
  /** Asked of a new suite: the agent it tests, and a question to start with. */
  agent?: string;
  ask?: string;
}

export function SuitePage({ id, agent = '', ask }: Props) {
  const to = useNavigate();
  const saved = useSuite(id, id !== NEW);
  if (id === NEW) return <SuiteEditor id={null} saved={null} agent={agent} ask={ask} />;
  if (saved.error) return <Page title="Suite" back={{ say: 'All tests', go: () => void to({ to: '/tests' }) }}><Empty>{why(saved.error)}</Empty></Page>;
  if (!saved.data) return <Page title="Suite"><Lines /></Page>;
  return <SuiteEditor key={id} id={id} saved={saved.data} agent={agent} ask={ask} />;
}

interface EditorProps {
  id: string | null;
  saved: Suite | null;
  agent: string;
  ask?: string;
}

function SuiteEditor({ id, saved, agent, ask }: EditorProps) {
  const to = useNavigate();
  const agents = useAgents();
  // what is saved is the base; a question asked from a run is added to the draft and is not saved yet
  const baseDoc: SuiteDoc = saved ? docOf(saved) : blankSuite(agent);
  const [base, setBase] = useState({ version: saved?.version ?? 0, doc: baseDoc });
  const [draft, setDraft] = useState<SuiteDoc>(() => {
    if (!ask) return baseDoc;
    // a new suite starts with the question as its one case; a saved one gets it as one more
    if (!saved) return { ...baseDoc, cases: [blankCase('case-1', ask)] };
    return { ...baseDoc, cases: [...baseDoc.cases, blankCase(newCaseId(baseDoc.cases.map(c => c.id)), ask)] };
  });
  const [open, setOpen] = useState<number | null>(!saved ? 0 : ask ? saved.cases.length : null);
  // the forms of the cases keep half-written text; when cases come from elsewhere or move up, they are made anew
  const [made, setMade] = useState(0);
  const [problems, setProblems] = useState<SuiteProblem[]>([]);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);

  const dirty = !sameDoc(draft, base.doc);
  const leaving = useLeaving(dirty);
  const newer = dirty && saved && saved.version !== base.version ? saved : null;
  const latest = useRef(draft);
  useEffect(() => {
    latest.current = draft;
  });

  // A saved version that nobody is editing against is taken over at once; with text of one's own it waits for the person.
  useEffect(() => {
    if (!saved || saved.version === base.version || dirty) return;
    setBase({ version: saved.version, doc: docOf(saved) });
    setDraft(docOf(saved));
    setMade(n => n + 1);
    setConflict(false);
  }, [saved, base.version, dirty]);

  const change = (next: SuiteDoc) => {
    setDraft(next);
    setProblems([]);
  };
  const at = (field: string) => problemsAt(problems, { scope: 'suite', field });

  const save = async () => {
    setSaving(true);
    const sent = draft;
    try {
      const fresh = await saveSuite(id, cleanSuite(sent), base.version);
      setBase({ version: fresh.version, doc: docOf(fresh) });
      if (sameDoc(latest.current, sent)) setDraft(docOf(fresh));
      setProblems([]);
      setConflict(false);
      toast(`Saved. This is version ${fresh.version}.`);
      if (!id) void to({ to: '/tests/$name', params: { name: fresh.id }, replace: true, ignoreBlocker: true });
    } catch (e) {
      if (e instanceof Refused && e.status === 409) {
        setConflict(true);
        void client.invalidateQueries({ queryKey: ['test', id] });
        toast.error('Somebody saved this suite while you were editing. Your text is still here.');
      } else if (e instanceof Refused && e.status === 422) {
        const list = problemsOf(e);
        setProblems(list);
        toast.error(list.length ? 'Fix what is marked.' : why(e));
      } else toast.error(why(e));
    } finally {
      setSaving(false);
    }
  };

  const loadNewer = () => {
    if (!newer) return;
    setBase({ version: newer.version, doc: docOf(newer) });
    setDraft(docOf(newer));
    setMade(n => n + 1);
    setConflict(false);
  };
  const keepMine = () => {
    if (!newer) return;
    setBase({ version: newer.version, doc: docOf(newer) });
    setConflict(false);
    toast('Your text will replace the newer version when you save.');
  };

  const ids = draft.cases.map(c => c.id);
  const cases = problemsAt(problems, { scope: 'suite', field: 'cases' });
  const agentList = agents.data ?? [];
  const agentIn = agentList.some(a => a.name === draft.agent) || !draft.agent ? agentList : [...agentList, { name: draft.agent, label: draft.agent, description: '' }];

  return (
    <Page title={draft.name.trim() || 'New suite'} back={{ say: 'All tests', go: () => void to({ to: '/tests' }) }}>
      <header className="grid gap-3">
        {saved && <p className="text-[12.5px] text-quiet">Version {base.version} · {saved.mine ? 'changed by you' : 'changed by somebody else'}</p>}
        <LeaveNotice leaving={leaving} />
        {newer && (
          <Notice tone="warn">
            <span className="grid gap-2">
              <span>Somebody saved version {newer.version} of this suite after you opened it. Your text is still here.</span>
              <span className="flex flex-wrap gap-2">
                <Button small look="line" onClick={loadNewer}>Load the newer one</Button>
                <Button small look="line" onClick={keepMine}>Keep my text and save over it</Button>
              </span>
            </span>
          </Notice>
        )}
        {conflict && !newer && <Notice tone="warn">Somebody saved this suite meanwhile. Save again once you have looked at it.</Notice>}
        <ProblemList list={problemsAt(problems, { scope: 'suite', field: '' })} />
        <div className="sticky top-0 z-10 -mx-1 flex flex-wrap items-center justify-end gap-2 bg-ground/95 py-2 backdrop-blur max-sm:static max-sm:bg-transparent">
          {dirty && <Button look="quiet" small onClick={() => {
            change(base.doc);
            setMade(n => n + 1);
          }}>Discard changes</Button>}
          <Button look="solid" disabled={!dirty || saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</Button>
          {dirty && <p className="w-full text-right text-[12.5px] text-quiet">{saved ? 'Not saved yet.' : 'A new suite, not saved yet.'}</p>}
        </div>
      </header>

      <section aria-label="About the suite" className="grid gap-4">
        <label className="grid gap-1.5 text-[13px] font-medium">Name
          <Field value={draft.name} placeholder="Stall questions" className="font-normal" maxLength={120}
            aria-invalid={at('name').length > 0} onChange={e => change({ ...draft, name: e.target.value })} />
          <ProblemList list={at('name')} />
        </label>
        <label className="grid gap-1.5 text-[13px] font-medium">About (optional)
          <Area rows={2} value={draft.about} placeholder="Checks the questions people ask at the stalls." className="font-normal" maxLength={2000}
            onChange={e => change({ ...draft, about: e.target.value })} />
          <ProblemList list={at('about')} />
        </label>
        <div className="grid gap-1.5 text-[13px] font-medium">
          <span>Agent it tests</span>
          <Select name="Agent it tests" value={draft.agent} set={agent => change({ ...draft, agent })} className="w-full font-normal"
            of={[['', 'Choose an agent'], ...agentIn.map(a => [a.name, a.label === a.name ? a.name : `${a.label} (${a.name})`] as [string, string])]} />
          <ProblemList list={at('agent')} />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="grid content-start gap-1.5 text-[13px] font-medium">Times each case runs
            <Field type="number" min={1} max={10} inputMode="numeric" value={draft.runs} className="font-normal"
              aria-invalid={at('runs').length > 0} onChange={e => change({ ...draft, runs: Number(e.target.value) })} />
            <span className="text-[12.5px] font-normal text-quiet">From 1 to 10.</span>
            <ProblemList list={at('runs')} />
          </label>
          <label className="grid content-start gap-1.5 text-[13px] font-medium">Share that must pass
            <span className="flex items-center gap-2">
              <Field type="number" min={0} max={100} inputMode="numeric" value={shareOf(draft.pass_rate)} className="font-normal"
                aria-invalid={at('pass_rate').length > 0} onChange={e => change({ ...draft, pass_rate: rateOf(Number(e.target.value)) })} />
              <span className="text-quiet">%</span>
            </span>
            <ProblemList list={at('pass_rate')} />
          </label>
          <div className="grid content-start gap-1.5 text-[13px] font-medium">
            <span>Required</span>
            <span className="flex items-start gap-3">
              <OnOff name="Required before a new version is saved" on={draft.required} set={required => change({ ...draft, required })} />
              <span className="font-normal text-pretty text-quiet">A new version of the agent can only be saved once this suite has passed with exactly that version.</span>
            </span>
            <ProblemList list={at('required')} />
          </div>
        </div>
      </section>

      <section aria-label="Cases" className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[12.5px] font-semibold text-quiet">Cases <span className="nums font-normal">{draft.cases.length}</span></h2>
          <Button small look="line" disabled={draft.cases.length >= 100} onClick={() => {
            change({ ...draft, cases: [...draft.cases, blankCase(newCaseId(ids))] });
            setOpen(draft.cases.length);
          }}><PlusIcon /> Add a case</Button>
        </div>
        <ProblemList list={cases} />
        {!draft.cases.length && <p className="text-quiet">A suite needs at least one case.</p>}
        <ul className="grid gap-2">
          {draft.cases.map((item, i) => (
            <CaseCard key={`${made}-${i}`} index={i} item={item} problems={problems} open={open === i} toggle={() => setOpen(open === i ? null : i)}
              set={next => change({ ...draft, cases: draft.cases.map((c, n) => (n === i ? next : c)) })}
              remove={() => {
                change({ ...draft, cases: draft.cases.filter((_, n) => n !== i) });
                setMade(n => n + 1);
                setOpen(null);
              }} />
          ))}
        </ul>
      </section>

      {saved && <RunSection suite={saved} dirty={dirty} />}
      {saved && <Danger id={saved.id} basedOn={base.version} />}
    </Page>
  );
}

/** Taking a suite away is the only thing here that can't be undone. It takes its runs with it. */
function Danger({ id, basedOn }: { id: string; basedOn: number }) {
  const act = useDo();
  const to = useNavigate();
  return (
    <div className="flex flex-wrap items-center gap-2 border-t pt-4">
      <Sure name="Delete suite" icon={<Trash2Icon />} say="Delete it" go={() => void act(async () => {
        await removeSuite(id, basedOn);
        void to({ to: '/tests', ignoreBlocker: true });
      }, 'Deleted. Its runs are gone too.')} />
      <p className="text-[12.5px] text-quiet">Deleting takes the suite away for good, with its runs.</p>
    </div>
  );
}
