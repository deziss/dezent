/* The team of an agent as a picture: the agent on the left, the agents it may lead, its tools and its app on the right. A line
   drawn from the agent adds that member, tool or app to the draft; a selected line removed takes it away again. Every one
   of these is also in the form, which is the readable way and the one for the keyboard. Fetched only with this view. */
import '@xyflow/react/dist/style.css';
import './team.css';
import { Background, Controls, Handle, Position, ReactFlow, type Connection, type Edge, type Node, type NodeProps, type OnEdgesChange, type OnNodesChange } from '@xyflow/react';
import { useMemo, useState } from 'react';
import type { Doc, Parts } from '@/lib/data/specs';
import { cn } from '@/lib/format';
import { appOf, canConnect, connect, disconnect, linksOf, chosenMembers, chosenTools, type Link } from './draft';
import { Tag } from './parts';

interface Props {
  name: string;
  doc: Doc;
  parts: Parts;
  set: (doc: Doc) => void;
  fixed: boolean;
}

interface Data extends Record<string, unknown> {
  label: string;
  sub: string;
  on: boolean;
  writes?: boolean;
}
/** What the agent has stands beside it, so that each line ends at the first box it meets; what it could have stands behind. */
const COLUMN = { has: 330, could: 660 };
const ROW = { box: 100, tool: 52 };
const LEAD = 'lead';
/** The id of each thing on the canvas, and the line that it is. */
const idOf = (link: Link) => `${link.kind}:${link.to}`;
const linkOf = (id: string): Link => {
  const at = id.indexOf(':');
  const kind = id.slice(0, at);
  return { kind: (kind === 'member' || kind === 'tool' || kind === 'app' ? kind : 'tool'), to: id.slice(at + 1) };
};

export default function Team({ name, doc, parts, set, fixed }: Props) {
  const [moved, setMoved] = useState<Record<string, { x: number; y: number }>>({});
  /** Which lines are selected: a controlled canvas can only show a selection it is told about. */
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const onLine = new Set(linksOf(doc).map(idOf));
  const members = parts.members.filter(m => m.name !== name);
  const app = appOf(doc);
  const apps = parts.mcp;
  const tools = parts.tools;

  const nodes = useMemo<Node<Data>[]>(() => {
    // Only the tools it has are drawn: the rest are in the form, and would crowd the picture.
    const rows = [
      ...members.map(m => ({ link: { kind: 'member', to: m.name } as Link, label: m.label, sub: m.description, writes: false })),
      ...apps.map(s => ({ link: { kind: 'app', to: s.server } as Link, label: s.server, sub: s.problem ?? 'App', writes: false })),
      ...chosenTools(doc).map(to => ({ link: { kind: 'tool', to } as Link, label: to, sub: '', writes: !!tools.find(t => t.name === to)?.writes })),
    ].map(r => ({ ...r, on: onLine.has(idOf(r.link)) }));
    const down = { has: 0, could: 0 };
    const out: Node<Data>[] = rows.map(({ link, on, ...said }) => {
      const column = on ? 'has' : 'could';
      const y = down[column];
      down[column] += link.kind === 'tool' ? ROW.tool : ROW.box;
      return { id: idOf(link), type: link.kind === 'member' ? 'agent' : link.kind, deletable: false, position: { x: COLUMN[column], y }, data: { ...said, on } };
    });
    out.push({ id: LEAD, type: 'lead', position: { x: 0, y: Math.max((down.has || down.could) / 2 - 40, 0) }, deletable: false, data: { label: name, sub: doc.kind === 'orchestrator' ? 'Leads a team' : 'Works alone', on: true } });
    return out.map(n => (moved[n.id] ? { ...n, position: moved[n.id] } : n));
    // the canvas is rebuilt from the draft; only where a box was dragged is kept
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, doc, members.length, apps.length, tools.length, moved]);

  const edges = useMemo<Edge[]>(() => linksOf(doc).map(link => ({ id: `e:${idOf(link)}`, source: LEAD, target: idOf(link), selectable: !fixed, selected: picked.has(`e:${idOf(link)}`) })), [doc, fixed, picked]);

  const onNodesChange: OnNodesChange<Node<Data>> = changes => {
    // every step of a drag is kept, so that the box follows the pointer
    const at = changes.getByType('position').flatMap(c => (c.position ? [[c.id, c.position] as const] : []));
    if (at.length) setMoved(was => ({ ...was, ...Object.fromEntries(at) }));
  };
  const onEdgesChange: OnEdgesChange<Edge> = changes => {
    const select = changes.getByType('select');
    if (select.length) setPicked(was => { const next = new Set(was); for (const c of select) { if (c.selected) next.add(c.id); else next.delete(c.id); } return next; });
  };
  const onConnect = (c: Connection) => {
    if (fixed || c.source !== LEAD) return;
    const link = linkOf(c.target);
    set(connect(doc, link, apps.find(s => link.kind === 'app' && s.server === link.to)?.scopes));
  };
  const valid = (c: Connection | Edge) => !fixed && c.source === LEAD && canConnect(name, linkOf(c.target));
  const onEdgesDelete = (gone: Edge[]) => {
    if (fixed) return;
    set(gone.reduce((d, e) => disconnect(d, linkOf(e.target)), doc));
  };

  return (
    <div className="grid gap-3">
      <p className="text-[12.5px] text-pretty text-quiet">
        Draw a line from the agent to another agent or an app to add it. Select a line and press Delete to take it away.
        Tools are added in the form, which has all of these choices in words.
      </p>
      <div className="dezent-team h-[min(34rem,70dvh)] overflow-hidden rounded-xl border bg-card" aria-label="Team canvas">
        <ReactFlow<Node<Data>, Edge>
          nodes={nodes} edges={edges} nodeTypes={TYPES}
          onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect} isValidConnection={valid} onEdgesDelete={onEdgesDelete}
          nodesConnectable={!fixed} nodesDraggable elementsSelectable deleteKeyCode={['Delete', 'Backspace']}
          fitView fitViewOptions={{ padding: 0.35, maxZoom: 1 }} minZoom={0.4} proOptions={{ hideAttribution: true }}
        >
          <Background gap={18} size={1} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
      <p className="flex flex-wrap gap-2 text-[12.5px] text-quiet">
        <Tag>{chosenMembers(doc).length} members</Tag>
        <Tag>{chosenTools(doc).length} tools</Tag>
        <Tag>{app ? `App: ${app.server}` : 'No app'}</Tag>
        {doc.kind !== 'orchestrator' && linksOf(doc).some(l => l.kind === 'member') && <Tag tone="warn">Drawing a member makes it a team lead</Tag>}
      </p>
    </div>
  );
}

function Lead({ data }: NodeProps<Node<Data>>) {
  return (
    <div className="w-[200px] rounded-xl border-2 border-accent bg-card px-3.5 py-3 shadow-low">
      <p className="truncate font-medium">{data.label}</p>
      <p className="text-[12px] text-quiet">{data.sub}</p>
      <Handle type="source" position={Position.Right} aria-label="Draw a line from this agent" className="!size-3 !border-accent !bg-accent" />
    </div>
  );
}
function Box({ data, tone }: NodeProps<Node<Data>> & { tone: 'agent' | 'app' | 'tool' }) {
  return (
    <div className={cn('w-[230px] rounded-xl border bg-card px-3 py-2 shadow-low', data.on ? 'border-accent' : 'border-dashed border-quiet/50 text-quiet')}>
      <Handle type="target" position={Position.Left} className="!size-3 !border-accent !bg-card" />
      <p className="flex items-center gap-2 truncate font-medium">
        {data.label}
        {tone === 'tool' && data.writes && <Tag tone="write">Changes</Tag>}
      </p>
      {data.sub && <p className="line-clamp-2 text-[12px] text-pretty text-quiet">{data.sub}</p>}
      {tone !== 'tool' && <p className="text-[11px] text-quiet">{data.on ? 'Connected' : 'Not connected'}</p>}
    </div>
  );
}
const TYPES = {
  lead: Lead,
  agent: (p: NodeProps<Node<Data>>) => <Box {...p} tone="agent" />,
  app: (p: NodeProps<Node<Data>>) => <Box {...p} tone="app" />,
  tool: (p: NodeProps<Node<Data>>) => <Box {...p} tone="tool" />,
};
