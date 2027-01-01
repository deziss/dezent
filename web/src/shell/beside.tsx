/* What stands beside a chat: how the answer was made, what was made, and where it comes from. */
import { Maximize2Icon, Minimize2Icon, XIcon } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import { PAGE, show, useBoard } from '@/lib/board';
import { useChat } from '@/lib/chat';
import type { PartId } from '@/lib/config';
import { useCan, useParts } from '@/lib/data';
import { cn } from '@/lib/format';
import { beside, go, usePlace } from '@/lib/nav';
import { Activity } from '@/parts/activity';
import { Board } from '@/parts/board';
import { Computer } from '@/parts/computer';
import { ChatNotes } from '@/parts/notes';
import { Sources } from '@/parts/sources';
import { Edge, Icon, Safe } from '@/ui';

interface Panel {
  id: string;
  part: PartId;
  name: string;
  Panel: ComponentType;
}
const PANELS: Panel[] = [
  { id: 'activity', part: 'activity', name: 'Activity', Panel: Activity },
  { id: 'board', part: 'board', name: 'Board', Panel: Board },
  { id: 'notes', part: 'notes', name: 'Notes', Panel: ChatNotes },
  { id: 'sources', part: 'sources', name: 'Sources', Panel: Sources },
  { id: 'computer', part: 'computer', name: 'Computer', Panel: Computer },
];
/** The panels of the open chat, and the one that stands there. `helpers` is a view of the activity with an address of its own. */
export function usePanels() {
  const has = useParts();
  const can = useCan();
  const { page, panel } = usePlace();
  const thread = useChat(s => s.thread);
  // a browser that only plays videos belongs to the Watch page: no agent of a chat works on it
  const agents = can('browser') || can('terminal');
  const of = page === 'chat' ? PANELS.filter(p => has(p.part) && (p.id === 'computer' ? agents : thread)) : [];
  return { of, open: of.find(p => p.id === (panel === 'helpers' ? 'activity' : panel)) };
}

const LARGE = matchMedia('(min-width: 64rem)');
/** Nothing stands beside a chat until there is something to see. Then it comes up by itself, once: a document, a page or
 *  an app that was made, and the computer for as long as an agent uses it. */
export function useComes() {
  const has = useParts();
  const run = useChat(s => (s.live ? s.runs[s.live.question] : undefined));
  const page = run?.came.find(c => c.what === 'file' && PAGE.test(c.path));
  const made = run?.made.findLast(m => !m.in_chat)?.id;
  const thing = made ? `made:${made}` : page ? `page:${page.id}` : null;
  const came = useRef(new Set<string>());
  const [computer, board, works] = [!!run?.computer && run.computer.part !== 'terminal' && has('computer'), has('board'), !!run];
  const [room, setRoom] = useState(() => LARGE.matches);
  useEffect(() => {
    const changed = () => setRoom(LARGE.matches);
    LARGE.addEventListener('change', changed);
    return () => LARGE.removeEventListener('change', changed);
  }, []);
  useLayoutEffect(() => useBoard.setState({ there: board && room }), [board, room]);
  useEffect(() => {
    if (!run || !room) return;
    const first = (what: string) => !came.current.has(what) && came.current.add(what);
    if (board && thing && first(run.id + thing)) show(thing);
    else if (computer && first(run.id)) go({ panel: 'computer' }, { replace: true });
  }, [run, computer, board, thing, room]);
  useEffect(() => {
    // it is done with the computer
    if (!works && came.current.size && usePlace.getState().panel === 'computer') go({ panel: null }, { replace: true });
  }, [works]);
}

export function Beside({ of, all }: { of: Panel; all: Panel[] }) {
  const panel = usePlace(s => s.panel);
  const used = useChat(s => Object.values(s.runs).some(r => r.computer));
  const [full, setFull] = useState(false);
  const tabs = all.filter(p => p.id !== 'computer' || of.id === 'computer' || used);
  return (
    <aside aria-label="Beside the chat" className={cn('beside relative flex w-full flex-col bg-card max-lg:shrink-0 lg:min-w-0 lg:border-l', full ? 'lg:absolute lg:inset-0 lg:z-30' : 'lg:w-[var(--wide,clamp(25rem,38vw,46rem))]')}>
      {!full && <Edge id="beside" name="Width of this panel" at="left" least={320} most={1200} />}
      <header className="flex h-13 shrink-0 items-center gap-1 border-b pr-2.5 pl-4">
        <div role="tablist" aria-label="Beside the chat" className="flex min-w-0 flex-1 gap-5 self-stretch overflow-x-auto">
          {tabs.map(p => (
            <button key={p.id} role="tab" aria-selected={p.id === of.id} onClick={() => beside(p.id)}
              className="relative font-medium whitespace-nowrap text-quiet transition-colors hover:text-ink focus-visible:-outline-offset-2 aria-selected:text-ink aria-selected:after:absolute aria-selected:after:inset-x-0 aria-selected:after:bottom-0 aria-selected:after:h-0.5 aria-selected:after:bg-accent">
              {p.name}
            </button>
          ))}
        </div>
        <Icon name={full ? 'Beside the chat' : 'Whole page'} className="max-lg:hidden" onClick={() => setFull(!full)}>{full ? <Minimize2Icon /> : <Maximize2Icon />}</Icon>
        <Icon name="Close" onClick={() => beside(null)}><XIcon /></Icon>
      </header>
      <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto pt-4 [&_[data-title]]:hidden">
        <Safe key={of.id}>{of.id === 'activity' ? <Activity view={panel === 'helpers' ? 'helpers' : 'activity'} /> : <of.Panel />}</Safe>
      </div>
    </aside>
  );
}
