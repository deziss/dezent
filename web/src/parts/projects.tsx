/* Projects: what several chats should know. How the person wants to be answered there, files, what is remembered for them
   alone, and the chats themselves. The server calls one a binder. Each has an address of its own. */
import { DownloadIcon, FileTextIcon, FolderKanbanIcon, PlusIcon, Trash2Icon, UploadIcon } from 'lucide-react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { call, send, why } from '@/lib/api';
import { newChat } from '@/lib/chat';
import { download, useCan, useDo, useParts, type ChatRow } from '@/lib/data';
import { cn, size } from '@/lib/format';
import { go, PATHS } from '@/lib/nav';
import { Area, Button, Empty, Field, Icon, Lines, Page, Row, Search, Section, Sure } from '@/ui';
import { sure } from '@/ui/ask';
import { ChatList } from './chats';
import { ProjectMemory } from './pages';

export interface Project {
  id: string;
  name: string;
  about: string;
  instructions: string;
}
export const useProjects = () => {
  const on = useCan()('binders');
  return useQuery({ queryKey: ['binders'], queryFn: () => call<Project[]>('/binders'), enabled: on });
};
/** The project that a chat is in, if any. */
export function useProjectOf(chat: string) {
  const { data: all = [] } = useProjects();
  const { data } = useQuery({ queryKey: ['binders', 'of', chat], queryFn: () => call<{ binder: string | null }>(`/threads/${encodeURIComponent(chat)}/binder`), enabled: all.length > 0 });
  return all.find(p => p.id === data?.binder);
}

/** From so many on they can be searched. */
const MANY = 8;
export function Projects() {
  const { name: open } = useParams({ strict: false }) as { name?: string };
  const { data, error } = useProjects();
  const [makes, setMakes] = useState(false);
  const [words, setWords] = useState('');
  const one = data?.find(p => p.id === open);
  if (one) return <One key={one.id} of={one} />;
  const found = data?.filter(p => `${p.name} ${p.about}`.toLowerCase().includes(words.trim().toLowerCase()));
  return (
    <Page title="Projects" buttons={!makes && <Button look="solid" onClick={() => setMakes(true)}><PlusIcon /> New project</Button>}>
      <p className="max-w-[62ch] text-pretty text-quiet">A project holds what several chats should know: how you want to be answered, your files, and what is remembered there.</p>
      {open && data && <Empty>This project is not there any more.</Empty>}
      {makes && <New close={() => setMakes(false)} />}
      {data && data.length >= MANY && <Search aria-label="Search your projects" placeholder="Search your projects" value={words} onChange={e => setWords(e.target.value)} />}
      {error ? <Empty>{why(error)}</Empty> : !found ? <Lines /> : found.length ? (
        <ul className="grid gap-3 sm:grid-cols-2">{found.map(p => (
          <li key={p.id}><Link to={`${PATHS.projects}/$name`} params={{ name: p.id }} className="grid size-full content-start gap-1 rounded-xl border bg-card p-4 text-left hover:bg-side">
            <FolderKanbanIcon className="mb-2 size-5 text-accent" /><span className="truncate font-semibold">{p.name}</span>
            <span className="line-clamp-2 text-[12.5px] text-pretty text-quiet">{p.about || p.instructions || 'No instructions yet'}</span>
          </Link></li>
        ))}</ul>
      ) : !makes && <Empty>{words.trim() ? 'No project has these words.' : 'No project yet.'}</Empty>}
    </Page>
  );
}

const line = 'grid gap-1 text-[12.5px] text-quiet';
function New({ close }: { close: () => void }) {
  const act = useDo();
  const to = useNavigate();
  const [busy, setBusy] = useState(false);
  return (
    <form className="grid gap-3 rounded-xl border bg-card p-4" onSubmit={async e => {
      e.preventDefault();
      const said = new FormData(e.currentTarget);
      const json = Object.fromEntries(['name', 'about', 'instructions'].map(k => [k, String(said.get(k)).trim()]));
      if (!json.name || busy) return;
      setBusy(true);
      const made = await act(() => call<Project>('/binders', { json }));
      setBusy(false);
      if (made) void to({ to: `${PATHS.projects}/$name`, params: { name: made.id } });
    }}>
      <label className={line}>Name<Field autoFocus name="name" required maxLength={80} placeholder="Spring launch" className="text-ink" /></label>
      <label className={line}>What it is about<Field name="about" maxLength={300} placeholder="The new pricing page and its announcement" className="text-ink" /></label>
      <label className={line}>Instructions<Area name="instructions" maxLength={4000} rows={3} placeholder="How its chats should be answered, such as: short, with the figures first" className="text-ink" /></label>
      <div className="flex justify-end gap-2"><Button look="quiet" onClick={close}>Cancel</Button><Button type="submit" look="solid" disabled={busy}>Make it</Button></div>
    </form>
  );
}

function One({ of: p }: { of: Project }) {
  const act = useDo();
  const to = useNavigate();
  const has = useParts();
  const back = () => void to({ to: PATHS.projects });
  const keep = (what: 'name' | 'about' | 'instructions') => (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const text = e.target.value.trim();
    if (text !== p[what] && (text || what !== 'name')) void act(() => call(`/binders/${p.id}`, { method: 'PATCH', json: { [what]: text } }), 'Kept.');
  };
  const remove = async () => {
    if (!(await sure(`Delete “${p.name}”?`, 'Its instructions, files and memory are gone for good. Its chats stay, in no project.'))) return;
    back(); // first: what this page shows would be asked for again, and is gone
    await act(() => call(`/binders/${p.id}`, { method: 'DELETE' }), 'The project is deleted.');
  };
  return (
    <Page title={p.name} back={{ say: 'Projects', go: back }}
      buttons={<Button look="solid" onClick={() => (newChat(null, { id: p.id, name: p.name }), go({ page: 'chat', chat: null, panel: null }))}><PlusIcon /> New chat here</Button>}>
      <Chats of={p.id} />
      <Section title="What its chats know">
        <div className="grid gap-4 pt-1">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className={line}>Name<Field key={p.name} defaultValue={p.name} maxLength={80} onBlur={keep('name')} className="text-ink" /></label>
            <label className={line}>What it is about<Field key={p.about} defaultValue={p.about} maxLength={300} onBlur={keep('about')} className="text-ink" /></label>
          </div>
          <label className={line}>Instructions<Area key={p.instructions} defaultValue={p.instructions} maxLength={4000} rows={3} onBlur={keep('instructions')} placeholder="How its chats should be answered, such as: short, with the figures first" className="text-ink" /></label>
        </div>
      </Section>
      <Files of={p.id} />
      {has('memory') && <ProjectMemory of={p.id} />}
      <Button look="bad" className="justify-self-start" onClick={() => void remove()}><Trash2Icon /> Delete the project</Button>
    </Page>
  );
}

function Chats({ of }: { of: string }) {
  const { data, error, hasNextPage, fetchNextPage, isFetching } = useInfiniteQuery({
    queryKey: ['binders', of, 'chats'], initialPageParam: '',
    queryFn: ({ pageParam }) => call<{ threads: ChatRow[]; next: string | null }>(`/binders/${of}/threads${pageParam && `?after=${encodeURIComponent(pageParam)}`}`),
    getNextPageParam: last => last.next,
  });
  const all = data?.pages.flatMap(page => page.threads);
  return (
    <Section title="Chats">
      {error ? <Empty>{why(error)}</Empty> : !all ? <Lines /> : all.length ? <ChatList of={all} /> : <p className="text-[12.5px] text-quiet">None yet. Start one here, or move one here from its menu.</p>}
      {hasNextPage && <Button small disabled={isFetching} onClick={() => void fetchNextPage()}>Earlier chats</Button>}
    </Section>
  );
}

function Files({ of }: { of: string }) {
  const act = useDo();
  const can = useCan();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const { data, error } = useQuery({ queryKey: ['binders', of, 'files'], queryFn: () => call<{ id: string; name: string; size: number }[]>(`/binders/${of}/files`) });
  const put = (files: Iterable<File>) => {
    const all = [...files];
    if (all.length) void act(async () => { for (const f of all) await send(`/binders/${of}/files?name=${encodeURIComponent(f.name)}`, { body: f }); });
  };
  return (
    <div className={cn('rounded-xl', over && 'bg-accent-soft outline-2 outline-offset-4 outline-accent outline-dashed')} onDragOver={e => (e.preventDefault(), setOver(true))}
      onDragLeave={e => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)} onDrop={e => (e.preventDefault(), setOver(false), put(e.dataTransfer.files))}>
      <Section title="Files" n={data?.length} end={can('files') && <Button small onClick={() => input.current?.click()}><UploadIcon /> Add</Button>}>
        <input ref={input} type="file" hidden multiple onChange={e => (put(e.target.files ?? []), (e.target.value = ''))} />
        {error ? <Empty>{why(error)}</Empty> : data?.length ? <ul>{data.map(f => (
          <Row key={f.id} icon={<FileTextIcon />} title={f.name} say={size(f.size)} end={<>
            <Icon name={`Download ${f.name}`} onClick={() => void act(() => download(`/binders/${of}/files/${f.id}`, f.name))}><DownloadIcon /></Icon>
            <Sure name={`Delete ${f.name}`} icon={<Trash2Icon />} go={() => void act(() => call(`/binders/${of}/files/${f.id}`, { method: 'DELETE' }))} />
          </>} />
        ))}</ul> : <p className="text-[12.5px] text-quiet">No files yet. Drop some here: every chat of the project can read them.</p>}
      </Section>
    </div>
  );
}
