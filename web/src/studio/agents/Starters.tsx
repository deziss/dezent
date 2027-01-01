/* The ready-made teams, shown where a new agent is started: what each needs, and one press to make it. */
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';
import { why } from '@/lib/api';
import { type Listed, type Parts, saveDraft, useAgentParts, useSpec } from '@/lib/data/specs';
import { useMe } from '@/lib/data';
import { saveSuite, useSuites } from '@/lib/data/tests';
import { Button } from '@/ui';
import { leadDoc, planOf, readerDoc, type Starter, STARTERS, suiteDoc } from './ready';

export function Starters({ listed }: { listed: Listed }) {
  const { data: parts, error } = useAgentParts();
  if (!parts) return <p className="text-[12.5px] text-quiet">{error ? `The ready-made agents can't be shown: ${why(error)}` : 'Looking at your apps for ready-made agents…'}</p>;
  return (
    <section aria-label="Teams for your apps" className="grid gap-1">
      <h2 className="font-medium">Or take a team for your apps</h2>
      <p className="max-w-[62ch] text-[12.5px] text-pretty text-quiet">
        Each leads a small team: one reader for each app you connected. It comes with a few tests, and you can change all of it afterwards.
      </p>
      <ul>
        {STARTERS.map(s => listed.agents.some(a => a.name === s.name)
          ? <Made key={s.name} of={s} listed={listed} parts={parts} />
          : <Line key={s.name} of={s} listed={listed} parts={parts} />)}
      </ul>
    </section>
  );
}

/** One that was made before: an app connected since can be added to it. */
function Made({ of, listed, parts }: { of: Starter; listed: Listed; parts: Parts }) {
  const { data } = useSpec(of.name);
  if (!data) return null;
  // one that was changed into something else, or is set in code, is left alone
  const team = data.spec.kind === 'orchestrator' && !data.fixed;
  return <Line of={of} listed={listed} parts={parts} lead={{ spec: data.spec, version: data.version, team }} />;
}

function Line({ of, listed, parts, lead }: { of: Starter; listed: Listed; parts: Parts; lead?: { spec: Record<string, unknown>; version: number; team: boolean } }) {
  const to = useNavigate();
  const lists = useQueryClient();
  const [busy, setBusy] = useState(false);
  const { data: me } = useMe();
  const { data: suites } = useSuites(of.name);
  const members = Array.isArray(lead?.spec.members) ? lead.spec.members : [];
  const plan = planOf(of, parts, listed, members);
  const can = plan.adds.length > 0 && (!lead || lead.team);
  const untested = suites?.length === 0 && plan.found.length > 0;
  const addTests = () => saveSuite(null, suiteDoc(of, plan.found), 0);
  const make = async () => {
    setBusy(true);
    try {
      for (const f of plan.adds) {
        // a reader that is there already, from an earlier try or made by hand, is used as it is
        if (!listed.agents.some(a => a.name === f.reader)) await saveDraft(f.reader, readerDoc(f), 0, 'Ready-made');
      }
      if (lead) {
        await saveDraft(of.name, { ...lead.spec, members: [...members, ...plan.adds.map(f => f.reader)] }, lead.version, `Added ${plan.adds.map(f => f.server).join(', ')}`);
      } else {
        await saveDraft(of.name, leadDoc(of, plan.found), 0, 'Ready-made');
        // one made before, whose agent was deleted, still tests the agent of this name
        if (untested) await addTests().catch((e: unknown) => toast.error(`The agent is made, but not its tests: ${why(e)}`));
      }
      void lists.invalidateQueries();
      void to({ to: '/agents/$name', params: { name: of.name } });
    } catch (e) {
      toast.error(why(e));
      await lists.invalidateQueries(); // what was made so far is known before it can be pressed again
      setBusy(false);
    }
  };
  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-2 border-b py-3 last:border-0">
      <div className="grid min-w-52 flex-1 gap-0.5">
        <span className="font-medium">{of.label}</span>
        <span className="text-[12.5px] text-pretty text-quiet">{of.description}</span>
        {plan.found.length > 0 && <span className="text-[12.5px] text-quiet">With {plan.found.map(f => f.server).join(', ')}</span>}
        {plan.missing.length > 0 && (
          <span className="text-[12.5px] text-pretty text-quiet">
            Not ready: {plan.missing.join(', ')}. {me?.role === 'admin' ? <><Link to="/apps" className="underline">Connect under Apps</Link> and accept the tools.</> : 'An admin connects it under Apps and accepts its tools.'}
          </span>
        )}
      </div>
      {lead?.team && untested && <Button small disabled={busy} aria-label={`Add tests for ${of.label}`} onClick={() => void addTests().then(() => toast('Its tests are under Tests.'), (e: unknown) => toast.error(why(e)))}>Add tests</Button>}
      {can ? <Button small aria-label={lead ? `Add ${plan.adds.map(f => f.server).join(', ')} to ${of.label}` : `Make ${of.label}`} look={lead ? 'line' : 'solid'} disabled={busy} onClick={() => void make()}>{busy ? 'Making it' : lead ? `Add ${plan.adds.map(f => f.server).join(', ')}` : 'Make it'}</Button>
        : lead ? <span className="text-[12.5px] text-quiet">Made</span> : null}
    </li>
  );
}
