/* The suites: each one tests one agent. A list of them, filtered by agent, and an empty state that says what this is for. */
import { FlaskConicalIcon, PlusIcon } from 'lucide-react';
import { useNavigate } from '@tanstack/react-router';
import { why } from '@/lib/api';
import { useAgents } from '@/lib/data';
import { type SuiteHead, useSuites } from '@/lib/data/tests';
import { count, when } from '@/lib/format';
import { Button, Empty, Lines, Page, Row, Select } from '@/ui';
import { Tag } from '../agents/parts';
import { lastWords, NEW } from './logic';

export function SuiteList({ agent = '' }: { agent?: string }) {
  const to = useNavigate();
  const suites = useSuites(agent || undefined);
  const agents = useAgents();
  const names = agents.data ?? [];
  const label = (name: string) => names.find(a => a.name === name)?.label ?? name;
  const list = suites.data ?? [];
  return (
    <Page title="Tests" buttons={suites.data && <Button look="solid" onClick={() => void to({ to: '/tests/$name', params: { name: NEW }, search: agent ? { agent } : {} })}><PlusIcon /> New suite</Button>}>
      <p className="max-w-[62ch] text-pretty text-quiet">
        A suite checks that an agent still answers the way it should. Each case is a question, and what a right answer must say. Run a suite before you publish
        a new version of its agent.
      </p>
      {names.length > 0 && (
        <label className="grid max-w-72 gap-1 text-[12.5px] text-quiet">Agent
          <Select name="Agent" value={agent} set={v => void to({ to: '/tests', search: v ? { agent: v } : {} })} className="w-full text-ink"
            of={[['', 'All agents'], ...names.map(a => [a.name, a.label] as [string, string])]} />
        </label>
      )}
      {suites.error ? <Empty>{why(suites.error)}</Empty> : !suites.data ? <Lines /> : (
        <section aria-label="Suites" className="grid gap-3">
          <p className="nums border-b pb-2 text-[12.5px] text-quiet">{count(list.length, 'suite')}</p>
          {!list.length && (
            <div className="grid justify-items-center gap-4 py-10 text-center">
              <FlaskConicalIcon className="size-8 text-quiet" aria-hidden />
              <p className="max-w-md text-pretty text-quiet">
                A suite is for one agent. It holds questions, and what a right answer must say, and it can be run against a draft
                before you publish it. Mark a suite as required, and a new version of its agent cannot be saved until it has passed.
              </p>
              <Button look="solid" onClick={() => void to({ to: '/tests/$name', params: { name: NEW }, search: agent ? { agent } : {} })}><PlusIcon /> New suite</Button>
            </div>
          )}
          <ul>{list.map(s => <SuiteLine key={s.id} of={s} agent={label(s.agent)} />)}</ul>
        </section>
      )}
    </Page>
  );
}

function SuiteLine({ of: s, agent }: { of: SuiteHead; agent: string }) {
  const to = useNavigate();
  const result = lastWords(s.last);
  return (
    <Row
      go={() => void to({ to: '/tests/$name', params: { name: s.id } })}
      title={<><span className="font-medium">{s.name || 'Untitled suite'}</span> <span className="text-[12.5px] text-quiet">{agent}</span></>}
      say={s.about || 'No description yet'}
      under={
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-quiet">
          <span className="nums">{count(s.cases, 'case')}</span>
          <span>Last result: <Tag tone={result.tone === 'bad' ? 'bad' : 'plain'}>{result.word}</Tag></span>
          {s.last && <span className="nums">{when(s.last.started_at)}</span>}
          {s.required && <Tag tone="write">Must pass before saving</Tag>}
        </p>
      }
    />
  );
}
