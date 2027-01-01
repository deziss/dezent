/* The ready-made role agents, where a new agent is started: filter by group, search, and one line each. Add saves the agent with
   its skills and tests; Change first opens the editor with the same document, and nothing is saved until the person saves. */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { call, why } from '@/lib/api';
import { newChat } from '@/lib/chat';
import { type Listed, type Parts, saveDraft, useAgentParts } from '@/lib/data/specs';
import { saveSuite } from '@/lib/data/tests';
import { go } from '@/lib/nav';
import { Button, Empty, Pills, Search } from '@/ui';
import { Tag } from './parts';
import { addStarter, fetchStarters, isTaken, type StarterSkill } from './skills';
import { ALL, fitOf, getsOf, GROUPS, groupWord, type Group, matches, type Preset, presetDoc, presetSuite, type Fit } from './presets';
import { offerSeed } from './seed';

export function Gallery({ listed }: { listed: Listed }) {
  const { data: parts, error } = useAgentParts();
  const starters = useQuery({ queryKey: ['skill-starters'], queryFn: fetchStarters, retry: false });
  const [group, setGroup] = useState<Group | 'all'>('all');
  const [words, setWords] = useState('');
  if (error) return <Empty>{`The ready-made agents can't be shown: ${why(error)}`}</Empty>;
  if (!parts || starters.isPending) return <p className="text-[12.5px] text-quiet">Looking at your apps for ready-made agents…</p>;
  // when the starters cannot be read, the agents are still offered; their skills are then said to be not found
  const list = starters.data ?? null;
  const shown = ALL.filter(p => matches(p, group, words));
  return (
    <section aria-label="Ready-made agents" className="grid gap-3">
      <h2 className="font-medium">Or take a ready-made agent</h2>
      <p className="max-w-[62ch] text-[12.5px] text-pretty text-quiet">
        Each works alone, with the tools and the app it needs. Nothing is saved until you press Add or save the agent yourself.
      </p>
      <Pills name="Groups" of={[['all', 'All'], ...GROUPS.map(g => [g.id, g.label] as [string, string])]} value={group} go={id => setGroup(id as Group | 'all')} />
      <Search type="search" aria-label="Search ready-made agents" placeholder="Search by name or words" value={words} onChange={e => setWords(e.target.value)} />
      {!shown.length ? <p className="py-4 text-center text-quiet">No ready-made agent has these words.</p> : (
        <ul>{shown.map(p => <Line key={p.name} of={p} parts={parts} listed={listed} starters={list} />)}</ul>
      )}
    </section>
  );
}

type Result = { kind: 'made'; tests: boolean; notAdded: string[]; switchedOff: string[] } | { kind: 'failed'; why: string };

function Line({ of: p, parts, listed, starters }: { of: Preset; parts: Parts; listed: Listed; starters: StarterSkill[] | null }) {
  const to = useNavigate();
  const lists = useQueryClient();
  const going = useRef(false); // a second press while the first runs does nothing
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const fit: Fit = fitOf(p, parts, listed, starters);
  const made = fit.made || result?.kind === 'made';

  const add = async () => {
    if (going.current) return;
    going.current = true;
    setBusy(true);
    setResult(null);
    try {
      const skills = [...fit.have];
      const notAdded: string[] = [];
      for (const name of fit.toAdd) {
        const s = starters?.find(x => x.name === name);
        if (!s) continue;
        try {
          await addStarter(s);
          skills.push(name);
        } catch (e) {
          if (isTaken(e)) skills.push(name); // there already: added before, or by somebody else
          else notAdded.push(name);
        }
      }
      // A name taken meanwhile is somebody else's agent: it is shown as there, and nothing is overwritten.
      await saveDraft(p.name, presetDoc(p, { app: fit.app, scopes: fit.scopes, tools: fit.tools, skills }), 0, 'From the ready-made agents');
      let tests = true;
      // The tests are added once, as Starters.tsx does; a test suite that is there already is kept.
      const there = await call<{ suites: unknown[] }>(`/tests?agent=${encodeURIComponent(p.name)}`).then(r => r.suites.length, () => -1);
      if (there === 0) {
        await saveSuite(null, presetSuite(p), 0).catch((e: unknown) => {
          tests = false;
          toast.error(`The agent is made, but not its tests: ${why(e)}`);
        });
      } else if (there < 0) tests = false;
      // a template skill is added switched off: the person fills it in, then switches it on
      setResult({ kind: 'made', tests, notAdded, switchedOff: fit.template.filter(n => skills.includes(n)) });
      void lists.invalidateQueries();
    } catch (e) {
      if (isTaken(e)) setResult({ kind: 'failed', why: 'Somebody made an agent with this name meanwhile. It is shown as there now.' });
      else setResult({ kind: 'failed', why: why(e) });
      await lists.invalidateQueries(); // what was made so far is known before it can be pressed again
    } finally {
      going.current = false;
      setBusy(false);
    }
  };

  const addTests = () => saveSuite(null, presetSuite(p), 0).then(
    () => { setResult(r => (r?.kind === 'made' ? { ...r, tests: true } : r)); toast('Its tests are under Tests.'); },
    (e: unknown) => toast.error(why(e)),
  );

  const change = () => {
    // The skills not added yet are left out of the document: the editor only offers the ones the team has.
    offerSeed(p.name, presetDoc(p, { app: fit.app, scopes: fit.scopes, tools: fit.tools, skills: fit.have }));
    if (fit.toAdd.length > 0) toast(`Not added: ${fit.toAdd.join(', ')}. Press Add to add them with the agent.`);
    void to({ to: '/agents/$name', params: { name: p.name } });
  };

  const ask = () => {
    newChat(null, null, p.name);
    go({ page: 'chat', chat: null, panel: null });
  };

  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-2 border-b py-3 last:border-0">
      <div className="grid min-w-52 flex-1 gap-0.5">
        <span className="flex flex-wrap items-center gap-x-2 font-medium">{p.label} <span className="text-[12.5px] font-normal text-quiet">{p.name} · {groupWord(p.group)}</span></span>
        <span className="text-[12.5px] text-pretty text-quiet">{p.description}</span>
        <ul className="grid gap-0.5 text-[12.5px] text-quiet">{getsOf(p, fit).map(line => <li key={line}>{line}</li>)}</ul>
        <p className="text-[12.5px] text-pretty text-quiet">Examples: {p.examples.map(q => `“${q}”`).join(' ')}</p>
        {result?.kind === 'made' && (
          <span className="text-[12.5px] text-pretty text-quiet" role="status">
            Made.{result.tests ? ' Its tests are under Tests.' : ' Its tests are not added yet.'}
            {result.notAdded.length > 0 && ` Not added: ${result.notAdded.join(', ')}; the skills page is not available.`}
            {result.switchedOff.length > 0 && ` ${result.switchedOff.join(', ')} is added switched off: fill it in under Skills, then switch it on.`}
          </span>
        )}
        {result?.kind === 'failed' && <span className="text-[12.5px] text-pretty text-bad" role="alert">{result.why}</span>}
        {made && result?.kind === 'made' && !result.tests && (
          <Button small look="line" onClick={() => void addTests()} aria-label={`Add tests for ${p.label}`}>Add tests</Button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {made ? (
          <>
            <Tag>Already there</Tag>
            <Link to="/agents/$name" params={{ name: p.name }} className="inline-flex h-8 items-center rounded-lg border bg-card px-3 text-[12.5px] font-medium hover:border-quiet/45">Open</Link>
            {result?.kind === 'made' && <Button small look="line" onClick={ask} aria-label={`Ask ${p.label}`}>Ask it</Button>}
          </>
        ) : (
          <>
            <Button small look="solid" disabled={busy} aria-label={`Add ${p.label}`} onClick={() => void add()}>{busy ? 'Adding' : 'Add'}</Button>
            <Button small look="line" disabled={busy} aria-label={`Change first ${p.label}`} onClick={change}>Change first</Button>
          </>
        )}
      </div>
    </li>
  );
}
