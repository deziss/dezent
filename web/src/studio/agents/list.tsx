/* The agents of the studio: what each is, where it comes from, and what needs a look. */
import { PlusIcon } from 'lucide-react';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { why } from '@/lib/api';
import { useSpecList, type Summary } from '@/lib/data/specs';
import { cn, count, when } from '@/lib/format';
import { Button, Empty, Field, Lines, Page, Pills, Row, Search } from '@/ui';
import { Figure } from '@/ui/figure';
import { Tag } from './parts';
import { Gallery } from './Gallery';
import { Starters } from './Starters';
import { GROUPS, groupOf, groupWord, type Group } from './presets';
import { NAME } from './draft';
import { useWho } from './who';
/** The words for each kind, as people read them. */
export const KIND_WORDS: Record<string, string> = { worker: 'Works alone', orchestrator: 'Leads a team', graph: 'Code graph', remote: 'Elsewhere' };
/** Where an agent comes from, in a word. */
export const SOURCE_WORDS: Record<Summary['source'], string> = { files: "From the project's files", edited: 'Changed here', database: 'Made here' };

/** The group of an agent in a word, or nothing when it has none: an agent without a group is not found by any group's word. */
const groupName = (a: Summary) => {
  const group = groupOf(a.name, a.labels);
  return group ? groupWord(group) : '';
};

export function AgentList() {
  const { data, error } = useSpecList();
  const [words, setWords] = useState('');
  const [adds, setAdds] = useState(false);
  const [group, setGroup] = useState<Group | 'all'>('all');
  const agents = data?.agents ?? [];
  const find = words.trim().toLowerCase();
  const inGroup = (a: Summary) => group === 'all' || groupOf(a.name, a.labels) === group;
  const shown = agents.filter(a => inGroup(a) && (!find || `${a.label} ${a.name} ${a.description} ${a.kind ?? ''} ${groupName(a)}`.toLowerCase().includes(find)));
  return (
    <Page title="Agents" buttons={!adds && data && <Button look="solid" onClick={() => setAdds(true)}><PlusIcon /> New agent</Button>}>
      <p className="max-w-[62ch] text-pretty text-quiet">
        What each agent is and where it comes from. An agent from the project’s files is changed here as a new version; the files stay as they are.
      </p>
      {adds && data && (
        <div className="grid gap-5">
          <New close={() => setAdds(false)} taken={agents.map(a => a.name)} />
          <Starters listed={data} />
          <Gallery listed={data} />
        </div>
      )}
      {error ? <Empty>{why(error)}</Empty> : !data ? <Lines /> : (
        <section aria-label="Agents" className="grid gap-3">
          {agents.length > 6 && <Pills name="Groups of agents" of={[['all', 'All groups'], ...GROUPS.map(g => [g.id, g.label] as [string, string])]} value={group} go={id => setGroup(id as Group | 'all')} />}
          {agents.length > 6 && <Search type="search" aria-label="Search agents" placeholder="Search by name, words, kind or group" value={words} onChange={e => setWords(e.target.value)} />}
          <p className="nums border-b pb-2 text-[12.5px] text-quiet">{count(agents.length, 'agent')}{!data.lasting && ' · changes last only until the server restarts'}</p>
          {!agents.length && <Empty>No agent yet. Start one with “New agent”.</Empty>}
          {agents.length > 0 && !shown.length && <p className="py-6 text-center text-quiet">No agent has these words in this group.</p>}
          <ul>{shown.map(a => <One key={a.name} of={a} />)}</ul>
        </section>
      )}
    </Page>
  );
}

function One({ of: a }: { of: Summary }) {
  const to = useNavigate();
  const who = useWho();
  const problems = a.set_aside.length;
  const group = groupOf(a.name, a.labels);
  return (
    <Row
      icon={<Figure of={a.name} still size={20} />}
      go={() => void to({ to: '/agents/$name', params: { name: a.name } })}
      title={<><span className="font-medium">{a.label}</span> <span className="text-[12.5px] text-quiet">{a.name}</span></>}
      say={a.description || 'No description yet'}
      under={
        <p className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-quiet')}>
          <span>{a.kind ? KIND_WORDS[a.kind] ?? a.kind : 'Kind not set'}</span>
          {group && <span>{groupWord(group)}</span>}
          <span>{SOURCE_WORDS[a.source]}</span>
          <span className="nums">{a.version ? `Version ${a.version}` : 'Version from the files'}</span>
          {a.changed_at && <span>Changed {when(a.changed_at)} by {who(a.changed_by)}</span>}
          {a.file_changed && <span>The file has changed since</span>}
          {problems > 0 && <Tag tone="warn">{problems === 1 ? 'One setting set aside' : `${problems} settings set aside`}</Tag>}
        </p>
      }
    />
  );
}

/** Starts a new agent: its name is kept, and nothing is saved until its editor saves it. */
function New({ close, taken }: { close: () => void; taken: string[] }) {
  const to = useNavigate();
  const [name, setName] = useState('');
  const clean = name.trim();
  const problem = !clean ? '' : !NAME.test(clean) ? 'Use small letters, digits and underscores, starting with a letter.' : taken.includes(clean) ? 'There is already an agent with this name. Open it instead.' : '';
  return (
    <form className="rise grid gap-3 rounded-xl border bg-side p-4" onSubmit={e => {
      e.preventDefault();
      if (!clean || problem) return;
      close();
      void to({ to: '/agents/$name', params: { name: clean } });
    }}>
      <label className="grid gap-1 font-medium">Name of the new agent
        <Field autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="loan_clerk" className="font-normal" aria-invalid={!!problem} aria-describedby="new-name-help" />
      </label>
      <p id="new-name-help" className={cn('text-[12.5px] text-pretty', problem ? 'text-bad' : 'text-quiet')}>
        {problem || 'Its name cannot be changed later. Nothing is saved until you save the agent.'}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" look="solid" disabled={!clean || !!problem}>Start it</Button>
        <Button look="quiet" onClick={close}>Cancel</Button>
      </div>
    </form>
  );
}
