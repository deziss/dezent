/* The menu: the sections, the last chats, and who is signed in. */
import { Link } from '@tanstack/react-router';
import { LogOutIcon, PanelLeftIcon, SearchIcon, SquarePenIcon, XIcon } from 'lucide-react';
import { why } from '@/lib/api';
import { newChat } from '@/lib/chat';
import { config } from '@/lib/config';
import { signOut, useChannels, useChats, useMe, useWaiting } from '@/lib/data';
import { cn } from '@/lib/format';
import { botOf, isAssistant, lastingPath } from '@/lib/lasting';
import { go, PATHS, usePlace } from '@/lib/nav';
import { Chats } from '@/parts/chats';
import { useFind } from '@/parts/find';
import { Bell } from '@/parts/notices';
import { Badge, Icon, Menu } from '@/ui';
import { Mark } from '@/ui/mark';
import { LINE } from './line';
import { NEEDS, SECTIONS, SETTINGS_ICON as SettingsIcon, usePlaces, type Section } from './places';

/** What a folded menu leaves out. */
const UNFOLDED = 'lg:group-data-folded/side:hidden';
const FOLDS = 'lg:group-data-folded/side:justify-center lg:group-data-folded/side:px-0';

export const startNew = () => (newChat(), go({ page: 'chat', chat: null, panel: null }));

export function Side({ close, fold }: { close: () => void; fold: () => void }) {
  const { page, chat } = usePlace();
  const places = usePlaces();
  const { data: waits } = useWaiting();
  const { data: channels = [] } = useChannels();
  const { data: chats, error } = useChats();
  const inOne = new Set(channels.flatMap(c => c.chats));
  const rest = chats?.filter(c => !c.pinned && !inOne.has(c.id) && !lastingPath(c.id)) ?? [] /* those have a place of their own */;
  const line = (s: Section, more = 0) => {
    const open = places(s);
    if (!open.length) return null;
    const lasting = page === 'chat' && chat ? (isAssistant(chat) ? 'Assistant' : botOf(chat) ? 'Bots' : undefined) : undefined;
    const here = lasting ? s.name === lasting : open.some(p => p.id === page) || (s.name === 'Chat' && page === 'chats');
    return (
      <Link key={s.name} to={PATHS[open[0].id] ?? '/'} title={s.name} aria-current={here ? 'page' : undefined} className={cn(LINE, FOLDS)} onClick={close}>
        <s.Icon /> <span className={cn('flex-1 truncate', UNFOLDED)}>{s.name}</span>
        <Badge n={more} className="lg:group-data-folded/side:absolute lg:group-data-folded/side:-top-1 lg:group-data-folded/side:right-0" />
      </Link>
    );
  };
  return (
    <nav aria-label={config().name} className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-13 shrink-0 items-center gap-0.5 pr-2 pl-4 lg:group-data-folded/side:h-auto lg:group-data-folded/side:flex-col lg:group-data-folded/side:gap-1 lg:group-data-folded/side:px-0 lg:group-data-folded/side:py-3">
        <Mark size={20} />
        <span className={cn('wide min-w-0 flex-1 truncate pl-2 text-[15.5px]', UNFOLDED)}>{config().name}</span>
        <Icon name="Search (⌘K)" className="size-8" onClick={() => (useFind.setState({ open: true }), close())}><SearchIcon /></Icon>
        <Icon name="New chat" className="size-8" onClick={() => (startNew(), close())}><SquarePenIcon /></Icon>
        <Icon name="Fold or unfold the menu" className="size-8 max-lg:hidden" onClick={fold}><PanelLeftIcon /></Icon>
        <Icon name="Close the menu" className="lg:hidden" onClick={close}><XIcon /></Icon>
      </header>
      <div className="grid shrink-0 gap-px px-2 pb-5">
        {(!!waits?.length || NEEDS.places.some(p => p.id === page)) && line(NEEDS, waits?.length)}
        {SECTIONS.map(s => line(s))}
        <Link to="/settings/$page" params={{ page: 'general' }} title="Settings" aria-current={page === 'settings' ? 'page' : undefined} className={cn(LINE, FOLDS)} onClick={close}><SettingsIcon /> <span className={UNFOLDED}>Settings</span></Link>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 lg:group-data-folded/side:invisible">
        {error ? <p className="px-3 text-[12.5px] text-quiet">{why(error)}</p> : (
          <>
            <Chats title="Pinned" of={chats?.filter(c => c.pinned) ?? []} close={close} />
            {channels.map(c => <Chats key={c.id} title={c.name} of={(chats ?? []).filter(x => !x.pinned && c.chats.includes(x.id))} close={close} />)}
            <Chats title="Recent chats" of={rest.slice(0, 25)} close={close} />
            {!!chats?.length && <Link to="/chats" className={LINE} onClick={close}>All chats</Link>}
          </>
        )}
      </div>
      <footer className="flex shrink-0 items-center gap-1 border-t p-2 lg:group-data-folded/side:flex-col"><Account /><Bell /></footer>
    </nav>
  );
}

function Account() {
  const { data: me } = useMe();
  if (!me) return <span className="flex-1" />;
  const name = me.name || me.email;
  return (
    <Menu align="start" choices={[
      { head: me.email, say: 'Settings', go: () => go({ settings: 'general' }) },
      ...(me.role === 'admin' ? [{ say: 'People', go: () => go({ settings: 'people' }) }] : []),
      // the AGPL asks that everybody who uses it over a network is offered its source: a changed copy links to its own
      { say: 'Source code', about: 'Dezent is free software (AGPL-3.0)', go: () => void window.open('https://github.com/deziss/dezent', '_blank', 'noopener') },
      { say: <><LogOutIcon /> Sign out</>, go: () => void signOut() },
    ]}>
      <button title={name} className={cn('flex h-9 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 text-left hover:bg-soft pointer-coarse:h-11', FOLDS)}>
        <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-md bg-accent-soft text-[12px] font-semibold text-accent">{name.charAt(0).toUpperCase()}</span>
        <span className={cn('truncate', UNFOLDED)}>{name}</span>
      </button>
    </Menu>
  );
}
