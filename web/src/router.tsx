/* The addresses of the app. Which chat, panel or setting is open is read from the same address by lib/nav.ts. */
import { createRootRoute, createRoute, createRouter, Link, Navigate, Outlet } from '@tanstack/react-router';
import type { FunctionComponent } from 'react';
import { why } from '@/lib/api';
import { isSignedOut, useMe } from '@/lib/data';
import { address, PATHS } from '@/lib/nav';
import { Chat } from '@/parts/chat';
import { AllChats } from '@/parts/chats';
import { Folder } from '@/parts/folder';
import { Login } from '@/parts/login';
import { Notes } from '@/parts/notes';
import { Away, Jobs, Needs, Todos } from '@/parts/pages';
import { Projects } from '@/parts/projects';
import { Requests } from '@/parts/requests';
import { Agents, Apps, Runs, Tests } from '@/parts/studio';
import { Settings } from '@/shell/settings';
import { Shell } from '@/shell/shell';
import { Button, Empty } from '@/ui';

/** Lets in who is signed in; everybody else goes to the login page, and comes back to where they wanted to go. */
function Gate() {
  const me = useMe();
  if (isSignedOut(me.error)) {
    const wanted = address.location.pathname + address.location.search;
    return <Navigate to="/login" search={wanted === '/' ? {} : { next: wanted }} replace />;
  }
  if (me.data) return <Shell />;
  return <div className="ks min-h-dvh">{me.error && <Empty>{why(me.error)}<br /><Button className="mt-4" onClick={() => void me.refetch()}>Try again</Button></Empty>}</div>;
}
const Nowhere = () => <Empty>There is no page at this address. <Link to="/" className="text-accent underline underline-offset-2">Start a chat</Link> instead.</Empty>;

const root = createRootRoute({ component: Outlet, notFoundComponent: () => <div className="ks min-h-dvh"><Nowhere /></div> });
const login = createRoute({ getParentRoute: () => root, path: PATHS.login, component: Login });
const inside = createRoute({ getParentRoute: () => root, id: 'inside', component: Gate });
const at = (path: string, component: FunctionComponent) => createRoute({ getParentRoute: () => inside, path, component });

const PAGES: [string, FunctionComponent][] = [
  ['chats', AllChats], ['agents', Agents], ['apps', Apps], ['runs', Runs], ['tests', Tests], ['jobs', Jobs], ['away', Away],
  ['folder', Folder], ['notes', Notes], ['todos', Todos], ['projects', Projects], ['needs', Needs], ['requests', Requests],
];
export const router = createRouter({
  history: address,
  routeTree: root.addChildren([
    login,
    inside.addChildren([
      at('/', Chat), at('/chat/$chat', Chat), ...PAGES.map(([page, component]) => at(PATHS[page], component)),
      at('/library', () => <Navigate to={PATHS.folder} replace />), at('/settings', Settings), at('/settings/$page', Settings), at('$', Nowhere),
    ]),
  ]),
});
