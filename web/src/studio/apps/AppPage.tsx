/* One app: how it is reached, what its tools say and which of them agents may have, and the agents that use it. */
import { PencilIcon, RefreshCwIcon, Trash2Icon } from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Refused, why } from '@/lib/api';
import { acceptApp, saveApp, removeApp, testApp, useApp, type App, type Tested } from '@/lib/data';
import { count } from '@/lib/format';
import { Button, Empty, Lines, Page, Section } from '@/ui';
import { sure } from '@/ui/ask';
import { AppForm } from './Connect';
import { acceptBody, checkedAtStart, saidToRead, takenBack, withRead } from './model';
import { AcceptNote, AgentLink, ToolList } from './Tools';

const TRANSPORT = { streamable_http: 'Streamable HTTP', sse: 'SSE', program: 'A program' } as const;

export function AppPage({ name }: { name: string }) {
  const { data: app, error } = useApp(name);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [changing, setChanging] = useState(false);
  const [tested, setTested] = useState<Tested | null>(null);
  /** The tools that agents get once accepted: the admin's choice from the start, then as they last chose. */
  const [checked, setChecked] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<ReactNode>(null);
  /** Why the removal was refused: said beside its button, where the person just was. */
  const [refused, setRefused] = useState<ReactNode>(null);
  const back = { say: 'Apps', go: () => void navigate({ to: '/apps' }) };
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['app', name] });
    void qc.invalidateQueries({ queryKey: ['apps'] });
    void qc.invalidateQueries({ queryKey: ['agent-parts'] });
  };

  /** Asks the server now. Nothing is changed by it. */
  const look = useCallback(async () => {
    setBusy(true);
    setNote(null);
    try {
      const found = await testApp(name);
      qc.setQueryData(['tested', name], { ok: found.ok, problem: found.problem }); // the list says it too
      setTested(found);
      // a tool that changed is left out again: it is given only when somebody checks it anew
      setChecked(was => (was ?? checkedAtStart(found.tools)).filter(n => found.tools.find(t => t.name === n)?.state !== 'changed'));
    } catch (e) {
      setNote(why(e));
    } finally {
      setBusy(false);
    }
  }, [name, qc]);
  // Its tools are looked at once when the page opens, the project's own are not asked
  useEffect(() => {
    if (app?.source === 'running') void look();
  }, [app?.source, look]);

  if (error) return <Page title={name} back={back}><Empty>{why(error)}</Empty></Page>;
  if (!app) return <Page title={name} back={back}><Lines /></Page>;
  const from = app.source === 'files';
  const toggle = (tool: string, on: boolean) =>
    setChecked(was => (on ? [...(was ?? []), tool] : (was ?? []).filter(t => t !== tool)));
  const give = acceptBody(tested?.tools ?? [], checked ?? []);
  const same = !tested || (Object.keys(give).length === (app.accepted?.length ?? 0) && Object.keys(give).every(n => app.accepted?.includes(n))
    && tested.tools.every(t => !(t.name in give) || t.state === 'accepted'));

  const accept = async () => {
    setBusy(true);
    setNote(null);
    try {
      const found = await acceptApp(name, give);
      setTested(found);
      setChecked(checkedAtStart(found.tools));
      refresh();
      toast(Object.keys(give).length ? `${count(Object.keys(give).length, 'tool')} accepted.` : 'Every tool is taken back.');
    } catch (e) {
      if (e instanceof Refused && e.code === 'mcp.changed') {
        setNote('Its tools changed since you looked, so they are looked at again. Check them before you accept.');
        await look();
      } else setNote(why(e));
    } finally {
      setBusy(false);
    }
  };

  const setReads = async (tools: string[], on: boolean) => {
    setBusy(true);
    setNote(null);
    try {
      // Only `reads` changes: the tools that were accepted stay accepted
      await saveApp(name, { url: app.url ?? '', transport: app.transport === 'sse' ? 'sse' : 'streamable_http',
        reads: tools.reduce((reads, tool) => withRead(reads, tool, on), app.reads), timeout: app.timeout, based_on: app.version });
      refresh();
      await look();
    } catch (e) {
      setNote(clash(e));
    } finally {
      setBusy(false);
    }
  };

  const readers = saidToRead(tested?.tools ?? [], checked ?? []);
  const takeReaders = async () => {
    const more = tested?.tools.filter(t => readers.includes(t.name) && !t.reads).map(t => t.name) ?? [];
    setChecked(was => [...new Set([...(was ?? []), ...readers])]);
    if (more.length) await setReads(more, true);
  };

  const remove = async () => {
    if (!(await sure(`Remove ${name}?`, 'Agents lose its tools at once, and its key is deleted with it.', 'Remove app'))) return;
    setRefused(null);
    try {
      await removeApp(name, app.version);
      toast(`${name} is removed.`);
      qc.removeQueries({ queryKey: ['app', name] }); // no read of it, now gone
      void navigate({ to: '/apps' });
      refresh();
    } catch (e) {
      refresh();
      setRefused(e instanceof Refused && e.code === 'mcp.in_use' ? <InUse names={app.used_by} /> : clash(e));
    }
  };

  return (
    <Page title={app.name} back={back} buttons={!from && <Button look="line" disabled={busy} onClick={() => void look()}><RefreshCwIcon /> Test</Button>}>
      {app.problem && <p role="alert" className="rounded-lg bg-warn-soft px-3 py-2 text-[13px] text-pretty text-warn">{app.problem}</p>}
      {note && <p role="alert" className="text-[13px] text-pretty text-bad">{note}</p>}
      <Section title="Connection" end={!from && !changing && <Button small look="quiet" onClick={() => setChanging(true)}><PencilIcon /> Change</Button>}>
        {changing ? (
          <AppForm of={app} close={() => setChanging(false)} saved={() => (setChanging(false), setTested(null), setChecked(null), void look())} />
        ) : <Connection app={app} />}
      </Section>
      <Section title="Tools" n={tested?.ok ? tested.tools.length : undefined}>
        {from ? (
          <p className="text-pretty text-quiet">Its tools come from the project’s files, where they are set, and are not looked at here.</p>
        ) : !tested ? (
          busy ? <Lines n={2} /> : <p className="text-quiet">Its tools are not looked at yet.</p>
        ) : !tested.ok ? (
          <div className="grid gap-1 rounded-lg border border-bad/40 p-3 text-[13px] text-pretty">
            <p className="font-medium text-bad">Its tools can’t be read: {tested.problem}</p>
            <p className="text-quiet">Change the address or the key, then test again. Nothing reaches an agent until its tools can be read.</p>
          </div>
        ) : (
          <div className="grid gap-3">
            <p className="text-[12.5px] text-pretty text-quiet">
              Give to agents: an accepted tool is what agents get. Reads: yours to say, and the only word that lets a tool run without a yes. Its own hints are only what the server claims.
            </p>
            {readers.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Button small look="line" disabled={busy} onClick={() => void takeReaders()}>Choose the {count(readers.length, 'tool')} said to only read</Button>
                <span className="text-[12.5px] text-pretty text-quiet">Only for a server you trust: agents then call them without a yes, once you accept.</span>
              </div>
            )}
            <ToolList tools={tested.tools} checked={checked ?? []} toggle={toggle} reads={app.reads} setReads={(tool, on) => void setReads([tool], on)} busy={busy} />
            <div className="grid gap-2 border-t pt-3">
              <AcceptNote give={Object.keys(give).length} back={takenBack(app.accepted, give)} />
              <div>
                <Button look="solid" disabled={busy || same} onClick={() => void accept()}>
                  {Object.keys(give).length ? `Accept ${count(Object.keys(give).length, 'tool')}` : 'Take every tool back'}
                </Button>
              </div>
              <p className="text-[12.5px] text-pretty text-quiet">
                Every tool that is not under reads waits for a person’s yes each time an agent calls it, whatever the server says of it.
              </p>
            </div>
          </div>
        )}
      </Section>
      <Section title="Used by" n={app.used_by.length || undefined}>
        {app.used_by.length ? <p className="text-pretty">{app.used_by.map((n, i) => <span key={n}>{i > 0 && ', '}<AgentLink name={n} /></span>)}</p> : (
          <p className="text-quiet">No agent uses it yet. Choose it for an agent on that agent’s page.</p>
        )}
        <p className="text-[12.5px] text-pretty text-quiet">Everybody who uses one of these agents works with this app’s one key.</p>
      </Section>
      {!from && (
        <div className="grid justify-items-end gap-2 border-t pt-4">
          {refused && <p role="alert" className="max-w-[60ch] text-right text-[13px] text-pretty text-bad">{refused}</p>}
          <Button look="quiet" onClick={() => void remove()}><Trash2Icon /> Remove app</Button>
        </div>
      )}
    </Page>
  );
}

/** The server's refusals that a page can say in a line. A clash asks to read it again. */
function clash(e: unknown): string {
  if (e instanceof Refused && e.code === 'mcp.changed') return 'Somebody changed this app meanwhile. It is read again: try once more.';
  return why(e);
}

function InUse({ names }: { names: string[] }) {
  return (
    <span className="block">
      Remove is refused while agents use it. Take the app out of {names.length === 1 ? 'this agent' : 'these agents'} first: {names.map((n, i) => <span key={n}>{i > 0 && ', '}<AgentLink name={n} /></span>)}.
    </span>
  );
}

function Connection({ app }: { app: App }) {
  const kept = app.headers.some(h => h.toLowerCase() === 'authorization');
  const others = app.headers.filter(h => h.toLowerCase() !== 'authorization');
  return (
    <div className="grid gap-2 text-[13.5px]">
      {app.source === 'files' && <p className="text-pretty text-quiet">This app is in the project’s files. Change it there, not here.</p>}
      <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-[9rem_minmax(0,1fr)]">
        <dt className="text-quiet">Address</dt><dd className="break-all">{app.url ?? 'A program of the project’s files'}</dd>
        <dt className="text-quiet">Transport</dt><dd>{TRANSPORT[app.transport]}</dd>
        <dt className="text-quiet">Key</dt><dd>{kept ? 'Kept, and never shown. Change it to replace it.' : 'None'}</dd>
        <dt className="text-quiet">Other headers</dt><dd>{others.length ? others.join(', ') : 'None'}</dd>
      </dl>
    </div>
  );
}
