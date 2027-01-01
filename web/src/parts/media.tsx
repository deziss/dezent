/* Media: the pictures and videos a person keeps in the library. Drop or choose them, see how far reading is, search what was seen and said. */
import { useBlocker, useNavigate, useSearch, Link } from '@tanstack/react-router';
import { DownloadIcon, FileImageIcon, FileVideoIcon, FolderOpenIcon, PlayIcon, RotateCcwIcon, Trash2Icon, UploadIcon, XIcon } from 'lucide-react';
import { toast } from 'sonner';
import { useEffect, useRef, useState } from 'react';
import { call, why } from '@/lib/api';
import { download, useDo } from '@/lib/data';
import { estimateRequests, removeAll, useMediaList, type Found, type MediaItem } from '@/lib/data/media';
import { cn } from '@/lib/format';
import { addressOf, asksFirst, bytesOf, clock, NO_QUERY, queryOf, searchOf, sortFiles, stateOf, wordsOf, LONGEST_S, type Kind, type Query, type Status } from '@/lib/media';
import { addUploads, cancelAll, cancelUpload, clearFinished, useUploads, working, type Upload } from '@/lib/media-upload';
import { PATHS } from '@/lib/nav';
import { check } from '@/ui/ask';
import { Button, Empty, Field, Icon, Large, Lines, Menu, Page, Pills, Row, Search, Select, Sure } from '@/ui';
import { useBlob } from './preview';

const TONE = { ok: 'text-ink', busy: 'text-accent', warn: 'text-ink', bad: 'text-bad', quiet: 'text-quiet' } as const;
const FOLDER = { webkitdirectory: '' } as Record<string, string>;
const STATUSES: [Status | 'all', string][] = [['all', 'Any state'], ['waiting', 'Waiting'], ['reading', 'Reading'], ['done', 'Read'], ['partly', 'Partly read'], ['failed', 'Failed']];

/** All the files in a drop, folders included. The entries are taken at once, as the browser needs them. */
export async function filesOf(data: DataTransfer): Promise<File[]> {
  const entries = Array.from(data.items ?? []).map(i => i.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => !!e);
  if (!entries.length) return Array.from(data.files);
  const out: File[] = [];
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) return void out.push(await new Promise<File>((ok, no) => (entry as FileSystemFileEntry).file(ok, no)));
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no));
      if (!batch.length) return;
      for (const child of batch) await walk(child);
    }
  };
  for (const entry of entries) await walk(entry).catch(() => {});
  return out;
}

/** How long a video is, as the browser reads it. Null where it can't be read. */
export function lengthOf(file: File) {
  return new Promise<number | null>(done => {
    const el = document.createElement('video');
    const url = URL.createObjectURL(file);
    const finish = (seconds: number | null) => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      el.removeAttribute('src');
      done(seconds);
    };
    const timer = setTimeout(() => finish(null), 8000);
    el.preload = 'metadata';
    el.onloadedmetadata = () => finish(Number.isFinite(el.duration) ? el.duration : null);
    el.onerror = () => finish(null);
    el.src = url;
  });
}

interface Plan {
  takes: { file: File; kind: Kind }[];
  left: number;
  pictures: number;
  videos: number;
  bytes: number;
  /** Model requests at most; none until they are counted, and 'failed' when they could not be. */
  requests: number | 'failed' | null;
  /** Videos whose length could not be read: each counts as the longest one. */
  unknown: number;
}

export function Media() {
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const query = queryOf(search);
  const navigate = useNavigate();
  const move = (patch: Partial<Query>, replace = false) =>
    void navigate({ to: PATHS.media, search: (prev: Record<string, unknown>) => searchOf({ ...queryOf(prev), ...patch }) as never, replace });
  const list = useMediaList(query);
  const act = useDo();
  const uploads = useUploads(s => s.list);
  const [plan, setPlan] = useState<Plan | null>(null);
  const counting = useRef(0);

  // Leaving the media library while files go up asks first; the page can't be shut without a warning either.
  useBlocker({
    shouldBlockFn: async ({ next }) => {
      if (next.pathname.startsWith(PATHS.media) || !working()) return false;
      const leave = await check('Uploads are still going', 'Leaving now stops the ones that are not finished.', 'Leave and stop them');
      if (leave) cancelAll();
      return !leave;
    },
    enableBeforeUnload: () => working(),
  });

  const add = async (files: File[]) => {
    const { takes, left } = sortFiles(files);
    const note = left ? ` ${left} ${left === 1 ? 'file is' : 'files are'} left out: not a picture or a video.` : '';
    if (!takes.length) return void toast.error(`Nothing to add.${note}`);
    if (!asksFirst(takes.length)) {
      addUploads(takes);
      if (left) toast(`Sending ${takes.length}.${note}`);
      return;
    }
    const token = ++counting.current;
    const videos = takes.filter(t => t.kind === 'video');
    const pictures = takes.length - videos.length;
    const bytes = takes.reduce((sum, t) => sum + t.file.size, 0);
    setPlan({ takes, left, pictures, videos: videos.length, bytes, requests: null, unknown: 0 });
    const lengths: (number | null)[] = [];
    for (const v of videos) lengths.push(await lengthOf(v.file));
    const known = lengths.map(s => (s && s > 0 ? Math.min(s, LONGEST_S) : LONGEST_S));
    const requests = await estimateRequests(pictures, known).catch(() => 'failed' as const);
    if (token !== counting.current) return;
    setPlan(p => (p ? { ...p, requests, unknown: lengths.filter(s => !s || s <= 0).length } : p));
  };

  const items = list.data?.pages.flatMap(p => p.items) ?? [];
  const first = list.data?.pages[0];
  const filtered = query.q || query.kind !== 'all' || query.status !== 'all' || query.tag;
  const tags = [...new Set(items.flatMap(i => i.tags))].sort();
  const shown = query.q && query.status !== 'all' ? items.filter(i => i.status === query.status) : items;

  return (
    <Page
      title="Media"
      buttons={
        <>
          <Menu choices={[{ say: 'As JSON', go: () => void act(() => download('/library/export?format=json', 'library.json'), 'Exported.') }, { say: 'As CSV (for a table)', go: () => void act(() => download('/library/export?format=csv', 'library.csv'), 'Exported.') }]}>
            <Button small look="line"><DownloadIcon /> Export</Button>
          </Menu>
          {!!items.length && <Sure name="Delete all" icon={<Trash2Icon />} say="Delete all?" go={() => void act(() => removeAll(), 'The library is empty.')} />}
        </>
      }
    >
      {first && <Notices models={first.models} bytes={first.bytes} most={first.most_bytes} counts={first.counts} />}
      <Drop add={files => void add(files)} />
      {uploads.length > 0 && <Queue list={uploads} />}
      <Filters query={query} move={move} tags={tags} />

      {list.error ? (
        <Empty>{why(list.error)}<br /><Button className="mt-4" onClick={() => void list.refetch()}>Try again</Button></Empty>
      ) : list.isPending ? <Lines /> : !items.length ? (
        filtered ? (
          <Empty>Nothing matches these words and filters. <Button small className="mt-3" onClick={() => move({ ...NO_QUERY }, true)}>Clear them</Button></Empty>
        ) : (
          <Empty>
            <FileImageIcon className="mx-auto mb-3 size-6" />
            Nothing here yet. Drop screenshots or saved reels above. Dezent reads what is in them, and you can search it here.
          </Empty>
        )
      ) : (
        <>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" aria-label="Your pictures and videos">
            {shown.map(item => <Tile key={item.id} item={item} q={query.q} retry={() => void act(() => call(`/library/items/${item.id}/again`, { method: 'POST' }), 'It is read again.')} />)}
          </ul>
          {list.hasNextPage && (
            <div className="flex justify-center">
              <Button disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{list.isFetchingNextPage ? 'Loading…' : 'Show more'}</Button>
            </div>
          )}
        </>
      )}
      {plan && <Confirm plan={plan} close={() => { counting.current++; setPlan(null); }} go={() => { addUploads(plan.takes); setPlan(null); }} />}
    </Page>
  );
}

/** What is not set up, and how much room is used. */
function Notices({ models, bytes, most, counts }: { models: { hearing: string | null; embedding: string | null; vision: string | null }; bytes: number; most: number; counts: Partial<Record<string, number>> }) {
  const pending = (counts.waiting ?? 0) + (counts.reading ?? 0);
  const used = most ? Math.min(100, (bytes / most) * 100) : 0;
  return (
    <section aria-label="About the library" className="grid gap-3 rounded-xl border bg-card p-4 text-[12.5px]">
      <div className="grid gap-1.5 sm:flex sm:items-center sm:justify-between">
        <p className="text-quiet" aria-live="polite">{pending ? `${pending} waiting or being read.` : 'Everything is read.'} {counts.failed ? `${counts.failed} failed.` : ''}</p>
        <div className="grid gap-1 sm:w-56">
          <p className="text-quiet">Used {bytesOf(bytes)} of {bytesOf(most)}</p>
          <div role="progressbar" aria-label="Room used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(used)} className="h-1.5 rounded-full bg-soft">
            <i className="block h-full rounded-full bg-accent" style={{ width: `${used}%` }} />
          </div>
        </div>
      </div>
      {!models.hearing && <p className="text-pretty">Sound is not read: no hearing model is set, so what was said in a video is not in the library.</p>}
      {!models.embedding && <p className="text-pretty">Search is by words only: no embedding model is set, so a search finds the words, not the meaning.</p>}
      <p className="text-quiet">Read with {models.vision ?? 'the main model'}.</p>
    </section>
  );
}

/** Where files are dropped or chosen: one at a time, several, or a whole folder. */
function Drop({ add }: { add: (files: File[]) => void }) {
  const pick = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <section
      aria-label="Add pictures and videos"
      className={cn('grid gap-3 rounded-xl border border-dashed p-4 text-quiet', over && 'bg-accent-soft outline-2 outline-offset-4 outline-accent outline-dashed')}
      onDragOver={e => (e.preventDefault(), setOver(true))}
      onDragLeave={e => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)}
      onDrop={e => (e.preventDefault(), setOver(false), void filesOf(e.dataTransfer).then(add))}
    >
      <input ref={pick} type="file" multiple hidden onChange={e => (add(Array.from(e.target.files ?? [])), (e.target.value = ''))} />
      <input ref={folder} type="file" multiple hidden {...FOLDER} onChange={e => (add(Array.from(e.target.files ?? [])), (e.target.value = ''))} />
      <p className="text-pretty">Drop screenshots and saved videos here. Files that are neither a picture nor a video are left out.</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => pick.current?.click()}><UploadIcon /> Choose files</Button>
        <Button look="quiet" onClick={() => folder.current?.click()}><FolderOpenIcon /> Choose a folder</Button>
      </div>
    </section>
  );
}

/** The uploads: two go up at a time. Each has its own progress, cancel, and the reason when the server says no. */
function Queue({ list }: { list: Upload[] }) {
  const going = list.filter(u => u.state === 'waiting' || u.state === 'sending').length;
  const refused = list.filter(u => u.state === 'refused').length;
  const finished = list.length - going;
  const words = going ? `Sending: ${going} left.` : 'All sent.';
  return (
    <section aria-label="Uploads" className="grid gap-2 rounded-xl border bg-card p-3">
      <div className="flex items-center gap-2">
        <p aria-live="polite" className="text-[12.5px] text-quiet">{words}{refused ? ` ${refused} refused.` : ''}</p>
        {finished > 0 && <Button small look="quiet" className="ml-auto" onClick={clearFinished}>Clear finished</Button>}
      </div>
      <ul>
        {list.map(u => (
          <Row
            key={u.id}
            icon={u.kind === 'video' ? <FileVideoIcon /> : <FileImageIcon />}
            title={u.name}
            say={<UploadSay u={u} />}
            end={
              u.state === 'waiting' || u.state === 'sending' ? <Icon name={`Cancel ${u.name}`} onClick={() => cancelUpload(u.id)}><XIcon /></Icon>
                : u.item && <Link to={addressOf(u.item.id)} className="text-[12.5px] text-accent underline underline-offset-2">Open</Link>
            }
            under={u.state === 'sending' ? <Bar label={`Sent ${u.name}`} value={u.sent * 100} /> : undefined}
          />
        ))}
      </ul>
    </section>
  );
}
function UploadSay({ u }: { u: Upload }) {
  const text = {
    waiting: 'Waiting to go up',
    sending: `Sending, ${Math.round(u.sent * 100)}%`,
    saved: 'Saved. Waiting to be read.',
    there: 'Already in your library.',
    refused: u.reason ?? 'Refused.',
    cancelled: 'Cancelled.',
  }[u.state];
  return <span className={cn(u.state === 'refused' && 'text-bad')}>{text}</span>;
}

const Bar = ({ label, value }: { label: string; value: number }) => (
  <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value)} className="mt-1 h-1.5 w-full rounded-full bg-soft">
    <i className="block h-full rounded-full bg-accent transition-[width] duration-200" style={{ width: `${value}%` }} />
  </div>
);

/** The search, the kind, the state and the tag: all in the address. Words are sent after a short pause. */
function Filters({ query, move, tags }: { query: Query; move: (patch: Partial<Query>, replace?: boolean) => void; tags: string[] }) {
  const [text, setText] = useState(query.q);
  const [tag, setTag] = useState(query.tag);
  useEffect(() => setText(now => (now.trim() === query.q ? now : query.q)), [query.q]);
  useEffect(() => setTag(now => (now.trim() === query.tag ? now : query.tag)), [query.tag]);
  useEffect(() => {
    if (text.trim() === query.q) return;
    const timer = setTimeout(() => move({ q: text.trim() }, true), 400);
    return () => clearTimeout(timer);
  }, [text, query.q, move]);
  useEffect(() => {
    if (tag.trim() === query.tag) return;
    const timer = setTimeout(() => move({ tag: tag.trim() }, true), 400);
    return () => clearTimeout(timer);
  }, [tag, query.tag, move]);
  return (
    <div className="grid gap-3">
      <Search type="search" aria-label="Search what was seen and said" placeholder="Search what was seen and said" value={text} onChange={e => setText(e.target.value)} onKeyDown={e => e.key === 'Enter' && move({ q: text.trim() }, true)} />
      <div className="flex flex-wrap items-center gap-2">
        <Pills name="Kind" of={[['all', 'All'], ['picture', 'Pictures'], ['video', 'Videos']]} value={query.kind} go={id => move({ kind: id as Query['kind'] })} />
        <Select name="State" of={STATUSES} value={query.status} set={v => move({ status: v as Query['status'] })} className="w-auto" />
        <Field aria-label="Tag" placeholder="Tag" list="media-tags" value={tag} onChange={e => setTag(e.target.value)} className="h-9 w-36" maxLength={60} />
        <datalist id="media-tags">{tags.map(t => <option key={t} value={t} />)}</datalist>
      </div>
    </div>
  );
}

/** Words of a search, marked where they are in a text. */
export function Marked({ text, q }: { text: string; q: string }) {
  const words = wordsOf(q);
  if (!words.length) return <>{text}</>;
  const pattern = new RegExp(`(${words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  return <>{text.split(pattern).map((part, n) => (n % 2 ? <mark key={n} className="rounded-sm bg-accent-soft px-0.5 text-ink">{part}</mark> : part))}</>;
}

/** The thumbnail is fetched with the person's sign-in, so it is a picture made from it. Until it is there, or where none can be made, a plain sign. */
function Thumb({ at }: { at: string }) {
  const url = useBlob(at, 'image/jpeg');
  return url ? <img src={url} alt="" className="size-full object-cover" /> : <span className="grid size-full place-items-center text-quiet"><FileImageIcon className="size-7" /></span>;
}

function Tile({ item, q, retry }: { item: MediaItem; q: string; retry: () => void }) {
  const state = stateOf(item);
  const word = item.title || item.name;
  const hits: Found[] = item.found ?? [];
  return (
    <li className="rise grid content-start gap-2">
      <Link to={addressOf(item.id)} aria-label={`${word}, ${state.label}${item.kind === 'video' && item.seconds ? `, ${clock(item.seconds)} long` : ''}`}
        className="group grid overflow-hidden rounded-xl border bg-card shadow-low transition-shadow hover:shadow-high focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
        <span className="relative grid aspect-4/3 overflow-hidden bg-soft">
          <Thumb at={item.thumb} />
          {item.kind === 'video' && (
            <span className="absolute bottom-2 left-2 flex items-center gap-1 rounded-md bg-black/60 px-1.5 py-0.5 text-[12px] text-white nums"><PlayIcon className="size-3" />{clock(item.seconds)}</span>
          )}
        </span>
        <span className="grid gap-0.5 p-2.5">
          <span className="truncate font-medium" title={word}>{word}</span>
          <span className={cn('text-[12.5px]', TONE[state.tone])}>{state.label}</span>
        </span>
      </Link>
      {item.status === 'reading' && <Bar label={`Reading ${word}`} value={item.progress} />}
      {item.status === 'partly' && item.problem && <p className="text-[12.5px] text-pretty text-quiet">{item.problem}</p>}
      {item.status === 'failed' && (
        <div className="grid gap-1.5">
          <p className="text-[12.5px] text-pretty text-bad">{item.problem ?? 'It could not be read.'}</p>
          <Button small className="justify-self-start" onClick={retry}><RotateCcwIcon /> Read again</Button>
        </div>
      )}
      {hits.length > 0 && (
        <ul className="grid gap-1 border-t pt-2 text-[12.5px]" aria-label={`Matches in ${word}`}>
          {hits.slice(0, 3).map((h, n) => (
            <li key={n}>
              <Link to={addressOf(item.id, h.at_seconds)} className="flex gap-2 rounded-md hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent">
                {h.at_seconds !== null && <span className="nums shrink-0 text-accent">{clock(h.at_seconds)}</span>}
                <span className="line-clamp-2 text-pretty"><Marked text={h.text} q={q} /></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function Confirm({ plan, close, go }: { plan: Plan; close: () => void; go: () => void }) {
  const total = plan.takes.length;
  return (
    <Large name={`Add ${total} files?`} close={close}>
      <div className="grid content-start gap-4 overflow-y-auto p-5 text-pretty">
        <p>{plan.pictures} pictures and {plan.videos} videos, {bytesOf(plan.bytes)} in all.</p>
        <p>{plan.requests === null ? 'Counting the model requests…' : plan.requests === 'failed' ? 'The model requests could not be counted. Reading still happens one file at a time.' : `Reading them takes at most ${plan.requests.toLocaleString()} model requests.`}</p>
        {plan.unknown > 0 && <p className="text-quiet">{plan.unknown} {plan.unknown === 1 ? 'video has' : 'videos have'} no length the browser can read. {plan.unknown === 1 ? 'It counts' : 'Each counts'} as 30 minutes.</p>}
        {plan.left > 0 && <p className="text-quiet">{plan.left} {plan.left === 1 ? 'file is' : 'files are'} left out: not a picture or a video.</p>}
        <p className="text-quiet">Nothing is sent before you say yes. Two files go up at a time.</p>
        <div className="flex justify-end gap-2">
          <Button onClick={close}>Cancel</Button>
          <Button look="solid" disabled={plan.requests === null} onClick={go}>Add {total} files</Button>
        </div>
      </div>
    </Large>
  );
}

