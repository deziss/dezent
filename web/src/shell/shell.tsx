/* What stands around every page: the menu, the bar over it, and what stands beside a chat. */
import { Link, Outlet } from '@tanstack/react-router';
import { ChevronDownIcon, MenuIcon, PanelRightIcon, SquarePenIcon } from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Toaster } from 'sonner';
import { why } from '@/lib/api';
import { main, newChat, openChat, useChat } from '@/lib/chat';
import { useAgents, useChats, useHere, useWaiting } from '@/lib/data';
import { useFace } from '@/lib/face';
import { cn } from '@/lib/format';
import { botOf, isAssistant } from '@/lib/lasting';
import { beside, go, PATHS, usePlace } from '@/lib/nav';
import { useAlerts } from '@/parts/alerts';
import { Call } from '@/parts/call';
import { Private } from '@/parts/chat';
import { useChatMenu, useRename } from '@/parts/chats';
import { Held } from '@/parts/held';
import { useProjectOf } from '@/parts/projects';
import { Find, type Spot } from '@/parts/find';
import { Button, Edge, Empty, Icon, Menu, Safe, Views } from '@/ui';
import { Asks } from '@/ui/ask';
import { Figure } from '@/ui/figure';
import { Beside, useComes, usePanels } from './beside';
import { NEEDS, SECTIONS, usePlaces, useSettings } from './places';
import { Side, startNew } from './side';

/** Follows the address: the chat it names is the one that is open. */
function useAddress() {
  const { chat, page } = usePlace();
  useEffect(() => {
    if (page !== 'chat') return;
    if (chat) void openChat(chat);
    else if (main.useIt.getState().thread) newChat();
  }, [chat, page]);
}

/** Every place that quick search finds. */
function useSpots(): Spot[] {
  const places = usePlaces();
  const settings = useSettings();
  return [
    ...[...SECTIONS, NEEDS].flatMap(s => places(s).map(p => ({ name: p.name, words: `${s.name} ${s.words ?? ''}`, Icon: s.Icon, go: () => (p.id === 'chat' ? startNew() : go({ page: p.id })) }))),
    { name: 'All chats', words: 'history archived shared', Icon: SECTIONS[0].Icon, go: () => go({ page: 'chats' }) },
    ...settings.flatMap(g => g.of).map(p => ({ name: p.name, words: `settings ${p.words}`, Icon: p.Icon, go: () => go({ settings: p.id }) })),
  ];
}

/** Whether the menu is folded to its icons, on a wide screen. Cmd or Ctrl with B does it too; with J what stands beside. */
function useFold(first?: string) {
  const [folded, setFolded] = useState(() => localStorage.getItem('dezent.folded') === 'yes');
  const fold = useCallback(() => setFolded(was => (localStorage.setItem('dezent.folded', was ? 'no' : 'yes'), !was)), []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || (e.key !== 'b' && e.key !== 'j')) return;
      e.preventDefault();
      if (e.key === 'b') fold();
      else if (first) beside(usePlace.getState().panel ? null : first);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [fold, first]);
  return { folded, fold };
}

export function Shell() {
  useAddress();
  useHere();
  useAlerts();
  useComes();
  const page = usePlace(s => s.page);
  const [menu, setMenu] = useState(false);
  const panels = usePanels();
  const first = (panels.of.find(p => p.id === 'board') ?? panels.of[0])?.id;
  const { folded, fold } = useFold(first);
  const { error, refetch } = useAgents();
  const spots = useSpots();
  return (
    <div className="ks relative flex h-dvh overflow-hidden">
      {menu && <button aria-label="Close the menu" tabIndex={-1} className="fixed inset-0 z-20 bg-black/40 lg:hidden" onClick={() => setMenu(false)} />}
      <aside data-folded={folded || undefined} className={cn('group/side z-30 flex w-[min(17rem,86vw)] shrink-0 flex-col border-r bg-side lg:relative lg:w-[var(--wide,15.5rem)] lg:data-folded:w-14 max-lg:fixed max-lg:inset-y-0 max-lg:left-0', !menu && 'max-lg:hidden')}>
        <Side close={() => setMenu(false)} fold={fold} />
        {!folded && <Edge id="menu" name="Width of the menu" at="right" least={208} most={420} />}
      </aside>
      <div className="relative flex min-w-0 flex-1">
        <main className={cn('relative flex min-w-0 flex-1 flex-col', panels.open && 'max-lg:hidden lg:min-w-[22rem]')}>
          <Bar open={() => setMenu(true)} chat={page === 'chat'} first={panels.open ? undefined : first} />
          <Held />
          {error && page === 'chat' ? <Empty>{why(error)}<br /><Button className="mt-4" onClick={() => void refetch()}>Try again</Button></Empty>
            : <Safe key={page}><InViews id={page}><Outlet /></InViews></Safe>}
        </main>
        {panels.open && <Beside of={panels.open} all={panels.of} />}
      </div>
      <Call />
      <Asks />
      <Find spots={spots} />
      <Toasts />
    </div>
  );
}

/** The pages of one section are views of it. */
function InViews({ id, children }: { id: string; children: ReactNode }) {
  const places = usePlaces();
  const section = [...SECTIONS, NEEDS].find(s => s.places.some(p => p.id === id));
  const parts = section ? places(section) : [];
  if (parts.length < 2) return children;
  return <Views value={{ title: section!.name, of: parts.map(p => [p.id, p.view ?? p.name]), value: id, go: page => go({ page }) }}>{children}</Views>;
}

/** Short words over the page, small and out of the way. */
const Toasts = () => (
  <Toaster position="bottom-right" toastOptions={{ unstyled: true, classNames: {
    toast: 'ks flex w-fit max-w-[24rem] items-center gap-3 rounded-lg border !bg-card py-2.5 px-4 text-[13px] !text-ink shadow-high sm:ml-auto', description: 'text-quiet', icon: 'hidden',
    actionButton: 'shrink-0 font-semibold text-accent hover:underline', cancelButton: 'shrink-0 text-quiet hover:text-ink' } }} />
);

/** The project that a chat is in, and the way there. */
function InProject({ chat }: { chat: string }) {
  const project = useProjectOf(chat);
  return project && <Link to={`${PATHS.projects}/$name`} params={{ name: project.id }} className="min-w-0 truncate text-quiet underline-offset-2 hover:text-ink hover:underline max-sm:hidden">in {project.name}</Link>;
}

/** Over a chat: with whom, how it is called, and what can be done with it. Over other pages only the way to the menu, on a phone. */
function Bar({ open, chat, first }: { open: () => void; chat: boolean; first?: string }) {
  const thread = useChat(s => s.thread);
  const { data: chats } = useChats();
  const { data: waits } = useWaiting();
  const face = useFace();
  const own = useChat(s => s.own);
  const works = useChat(s => !!s.live);
  const choices = useChatMenu();
  const row = chats?.find(c => c.id === thread);
  const rename = useRename();
  return (
    <header className={cn('flex h-13 shrink-0 items-center gap-1 px-3', chat && thread && 'border-b', !chat && 'lg:hidden')}>
      <span className="relative flex lg:hidden">
        <Icon name="Menu" onClick={open}><MenuIcon /></Icon>
        {!!waits?.length && <i className="absolute top-1.5 right-1.5 size-2 rounded-full bg-accent pointer-coarse:top-2 pointer-coarse:right-2" />}
      </span>
      <div className="flex min-w-0 flex-1 items-center gap-1">
        {chat && thread && (
          <>
            <Figure of={face.of} mood={works ? 'working' : 'idle'} size={20} className="ml-1" />
            {row && <Menu align="start" choices={choices(row, () => rename(row))}><Button look="quiet" className="min-w-0 shrink px-2 text-ink"><span className="truncate">{own && botOf(row.id) ? own.name : row.title}</span><ChevronDownIcon className="size-4! text-quiet" /></Button></Menu>}
            {own ? <Link to={`${PATHS.bots}/$name`} params={{ name: own.id }} className="shrink-0 text-quiet underline-offset-2 hover:text-ink hover:underline">{botOf(thread) ? 'About' : `with ${own.name}`}</Link>
              : face.name && !isAssistant(thread) && <span className="truncate text-quiet max-sm:hidden">with {face.name}</span>}
            <InProject chat={thread} />
          </>
        )}
      </div>
      {chat && !thread && <Private />}
      {chat && thread && <Icon name="New chat" className="lg:hidden" onClick={startNew}><SquarePenIcon /></Icon>}
      {chat && first && <Icon name="What stands beside the chat (⌘J)" onClick={() => beside(first)}><PanelRightIcon /></Icon>}
    </header>
  );
}
