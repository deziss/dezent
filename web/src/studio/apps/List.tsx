/* Every app there is: those connected here, and those of the project's files, which are only shown. */
import { PlusIcon } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { why } from '@/lib/api';
import { type App, useApps } from '@/lib/data';
import { count } from '@/lib/format';
import { Button, Empty, Lines, Page } from '@/ui';
import { AppForm } from './Connect';

export function AppsList() {
  const { data, error } = useApps();
  const [adds, setAdds] = useState(false);
  const navigate = useNavigate();
  return (
    <Page title="Apps" buttons={!adds && data && <Button look="solid" onClick={() => setAdds(true)}><PlusIcon /> Connect an app</Button>}>
      <p className="max-w-[62ch] text-pretty text-quiet">
        An app is an MCP server with an address. Its tools reach an agent only once you accept them, and only those you mark as reads run without a yes.
      </p>
      {adds && <AppForm close={() => setAdds(false)} saved={name => void navigate({ to: '/apps/$name', params: { name } })} />}
      {error ? <Empty>{why(error)}</Empty> : !data ? <Lines /> : (
        <section aria-label="Apps" className="grid gap-3">
          {!data.lasting && <p className="rounded-lg border bg-soft px-3 py-2 text-[12.5px] text-pretty text-quiet">Apps connected here last until the server restarts: this server keeps no database.</p>}
          {data.servers.length ? (
            <ul>{data.servers.map(app => <AppLine key={app.name} of={app} />)}</ul>
          ) : (
            <Empty>No app is connected yet. Connect one to give your agents its tools.</Empty>
          )}
        </section>
      )}
    </Page>
  );
}

/** Where an app is, in a word: its host and path, never a query (there is none). */
export function whereOf(app: App): string {
  if (!app.url) return app.transport === 'program' ? 'A program of the project’s files' : 'No address';
  try {
    const at = new URL(app.url);
    return `${at.host}${at.pathname === '/' ? '' : at.pathname}`;
  } catch {
    return app.url;
  }
}

function AppLine({ of: app }: { of: App }) {
  const from = app.source === 'files';
  // the last test of this browser, if there was one: the server keeps no result of its own
  const last = useQueryClient().getQueryData<{ ok: boolean; problem: string | null }>(['tested', app.name]);
  const trouble = app.problem ?? (last && !last.ok ? `Its tools could not be read at the last test: ${last.problem}` : null);
  const accepted = app.accepted === null ? null : app.accepted.length;
  return (
    <li className="border-b last:border-0">
      <Link to="/apps/$name" params={{ name: app.name }} className="-mx-2 grid gap-1 rounded-lg px-2 py-3 transition-colors hover:bg-soft sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4">
        <span className="grid min-w-0 gap-0.5">
          <span className="flex min-w-0 items-center gap-2 font-medium">
            <span className="truncate">{app.name}</span>
            {from && <span className="shrink-0 rounded-full bg-soft px-2 py-0.5 text-[11.5px] font-normal text-quiet">From the project’s files</span>}
          </span>
          <span className="truncate text-[12.5px] text-quiet">{whereOf(app)}</span>
          {trouble && <span className="line-clamp-2 text-[12.5px] text-pretty text-bad">{trouble}</span>}
        </span>
        <span className="flex flex-wrap gap-x-4 gap-y-0.5 text-[12.5px] text-quiet sm:justify-end sm:text-right">
          <span className={accepted === 0 ? 'text-warn' : undefined}>
            {accepted === null ? 'Tools in the files' : accepted === 0 ? 'No tool accepted yet' : `${count(accepted, 'tool')} accepted`}
          </span>
          <span>{app.used_by.length ? `Used by ${count(app.used_by.length, 'agent')}` : 'Used by no agent'}</span>
        </span>
      </Link>
    </li>
  );
}
