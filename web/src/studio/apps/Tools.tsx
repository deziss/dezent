/* The tools of an app as they stand now: each with its state, whether it reads, and what changed since it was accepted. */
import { Link } from '@tanstack/react-router';
import { cn, count } from '@/lib/format';
import type { AppTool, ToolState } from '@/lib/data';
import { OnOff } from '@/ui';
import { changesOf, coveredBy, paramsOf } from './model';

const STATE: Record<ToolState, { say: string; cls: string }> = {
  new: { say: 'New', cls: 'bg-accent-soft text-accent' },
  accepted: { say: 'Accepted', cls: 'bg-soft text-ink' },
  changed: { say: 'Changed', cls: 'bg-warn-soft text-warn' },
  gone: { say: 'Gone', cls: 'bg-soft text-quiet' },
};
const FIELD = { description: 'description', parameters: 'parameters', hints: 'server hints' } as const;

export function ToolList({ tools, checked, toggle, reads, setReads, busy }: {
  tools: AppTool[]; checked: string[]; toggle: (name: string, on: boolean) => void; reads: string[]; setReads: (name: string, on: boolean) => void; busy: boolean;
}) {
  return (
    <ul aria-label="Tools" className="grid">
      {tools.map(tool => <ToolRow key={tool.name} tool={tool} on={checked.includes(tool.name)} toggle={on => toggle(tool.name, on)}
        reads={reads} setReads={on => setReads(tool.name, on)} busy={busy} />)}
    </ul>
  );
}

function ToolRow({ tool, on, toggle, reads, setReads, busy }: {
  tool: AppTool; on: boolean; toggle: (on: boolean) => void; reads: string[]; setReads: (on: boolean) => void; busy: boolean;
}) {
  const changed = changesOf(tool, tool.accepted);
  const params = paramsOf(tool.parameters);
  const pattern = coveredBy(reads, tool.name);
  const gone = tool.state === 'gone';
  /* Only what the server really says: its nulls are no claim. */
  const claims = Object.entries(tool.hints).filter(([, v]) => v !== null && v !== undefined);
  const hints = claims.length ? Object.fromEntries(claims) : null;
  return (
    <li className="grid gap-2 border-b py-3 last:border-0">
      <div className="flex flex-wrap items-center gap-2">
        {gone ? (
          <span className="text-[12.5px] text-quiet">Taken back on the next accept</span>
        ) : (
          <label className="flex items-center gap-2 text-[12.5px] text-quiet">
            <input type="checkbox" aria-label={`Give ${tool.name} to agents`} className="size-4 accent-accent" checked={on} disabled={busy}
              onChange={e => toggle(e.target.checked)} />
            Give to agents
          </label>
        )}
        <span className="min-w-0 truncate font-mono text-[13.5px] font-medium">{tool.name}</span>
        <span className={cn('rounded-full px-2 py-0.5 text-[11.5px] font-medium', STATE[tool.state].cls)}>{STATE[tool.state].say}</span>
        <span className={cn('rounded-full border px-2 py-0.5 text-[11.5px]', tool.reads ? 'border-accent/40 text-accent' : 'text-quiet')}>
          {tool.reads ? 'Reads' : 'Writes'}
        </span>
      </div>
      {tool.description && <p className="text-[13px] text-pretty text-quiet">{tool.description}</p>}
      {params.length > 0 && (
        <p className="text-[12.5px] text-pretty text-quiet">
          Takes: {params.map(p => `${p.name} (${p.type}${p.required ? ', needed' : ''})`).join(', ')}
        </p>
      )}
      {hints && <p className="font-mono text-[12px] break-all text-quiet">The server says: {JSON.stringify(hints)}. A claim only, not checked here.</p>}
      {changed.length > 0 && (
        <div className="grid gap-2 rounded-lg border border-warn/40 bg-warn-soft p-3 text-[12.5px]">
          <p className="font-medium text-warn">Changed since it was accepted: {changed.map(f => FIELD[f]).join(', ')}</p>
          {changed.map(f => (
            <div key={f} className="grid gap-1 sm:grid-cols-2">
              <Said label="Accepted" text={shown(tool.accepted?.[f])} />
              <Said label="Now" text={shown(tool[f])} />
            </div>
          ))}
          <p className="text-pretty text-quiet">Agents do not get it until you accept it again.</p>
        </div>
      )}
      {!gone && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <OnOff name={`${tool.name} reads`} on={tool.reads} disabled={busy || !!pattern} set={setReads} />
          <span className="text-[12.5px] text-pretty text-quiet">
            {pattern ? `A read by the pattern ${pattern} in reads: take that out to ask for each call.` : tool.reads ? 'Runs without a yes, because it is under reads.' : 'Waits for a person’s yes at each call, until you mark it as a read.'}
          </span>
        </div>
      )}
    </li>
  );
}

function Said({ label, text }: { label: string; text: string }) {
  return (
    <div className="grid min-w-0 gap-0.5">
      <span className="text-[11.5px] font-medium text-quiet">{label}</span>
      <pre className="max-h-40 overflow-auto rounded-md bg-card p-2 font-mono text-[11.5px] break-words whitespace-pre-wrap">{text}</pre>
    </div>
  );
}

const shown = (value: unknown) => (typeof value === 'string' ? value : value === undefined ? '' : JSON.stringify(value, null, 2));

/** The one line under the tools: what the next accept gives, and what it takes back. */
export function AcceptNote({ give, back }: { give: number; back: string[] }) {
  return (
    <p className="text-[12.5px] text-pretty text-quiet">
      {count(give, 'tool')} will go to agents{back.length ? `; ${count(back.length, 'accepted tool')} taken back: ${back.join(', ')}` : ''}.
    </p>
  );
}

export const AgentLink = ({ name }: { name: string }) => (
  <Link to="/agents/$name" params={{ name }} className="text-accent underline underline-offset-2">{name}</Link>
);
