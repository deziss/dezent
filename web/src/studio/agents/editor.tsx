/* One agent: its form, the raw view of the same document, the team, a try, and its history. The draft lives here, so every view
   changes the same thing. Saved agents are only replaced by what somebody saved after this page was opened when the draft
   has no text of its own in it: otherwise the person is asked, and their text is kept. */
import { MessageSquareIcon, RotateCcwIcon, Trash2Icon } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { toast } from 'sonner';
import { call, Refused, why } from '@/lib/api';
import { useAgents, useDo, client } from '@/lib/data';
import { checkDraft, saveDraft, useAgentParts, useSpec, type Checked, type Doc, type One, type Parts } from '@/lib/data/specs';
import { newChat } from '@/lib/chat';
import { go } from '@/lib/nav';
import { Area, Button, Empty, Lines, Page, Pills, Sure } from '@/ui';
import { LeaveNotice, Notice, useLeaving } from '@/studio/notice';
import { Figure } from '@/ui/figure';
import { Form } from './form';
import { CopyForm } from './copy';
import { clearSeed, seedOf } from './seed';
import { blank, fromRaw, problemsByField, same, tidy, toRaw } from './draft';
import { KIND_WORDS, SOURCE_WORDS } from './list';
import { Problems, Tag } from './parts';
import type { Problem } from '@/lib/data/specs';
import { History } from './history';
import { Try } from './try';

/** The team canvas is a large library: it is fetched only when a person opens the Team view. */
const Team = lazy(() => import('./team'));
const VIEWS: [string, string][] = [['form', 'Edit'], ['raw', 'Raw'], ['team', 'Team'], ['try', 'Try it'], ['history', 'History']];
type View = (typeof VIEWS)[number][0];

export default function AgentEditor({ name }: { name: string }) {
  const spec = useSpec(name);
  const parts = useAgentParts();
  const served = useAgents();
  const to = useNavigate();
  const back = { say: 'All agents', go: () => void to({ to: '/agents' }) };
  const missing = spec.error instanceof Refused && spec.error.status === 404;
  if (spec.error && !missing) return <Page title={name} back={back}><Empty>{why(spec.error)}</Empty></Page>;
  if (!parts.data || parts.error || (!spec.data && !missing)) {
    return <Page title={name} back={back}>{parts.error ? <Empty>{why(parts.error)}</Empty> : <Lines />}</Page>;
  }
  return (
    <Editing key={name} name={name} saved={spec.data ?? null} seed={spec.data ? undefined : seedOf(name)} parts={parts.data} served={!!served.data?.some(a => a.name === name)} />
  );
}

/** What the editor is based on: the version it read, and the document of that version. */
interface Base {
  version: number;
  doc: Doc;
  summary: One | null;
}
const start = (saved: One | null): Base => (saved ? { version: saved.version, doc: saved.spec, summary: saved } : { version: 0, doc: blank(), summary: null });

interface Props {
  name: string;
  saved: One | null;
  /** A document handed over for an agent that is not saved yet: it is the draft, and the base is empty. */
  seed?: Doc;
  parts: Parts;
  served: boolean;
}

function Editing({ name, saved, seed, parts, served }: Props) {
  const to = useNavigate();
  const act = useDo();
  const [base, setBase] = useState<Base>(() => start(saved));
  const [draft, setDraft] = useState<Doc>(() => seed ?? base.doc);
  const [raw, setRaw] = useState(() => toRaw(seed ?? base.doc));
  const [copying, setCopying] = useState(false);
  const [rawError, setRawError] = useState<string | null>(null);
  const [view, setView] = useState<View>('form');
  const [checked, setChecked] = useState<Checked | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [kept, setKept] = useState<Doc | null>(null);
  const [conflict, setConflict] = useState(false);
  /** Why the save was refused because a suite has not passed yet: shown, and the suites are where it leads. */
  const [needsTests, setNeedsTests] = useState<string | null>(null);

  const dirty = !same(draft, base.doc) || rawError !== null;
  const summary = base.summary;
  const fixed = !!summary?.fixed;
  const problems = tidy(name, checked?.problems ?? []);
  const by = problemsByField(name, problems);
  const blocked = problems.length > 0 || rawError !== null || checked?.ok === false;
  /** A newer version saved by somebody else, seen while this page has text of its own. */
  const newer = dirty && saved && saved.version !== base.version ? saved : null;

  /** Keeps the draft and the raw text the same: a change made in one is shown in the other. */
  const changeDoc = (doc: Doc) => {
    setDraft(doc);
    setRaw(toRaw(doc));
    setRawError(null);
  };
  const changeRaw = (text: string) => {
    setRaw(text);
    const read = fromRaw(text);
    if ('doc' in read) {
      setDraft(read.doc);
      setRawError(null);
    } else setRawError(read.error);
  };

  // A saved version that nobody is editing against is taken over at once; with text of one's own it waits for the person.
  useEffect(() => {
    if (!saved || saved.version === base.version || dirty) return;
    setBase(start(saved));
    changeDoc(saved.spec);
    setConflict(false);
  }, [saved, base.version, dirty]);

  // The check runs a moment after the last change, and only the newest answer is kept.
  useEffect(() => {
    if (rawError !== null) return;
    const ask = new AbortController();
    const timer = setTimeout(() => {
      checkDraft(name, draft, ask.signal).then(setChecked, () => undefined);
    }, 500);
    return () => {
      clearTimeout(timer);
      ask.abort();
    };
  }, [draft, name, rawError]);

  // Leaving with text that is not saved is asked about, from inside the app and from the browser's own buttons.
  const latest = useRef(draft);
  useEffect(() => {
    latest.current = draft;
  });
  const leaving = useLeaving(dirty);

  const save = async () => {
    setSaving(true);
    const sent = draft;
    try {
      await saveDraft(name, sent, base.version, note.trim() || null);
      const fresh = await call<One>(`/agents/specs/${encodeURIComponent(name)}`);
      setBase(start(fresh));
      if (same(latest.current, sent)) changeDoc(fresh.spec);
      setNote('');
      setKept(null);
      setConflict(false);
      setNeedsTests(null);
      clearSeed(name);
      toast(`Saved. This is version ${fresh.version} and it is used from the next question on.`);
      void client.invalidateQueries({ predicate: q => ['specs', 'spec', 'versions', 'agent-parts'].includes(String(q.queryKey[0])) });
      if (!served) void client.invalidateQueries({ queryKey: ['agents'] });
    } catch (e) {
      if (e instanceof Refused && e.status === 409) {
        setConflict(true);
        void client.invalidateQueries({ queryKey: ['spec', name] });
        toast.error('Somebody saved this agent while you were editing. Your text is still here.');
      } else if (e instanceof Refused && (e.code === 'tests.not_passed' || e.problems.some(p => p.code === 'tests.not_passed'))) {
        // the server says it either as the refusal or as one of its problems
        setNeedsTests(e.problems.find(p => p.code === 'tests.not_passed')?.message ?? why(e));
        setView('try');
      } else toast.error(why(e));
    } finally {
      setSaving(false);
    }
  };

  /** Takes the newer version, and keeps the text of this page as it was, to put back. */
  const loadNewer = () => {
    if (!newer) return;
    setKept(draft);
    setBase(start(newer));
    changeDoc(newer.spec);
    setConflict(false);
  };
  const keepMine = () => {
    if (!newer) return;
    setBase(start(newer));
    setConflict(false);
    toast('Your text will replace the newer version when you save.');
  };

  const talk = () => {
    newChat(null, null, name);
    go({ page: 'chat', chat: null, panel: null });
  };

  const discard = () => {
    changeDoc(base.doc);
    setNote('');
  };

  return (
    <Page title={summary?.label || name} back={{ say: 'All agents', go: () => void to({ to: '/agents' }) }}>
      <header className="grid gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Figure of={name} mood={saving ? 'working' : 'idle'} size={28} />
          <div className="min-w-0">
            {summary?.label && summary.label !== name && <p className="truncate text-[12.5px]">{name}</p>}
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-quiet">
              <span>{KIND_WORDS[String(draft.kind)] ?? String(draft.kind ?? 'Kind not set')}</span>
              {summary && <span>· {SOURCE_WORDS[summary.source]}</span>}
              {summary && <span className="nums">· {summary.version ? `version ${summary.version}` : 'version from the files'}</span>}
              {summary?.source === 'files' && <span>· a change here is saved as a new version</span>}
            </p>
          </div>
        </div>
        {fixed && <Notice tone="bad">This agent can only be changed in code: {summary?.fixed}. You can read it here.</Notice>}
        <LeaveNotice leaving={leaving} />
        {needsTests && (
          <Notice tone="warn">
            <span className="grid gap-2">
              <span>{needsTests}</span>
              <span className="flex flex-wrap gap-2">
                <Button small look="line" onClick={() => setView('try')}>Run the suites here</Button>
                <Link to="/tests" search={{ agent: name }} className="inline-flex h-8 items-center rounded-lg border bg-card px-3 text-[12.5px] font-medium hover:border-quiet/45">Open the tests of this agent</Link>
              </span>
            </span>
          </Notice>
        )}
        {newer && (
          <Notice tone="warn">
            <span className="grid gap-2">
              <span>Somebody saved version {newer.version} of this agent after you opened it. Your text is still here.</span>
              <span className="flex flex-wrap gap-2">
                <Button small look="line" onClick={loadNewer}>Load the newer one</Button>
                <Button small look="line" onClick={keepMine}>Keep my text and save over it</Button>
              </span>
            </span>
          </Notice>
        )}
        {conflict && !newer && <Notice tone="warn">Somebody saved this agent meanwhile. Save again once you have looked at it.</Notice>}
        {kept && (
          <Notice tone="warn">
            <span className="flex flex-wrap items-center gap-2">The text you had is set aside as it was.
              <Button small look="line" onClick={() => (changeDoc(kept), setKept(null))}>Put my text back</Button>
            </span>
          </Notice>
        )}
        {copying && <CopyForm doc={draft} close={() => setCopying(false)} />}
        {by.get('') && <Problems list={by.get('') ?? []} />}
        <div className="sticky top-0 z-10 -mx-1 flex flex-wrap items-end gap-2 bg-ground/95 py-2 backdrop-blur max-sm:static max-sm:bg-transparent">
          <label className="grid min-w-0 flex-1 basis-48 gap-1 text-[12.5px] text-quiet">What changed, for the history (optional)
            <input aria-label="What changed, for the history" value={note} onChange={e => setNote(e.target.value)} maxLength={300} disabled={fixed}
              placeholder="e.g. shorter answers" className="h-9 w-full rounded-lg border bg-card px-3 text-[14px] text-ink placeholder:text-quiet focus:border-accent focus:outline-none" />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            {dirty && <Button look="quiet" small onClick={() => void act(async () => discard())}>Discard changes</Button>}
            {summary && <Button look="line" small onClick={() => setCopying(v => !v)} aria-expanded={copying}>Make a copy</Button>}
            <Button look="line" disabled={!served || dirty} title={!served ? 'People can talk to agents that are served. Save it first.' : dirty ? 'Save first, so that the chat uses this version' : undefined} onClick={talk}>
              <MessageSquareIcon /> Talk to it
            </Button>
            <Button look="solid" disabled={!dirty || saving || fixed || blocked} onClick={() => void save()}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </div>
          {(dirty || blocked) && (
            <p className="w-full text-[12.5px] text-quiet">
              {rawError ? 'The raw text is not complete yet, so these changes are not in the draft.' : blocked ? 'Fix what is marked before saving.' : `${summary ? 'Not saved yet.' : 'A new agent, not saved yet.'}`}
            </p>
          )}
        </div>
      </header>
      <Pills name="Agent views" of={VIEWS} value={view} go={id => setView(id as View)} />
      <fieldset disabled={fixed && view !== 'raw'} className="contents">
        {view === 'form' && <Form name={name} doc={draft} parts={parts} by={by} set={changeDoc} fixed={fixed} />}
        {view === 'raw' && <RawView text={raw} error={rawError} problems={problems} fixed={fixed} change={changeRaw} />}
        {view === 'team' && <Suspense fallback={<Lines />}><Team name={name} doc={draft} parts={parts} set={changeDoc} fixed={fixed} /></Suspense>}
        {view === 'try' && <Try name={name} doc={draft} parts={parts} ready={!blocked} />}
        {view === 'history' && <History name={name} saved={saved} dirty={dirty} />}
      </fieldset>
      {summary && view !== 'history' && <Danger name={name} summary={summary} />}
    </Page>
  );
}

function RawView({ text, error, problems, fixed, change }: { text: string; error: string | null; problems: Problem[]; fixed: boolean; change: (text: string) => void }) {
  return (
    <div className="grid gap-2">
      <p className="text-[12.5px] text-pretty text-quiet">The same agent as the form shows, written out. Settings that the form does not show are kept as they are.</p>
      <Area aria-label="Raw agent" rows={18} spellCheck={false} value={text} readOnly={fixed} onChange={e => change(e.target.value)}
        className="font-mono text-[12.5px] leading-relaxed" aria-invalid={!!error} />
      {error && <p className="text-[13px] text-pretty text-bad">{error}</p>}
      {/* The form shows these at their fields; here they are listed, since the fields are not on the page. */}
      <Problems list={problems} />
    </div>
  );
}

/** Taking an agent away is the only thing here that can't be undone. The button for it is shown only where the server allows. */
function Danger({ name, summary }: { name: string; summary: One }) {
  const act = useDo();
  const to = useNavigate();
  if (summary.source === 'files') return <p className="pt-2 text-[12.5px] text-quiet">This agent is in the project’s files. To take it away, remove it from the files.</p>;
  if (summary.source === 'edited') {
    return (
      <div className="flex flex-wrap items-center gap-2 border-t pt-4">
        <Tag>Changed here</Tag>
        <p className="text-[12.5px] text-quiet">It is in the project’s files; its changes can be dropped to go back to the file.</p>
        <Button small look="line" onClick={() => void act(() => call(`/agents/specs/${encodeURIComponent(name)}/rollback`, { json: { version: 0, based_on: summary.in_use, note: 'back to the file' } }), 'Back to the version in the files.')}>
          <RotateCcwIcon /> Go back to the file
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 border-t pt-4">
      <Sure name="Delete agent" icon={<Trash2Icon />} say="Delete it" go={() => void act(async () => {
        await call(`/agents/specs/${encodeURIComponent(name)}?based_on=${summary.in_use ?? 0}`, { method: 'DELETE' });
        void to({ to: '/agents' });
      }, 'Deleted. Its chats are kept.')} />
      <p className="text-[12.5px] text-quiet">Deleting takes the agent away for good. People can no longer talk to it, and its chats are kept.</p>
    </div>
  );
}

