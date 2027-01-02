/* Every place of the app: the sections of the menu with their pages, and the pages of the settings. */
import {
  ActivityIcon, AlarmClockIcon, AppWindowIcon, BellIcon, BotIcon, HeadsetIcon, BrainIcon, FlaskConicalIcon, FolderKanbanIcon, GaugeIcon, GlobeIcon, InboxIcon, LibraryIcon, MessageSquareIcon, PlugIcon, SettingsIcon, ShieldCheckIcon,
  SlidersHorizontalIcon, SparklesIcon, UsersIcon, WaypointsIcon, type LucideIcon,
} from 'lucide-react';
import type { ComponentType } from 'react';
import type { PartId } from '@/lib/config';
import { useCan, useMe, useParts } from '@/lib/data';
import { Accounts } from '@/parts/accounts';
import { Browser } from '@/parts/browser';
import { Memory } from '@/parts/pages';
import { People } from '@/parts/people';
import { General, Permissions } from '@/parts/settings';
import { Telling } from '@/parts/telling';
import { Usage } from '@/parts/usage';

interface Place {
  id: string;
  name: string;
  /** Its name among the views of its section. */
  view?: string;
  /** The part it belongs to; none: it is always there. */
  part?: PartId;
  /** What the server has to let this person do. */
  needs?: string;
}
export interface Section {
  name: string;
  Icon: LucideIcon;
  /** Places that belong together stand side by side over the page. */
  places: Place[];
  words?: string;
}
export const NEEDS: Section = { name: 'Needs you', Icon: InboxIcon, places: [{ id: 'needs', name: 'Needs you', view: 'Waiting', part: 'needs' }, { id: 'requests', name: 'Requests', part: 'requests' }] };
export const SECTIONS: Section[] = [
  { name: 'Chat', Icon: MessageSquareIcon, places: [{ id: 'chat', name: 'New chat' }], words: 'ask' },
  { name: 'Assistant', Icon: HeadsetIcon, places: [{ id: 'assistant', name: 'Assistant', part: 'assistant' }], words: 'background work lasting chat' },
  { name: 'Bots', Icon: BotIcon, places: [{ id: 'bots', name: 'Bots', part: 'bots' }], words: 'own group chat teammate' },
  { name: 'Projects', Icon: FolderKanbanIcon, places: [{ id: 'projects', name: 'Projects', part: 'projects' }], words: 'instructions files chats together' },
  { name: 'Agents', Icon: WaypointsIcon, places: [{ id: 'agents', name: 'Agents', needs: 'agent_editing' }] },
  { name: 'Skills', Icon: SparklesIcon, places: [{ id: 'skills', name: 'Team', part: 'skills' }, { id: 'yours', name: 'Yours', part: 'skills' }] },
  { name: 'Apps', Icon: AppWindowIcon, places: [{ id: 'apps', name: 'Apps', needs: 'mcp_editing' }] },
  { name: 'Runs', Icon: ActivityIcon, places: [{ id: 'runs', name: 'Runs', needs: 'feedback_review' }] },
  { name: 'Tests', Icon: FlaskConicalIcon, places: [{ id: 'tests', name: 'Tests', needs: 'agent_editing' }] },
  { name: 'Jobs', Icon: AlarmClockIcon, places: [{ id: 'jobs', name: 'Jobs', view: 'Scheduled', part: 'jobs' }, { id: 'away', name: 'While you were away', part: 'away' }] },
  { name: 'Library', Icon: LibraryIcon, places: [
    { id: 'folder', name: 'Files', part: 'folder' }, { id: 'notes', name: 'Notes', part: 'notes' }, { id: 'todos', name: 'To-dos', part: 'todos' }, { id: 'media', name: 'Media' }, { id: 'watch', name: 'Watch' }] },
];
/** The pages of a section that are there for this person. Jobs that were done while one was away are nothing without jobs. */
export function usePlaces() {
  const has = useParts();
  const can = useCan();
  return (s: Section) => {
    const open = s.places.filter(p => (!p.part || has(p.part)) && (!p.needs || can(p.needs)));
    return s.name === 'Jobs' && !has('jobs') ? [] : open;
  };
}

export interface Setting {
  id: string;
  name: string;
  Icon: LucideIcon;
  Page: ComponentType;
  /** Other words it is found by. */
  words: string;
  part?: PartId;
  /** One of these the server has to have. */
  needs?: string[];
  admins?: boolean;
}
const SETTINGS: { name: string; of: Setting[] }[] = [
  { name: 'You', of: [
    { id: 'general', name: 'General', Icon: SlidersHorizontalIcon, Page: General, words: 'appearance light dark theme language time zone voice' },
    { id: 'notifications', name: 'Notifications', Icon: BellIcon, Page: Telling, words: 'morning brief messages quiet hours' },
    { id: 'memory', name: 'Memory', part: 'memory', Icon: BrainIcon, Page: Memory, words: 'instructions learn remember forget about you' },
    { id: 'accounts', name: 'Accounts', needs: ['accounts', 'chat_apps'], Icon: PlugIcon, Page: Accounts, words: 'mail calendar connect telegram' },
    { id: 'browser', name: 'Browser', part: 'computer', Icon: GlobeIcon, Page: Browser, words: 'captchas sites sign-ins web clear' },
    { id: 'rules', name: 'Permissions', needs: ['rules'], Icon: ShieldCheckIcon, Page: Permissions, words: 'ask first allow never tools approval' },
    { id: 'usage', name: 'Usage', needs: ['spending'], Icon: GaugeIcon, Page: Usage, words: 'tokens cost limit' },
  ] },
  { name: 'Everybody here', of: [{ id: 'people', name: 'People', Icon: UsersIcon, Page: People, words: 'team members invite admin role access', admins: true }] },
];
export const SETTINGS_ICON = SettingsIcon;
/** The pages of the settings for this person. */
export function useSettings() {
  const has = useParts();
  const can = useCan();
  const { data: me } = useMe();
  return SETTINGS.map(g => ({ ...g, of: g.of.filter(p => (!p.part || has(p.part)) && (!p.needs || p.needs.some(n => can(n))) && (!p.admins || me?.role === 'admin')) })).filter(g => g.of.length);
}
