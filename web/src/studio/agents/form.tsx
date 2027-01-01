/* The usual fields of an agent, in plain words. Each change is handed up as the whole document, so that what the form does
   not show is carried on untouched. The fieldset is disabled for an agent that can only be changed in code. */
import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { Area, Field, Select, Several } from '@/ui';
import type { Doc, Parts, Problem } from '@/lib/data/specs';
import { Problems } from './parts';
import {
  appOf, chooseApp, chosenMembers, chosenSkills, chosenTools, KINDS, keptFields, labelOf, setApp, setDescription, setKind, setLabel,
  setMembers, setModel, setPrompt, setSkills, setTools, toolSays,
} from './draft';

interface Props {
  name: string;
  doc: Doc;
  parts: Parts;
  /** The problems of the draft, by field. */
  by: Map<string, Problem[]>;
  set: (doc: Doc) => void;
  /** Read only: the agent is changed in code. */
  fixed: boolean;
}

export function Form({ name, doc, parts, by, set, fixed }: Props) {
  const at = (field: string) => by.get(field) ?? [];
  const kind = typeof doc.kind === 'string' ? doc.kind : 'worker';
  const app = appOf(doc);
  const servers = parts.mcp.find(s => s.server === app?.server);
  const kept = keptFields(doc);
  const members = parts.members.filter(m => m.name !== name);
  // the team's skills come with the parts too; an older server does not say whether they are on, and then they count as on
  const skills = parts.skills;
  const offChosen = skills.filter(s => s.on === false && chosenSkills(doc).includes(s.name)).map(s => s.name);
  const gone = chosenSkills(doc).filter(n => !skills.some(s => s.name === n));
  return (
    <fieldset disabled={fixed} className="grid min-w-0 gap-0 disabled:opacity-70">
      <Part label="Name shown to people" by={at('label')}>
        <Field aria-label="Name shown to people" value={labelOf(doc)} placeholder={name.replace(/_/g, ' ')}
          onChange={e => set(setLabel(doc, e.target.value))} />
      </Part>
      <Part label="What it is for" help="One or two sentences. Others read it to choose an agent." by={at('description')}>
        <Area aria-label="What it is for" rows={2} value={typeof doc.description === 'string' ? doc.description : ''}
          onChange={e => set(setDescription(doc, e.target.value))} />
      </Part>
      <Part label="Kind" help="Whether it works alone, or leads a team of agents." by={at('kind')}>
        {KINDS.some(([id]) => id === kind) ? (
          <Select name="Kind" value={kind} of={KINDS.map(([id, say]) => [id, say] as [string, ReactNode])} set={k => set(setKind(doc, k))} />
        ) : <p className="text-quiet">{kind}, set in the project’s files.</p>}
      </Part>
      <Part label="Instructions" help="What it is told to do, in plain words. A change is used from the next question on." by={at('prompt')}>
        <Area aria-label="Instructions" rows={9} value={typeof doc.prompt === 'string' ? doc.prompt : ''} className="font-[inherit]"
          onChange={e => set(setPrompt(doc, e.target.value))} />
      </Part>
      <Part label="Model" help="The model that answers. Empty uses the project’s default." by={at('model')}>
        <Select name="Model" value={typeof doc.model === 'string' ? doc.model : ''} set={m => set(setModel(doc, m))}
          of={[['', `Project default${parts.models.default ? ` (${parts.models.default})` : ''}`], ...parts.models.names.map(m => [m, m] as [string, ReactNode])]} />
      </Part>
      <Part label="Tools" help="What it may use. Each says whether it changes things, and whether it asks first." by={at('tools')}>
        <Several name="Tools" of={parts.tools.map(t => ({ name: t.name, label: t.name, about: toolSays(t) }))}
          chosen={chosenTools(doc)} set={names => set(setTools(doc, names))} />
        {chosenTools(doc).filter(t => !parts.tools.some(p => p.name === t)).length > 0 && (
          <p className="text-[12.5px] text-quiet">Some tools have settings of their own in the project’s files and are kept.</p>
        )}
      </Part>
      <Part label="App" help="One app whose tools it may use, such as rackmap. The app is connected on the Apps page." by={at('mcp')}>
        <Select name="App" value={app?.server ?? ''}
          set={server => set(chooseApp(doc, server, parts.mcp))}
          of={[['', 'No app'], ...parts.mcp.map(s => [s.server, s.server] as [string, ReactNode])]} />
        {servers?.problem && <p className="text-[13px] text-pretty text-warn">{servers.problem}</p>}
        {app && servers && (
          <div className="grid gap-1.5">
            <p className="text-[12.5px] text-quiet">Which of its tools. None chosen means all that are accepted on the Apps page, also those accepted later.</p>
            <Several name="Tools of the app" of={servers.tools.map(t => ({ name: t.name, label: t.name, about: toolSays(t) }))}
              chosen={app.tools} set={tools => set(setApp(doc, { ...app, tools }))} />
          </div>
        )}
      </Part>
      <Part label="Skills" help="Ways of working it can open when it needs one." by={at('skills')}>
        {skills.length || gone.length ? (
          <>
            <Several name="Skills" of={skills.map(s => ({ name: s.name, label: s.name, about: skillSays(s) }))}
              chosen={chosenSkills(doc)} set={names => set(setSkills(doc, names))} />
            {gone.length > 0 && (
              <p className="text-[12.5px] text-pretty text-warn">There is no skill called {gone.join(' or ')} any more. The agent works without {gone.length === 1 ? 'it' : 'them'}.</p>
            )}
            {offChosen.length > 0 && (
              <p className="text-[12.5px] text-pretty text-warn">
                {offChosen.join(', ')} {offChosen.length === 1 ? 'is' : 'are'} off: no agent is told of {offChosen.length === 1 ? 'it' : 'them'} until {offChosen.length === 1 ? 'it is' : 'they are'} switched on under Skills.
              </p>
            )}
          </>
        ) : (
          <p className="text-quiet">The project has no skills yet. <Link to="/skills" className="underline">Add them on the Skills page</Link>.</p>
        )}
      </Part>
      {kind === 'orchestrator' && (
        <Part label="Team" help="The agents it may hand work to. Each one of them answers in its own words." by={at('members')}>
          <Several name="Team" of={members.map(m => ({ name: m.name, label: m.label, about: m.description }))}
            chosen={chosenMembers(doc)} set={names => set(setMembers(doc, names))} />
        </Part>
      )}
      {kept.length > 0 && (
        <p className="pt-4 text-[12.5px] text-pretty text-quiet">
          {kept.length === 1 ? 'One setting' : `${kept.length} settings`} of the project’s files ({kept.map(k => k.replace(/_/g, ' ')).join(', ')}) stay as they are. The Raw view shows them.
        </p>
      )}
    </fieldset>
  );
}

/** What a skill is, before it is chosen: where it comes from, and that it is off. */
const skillSays = (s: Parts['skills'][number]) => `${s.source === 'shared' ? 'Team skill' : 'From the project’s files'}${s.on === false ? ', off' : ''}. ${s.description}`;

/** One field: its name, what it is for, the control, and what is wrong with it. */
function Part({ label, help, by, children }: { label: string; help?: string; by: Problem[]; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="grid gap-2 border-b py-4 first:pt-0 last:border-0">
      <div className="grid gap-0.5">
        <p className="font-medium">{label}</p>
        {help && <p className="text-[12.5px] text-pretty text-quiet">{help}</p>}
      </div>
      {children}
      <Problems list={by} />
    </div>
  );
}
