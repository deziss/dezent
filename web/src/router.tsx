/* The addresses of the app. Which chat, panel or setting is open is read from the same address by lib/nav.ts. */
import { createRootRoute, createRoute, createRouter, lazyRouteComponent, Link, Navigate, Outlet } from '@tanstack/react-router';
import type { FunctionComponent } from 'react';
import { why } from '@/lib/api';
import { isSignedOut, useMe } from '@/lib/data';
import { address, PATHS } from '@/lib/nav';
import { Assistant, Bots } from '@/parts/bots';
import { Chat } from '@/parts/chat';
import { AllChats } from '@/parts/chats';
import { Folder } from '@/parts/folder';
import { Media } from '@/parts/media';
import { MediaOne } from '@/parts/media-one';
import { Login } from '@/parts/login';
import { Notes } from '@/parts/notes';
import { Away, Needs, Todos } from '@/parts/pages';
import { Projects } from '@/parts/projects';
import { Requests } from '@/parts/requests';
import { Skills, TeamSkills } from '@/parts/skills';
import { Watch } from '@/parts/watch';
import { Settings } from '@/shell/settings';
import { Jobs } from '@/studio/jobs';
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
  ['assistant', Assistant], ['bots', Bots], ['chats', AllChats], ['jobs', Jobs], ['away', Away],
  ['folder', Folder], ['notes', Notes], ['todos', Todos], ['projects', Projects], ['needs', Needs], ['requests', Requests],
  ['skills', TeamSkills], ['yours', Skills], ['media', Media], ['watch', Watch],
];
/** The studio is fetched when somebody opens it: most people only chat. Each page has one thing of it open, or none (`$name`). */
const STUDIO: [string, () => Promise<{ default: FunctionComponent }>][] = [
  ['agents', () => import('@/studio/agents')], ['apps', () => import('@/studio/apps')], ['runs', () => import('@/studio/runs')], ['tests', () => import('@/studio/tests')],
];
const studio = STUDIO.flatMap(([page, from]) => {
  const component = lazyRouteComponent(from);
  return ['', '/$name'].map(one => createRoute({ getParentRoute: () => inside, path: PATHS[page] + one, component }));
});
/** One run of a suite: its own address under the tests, so it is not a suite named `runs`. */
const testRun = createRoute({ getParentRoute: () => inside, path: `${PATHS.tests}/runs/$run`, component: lazyRouteComponent(() => import('@/studio/tests')) });
export const router = createRouter({
  history: address,
  routeTree: root.addChildren([
    login,
    inside.addChildren([
      at('/', Chat), at('/chat/$chat', Chat), ...PAGES.map(([page, component]) => at(PATHS[page], component)), at(`${PATHS.media}/$item`, MediaOne), at(`${PATHS.bots}/$name`, Bots), at(`${PATHS.projects}/$name`, Projects), ...studio, testRun,
      at('/library/projects', () => <Navigate to={PATHS.projects} replace />), at('/library', () => <Navigate to={PATHS.folder} replace />), at('/settings', Settings), at('/settings/skills', () => <Navigate to={PATHS.yours} replace />), at('/settings/$page', Settings), at('$', Nowhere),
    ]),
  ]),
});
