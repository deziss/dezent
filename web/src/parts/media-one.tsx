/* One picture or video of the library: what it shows, what was read from it, and what it said and showed, by time. */
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { CopyIcon, DownloadIcon, ExternalLinkIcon, MessageSquareIcon, PlayIcon, RotateCcwIcon, Trash2Icon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Refused, why } from '@/lib/api';
import { main } from '@/lib/chat';
import { download, useDo } from '@/lib/data';
import { client } from '@/lib/data/client';
import { readAgain, removeItem, useMediaItem, type Piece, type Timed, type MediaDetail } from '@/lib/data/media';
import { when } from '@/lib/format';
import { addressOf, atOf, clock, stateOf } from '@/lib/media';
import { go, PATHS } from '@/lib/nav';
import { Button, Empty, Icon, Lines, Page, Sure } from '@/ui';
import { Picture, Player, useBlob } from './preview';

const WHAT: Record<string, string> = { seen: 'Seen', text: 'Text', spoken: 'Said', summary: 'Summary' };

export function MediaOne() {
  const { item } = useParams({ strict: false }) as { item: string };
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const at = atOf(search.at);
  const [seek, setSeek] = useState<{ at: number } | undefined>(at !== undefined ? { at } : undefined);
  const { data, error, refetch } = useMediaItem(item);
  const act = useDo();
  const to = useNavigate();
  const back = { say: 'Media', go: () => void to({ to: PATHS.media }) };

  if (error) return (
    <Page title="Media" back={back}>
      <Empty>{why(error)}{!(error instanceof Refused && error.status === 404) && <><br /><Button className="mt-4" onClick={() => void refetch()}>Try again</Button></>}</Empty>
    </Page>
  );
  if (!data) return <Page title="Media" back={back}><Lines /></Page>;
  return <Item m={data} at={at} seek={seek} setSeek={setSeek} act={act} back={back} />;
}

function Item({ m, at, seek, setSeek, act, back }: {
  m: MediaDetail; at: number | undefined; seek: { at: number } | undefined; setSeek: (s: { at: number }) => void;
  act: ReturnType<typeof useDo>; back: { say: string; go: () => void };
}) {
  const d = m.details;
  const word = d.title || m.title || m.name;
  const state = stateOf(m);
  const to = useNavigate();
  const video = m.kind === 'video';
  const file = m.file;
  const timed = video && file !== null;
  const timeline = sorted(m.pieces);
  const drop = async () => {
    try {
      await removeItem(m.id);
    } catch (e) {
      return void toast.error(why(e));
    }
    toast('Deleted.');
    void client.invalidateQueries({ queryKey: ['media'] });
    void to({ to: PATHS.media });
  };
  const askAbout = () => {
    main.newChat();
    main.useWords.setState({ text: `About the library item “${m.name}” (${addressOf(m.id, seek?.at)}): ` });
    go({ page: 'chat', chat: null, panel: null });
  };
  return (
    <Page title={word} back={back} wide>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:items-start">
        <section aria-label="The file" className="grid gap-2">
          {file === null ? <Deleted m={m} /> : video ? (
            <>
              <Player at={file} name={m.name} title={word} type={m.media_type} bytes={m.bytes} seek={seek} className="rounded-lg" />
              {at !== undefined && <p className="flex items-center gap-1.5 text-[12.5px] text-quiet"><PlayIcon className="size-3.5" /> Opens at {clock(at)}. Press play to watch.</p>}
            </>
          ) : <Picture at={file} name={m.name} className="mx-auto max-h-[70vh] max-w-full rounded-lg bg-white" />}
          <p className="text-[12.5px] text-quiet">{m.source === 'upload' ? 'Added by upload' : m.source === 'browser' ? 'Recorded in the browser' : `Added from ${m.source}`}, {when(m.added_at)}{m.seconds ? `, ${clock(m.seconds)} long` : ''}</p>
        </section>

        <div className="grid content-start gap-5">
          <section aria-label="Reading" className="grid gap-2">
            <p className={state.tone === 'bad' ? 'text-bad' : state.tone === 'busy' ? 'text-accent' : 'text-quiet'}>{state.label}</p>
            {m.problem && <p className="text-pretty text-quiet">{m.problem}</p>}
            {d.summary || m.summary ? <p className="text-pretty">{d.summary || m.summary}</p> : null}
            <div className="flex flex-wrap gap-2">
              <Button small look="solid" onClick={askAbout}><MessageSquareIcon /> Ask about this</Button>
              {file !== null && m.status !== 'waiting' && m.status !== 'reading' && <Button small onClick={() => void act(() => readAgain(m.id), 'It is read again.')}><RotateCcwIcon /> Read again</Button>}
              {file !== null && <Icon name="Download the file" onClick={() => void act(() => download(file, m.name))}><DownloadIcon /></Icon>}
              <Sure name="Delete this" icon={<Trash2Icon />} say="Delete it?" go={() => void drop()} />
            </div>
          </section>

          <Details d={d} video={timed} onTime={s => setSeek({ at: s })} />
        </div>
      </div>

      {timeline.length > 0 && (
        <section aria-label="What was seen and said" className="grid gap-2 border-t pt-5">
          <h2 className="text-[12.5px] font-semibold text-quiet">What was seen and said</h2>
          <ol className="grid gap-1">
            {timeline.map(p => (
              <li key={`${p.step}-${p.n}`} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 border-b py-2 last:border-0">
                <span className="w-16 pt-0.5">
                  {p.at_seconds !== null && timed ? (
                    <button type="button" aria-label={`Go to ${clock(p.at_seconds)}`} onClick={() => setSeek({ at: Math.floor(p.at_seconds!) })}
                      className="nums rounded-md text-accent underline underline-offset-2 hover:text-ink">{clock(p.at_seconds)}</button>
                  ) : p.at_seconds !== null && video ? <span className="nums text-quiet">{clock(p.at_seconds)}</span> : null}
                </span>
                <span className="min-w-0">
                  <span className="text-[12.5px] text-quiet">{WHAT[p.what] ?? p.what}</span>
                  <span className="block text-pretty whitespace-pre-line">{p.text}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}
      <p className="text-[12.5px] text-quiet">{m.read_with?.vision ? `Read with ${m.read_with.vision}.` : ''} Check the figures that matter against the {file === null ? 'page' : 'file'}: a model can be wrong.</p>
    </Page>
  );
}

/** In place of the player when the recording is gone: what stayed, and the way to the page it came from. */
function Deleted({ m }: { m: MediaDetail }) {
  const thumb = useBlob(m.thumb, 'image/jpeg');
  const page = /^https?:\/\//i.test(m.source_address ?? '') ? m.source_address! : null;
  return (
    <div className="grid justify-items-start gap-3 rounded-lg border border-dashed p-4">
      {thumb && <img src={thumb} alt="" className="max-h-48 max-w-full rounded-md" />}
      <p>The recording was deleted after reading.</p>
      {page && <a href={page} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1.5 text-accent underline underline-offset-2"><ExternalLinkIcon className="size-4" /> Open the page</a>}
    </div>
  );
}

function sorted(pieces: Piece[]) {
  return [...pieces].sort((a, b) => (a.at_seconds ?? Infinity) - (b.at_seconds ?? Infinity));
}

/** Each group of what was read. An empty group is not shown. Links from outside are text to copy, never a link. */
function Details({ d, video, onTime }: { d: Partial<MediaDetail['details']>; video: boolean; onTime: (s: number) => void }) {
  const timed = (list: Timed[] | undefined) => list?.filter(t => t.text?.trim()) ?? [];
  const groups: [string, ReactNode][] = [];
  const addTimed = (title: string, list: Timed[] | undefined, copy = false) => {
    const rows = timed(list);
    if (!rows.length) return;
    groups.push([title, <ul key={title} className="grid gap-1.5">{rows.map((t, n) => (
      <li key={n} className="flex items-start gap-2">
        {video && t.at_seconds !== null && t.at_seconds !== undefined && (
          <button type="button" aria-label={`Go to ${clock(t.at_seconds)}`} onClick={() => onTime(Math.floor(t.at_seconds!))} className="nums shrink-0 text-accent underline underline-offset-2">{clock(t.at_seconds)}</button>
        )}
        <span className="min-w-0 flex-1 text-pretty wrap-anywhere">{t.text}</span>
        {copy && <Icon name={`Copy ${t.text}`} className="size-7" onClick={() => void navigator.clipboard.writeText(t.text).then(() => toast('Copied.'), () => toast.error('Could not copy it.'))}><CopyIcon className="size-3.5" /></Icon>}
      </li>
    ))}</ul>]);
  };
  addTimed('Text on screen', d.visible_text);
  addTimed('Links', d.links, true);
  addTimed('Names', d.names);
  addTimed('Places', d.places);
  addTimed('Dates', d.dates);
  addTimed('Steps and tips', d.steps);
  const products = (d.products ?? []).filter(p => p.name?.trim());
  if (products.length) groups.push(['Products', <ul key="products" className="grid gap-1.5">{products.map((p, n) => (
    <li key={n} className="flex flex-wrap items-baseline gap-x-2">
      {video && p.at_seconds !== null && p.at_seconds !== undefined && <button type="button" aria-label={`Go to ${clock(p.at_seconds)}`} onClick={() => onTime(Math.floor(p.at_seconds!))} className="nums text-accent underline underline-offset-2">{clock(p.at_seconds)}</button>}
      <span className="text-pretty">{p.name}</span>
      {p.price && <span className="nums text-quiet">{p.price}</span>}
    </li>
  ))}</ul>]);
  const notes = (d.notes ?? []).filter(Boolean);
  const tags = d.tags ?? [];
  return (
    <section aria-label="Details" className="grid gap-4 text-[13.5px]">
      {groups.map(([title, body]) => (
        <div key={title} className="grid gap-1.5">
          <h2 className="text-[12.5px] font-semibold text-quiet">{title}</h2>
          {body}
        </div>
      ))}
      {tags.length > 0 && (
        <div className="grid gap-1.5">
          <h2 className="text-[12.5px] font-semibold text-quiet">Tags</h2>
          <ul className="flex flex-wrap gap-1.5">{tags.map(t => (
            <li key={t}><Link to={PATHS.media} search={{ tag: t }} className="inline-flex h-7 items-center rounded-full bg-soft px-3 text-[12.5px] hover:bg-line/70">{t}</Link></li>
          ))}</ul>
        </div>
      )}
      {d.language && <p className="text-quiet">Language: {d.language}</p>}
      {notes.length > 0 && (
        <div className="grid gap-1">
          <h2 className="text-[12.5px] font-semibold text-quiet">Notes</h2>
          {notes.map((n, i) => <p key={i} className="text-pretty text-quiet">{n}</p>)}
        </div>
      )}
      {!groups.length && !tags.length && !d.language && !notes.length && <p className="text-quiet">Nothing was read from this yet.</p>}
    </section>
  );
}
