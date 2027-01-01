/* Watch: give links, and a browser plays each video in real time and records it for the library. */
import { Link } from '@tanstack/react-router';
import { CircleStopIcon, GlobeIcon, PlayIcon, RotateCcwIcon, Trash2Icon, XIcon } from 'lucide-react';
import { useState } from 'react';
import { call, why } from '@/lib/api';
import { useDo, useMe } from '@/lib/data';
import { endWatch, sendLinks, takeBack, useHeld, useWatch, type Links, type WatchState } from '@/lib/data/watch';
import { cn, when } from '@/lib/format';
import { addressOf, clock } from '@/lib/media';
import { actOf, cutOf, parseLinks, shortOf, stateOfWatch, type Watched } from '@/lib/watch';
import { Area, Button, Empty, Icon, Lines, Page, Row, Section, Select } from '@/ui';
import { check } from '@/ui/ask';
import { SignIn } from './watch-signin';

const TONE = { ok: 'text-ink', busy: 'text-accent', bad: 'text-bad', quiet: 'text-quiet' } as const;

export function Watch() {
  const { data, error, refetch } = useWatch();
  return (
    <Page title="Watch">
      {error && !data ? <Empty>{why(error)}<br /><Button className="mt-4" onClick={() => void refetch()}>Try again</Button></Empty>
        : !data ? <Lines /> : !data.on ? <Off /> : <On data={data} />}
    </Page>
  );
}

function Off() {
  const { data: me } = useMe();
  if (me?.role !== 'admin') return <Empty>Watching videos isn’t set up here. An admin can switch it on.</Empty>;
  return (
    <div className="grid gap-3">
      <p className="text-pretty">Watching videos isn’t set up. Add these two lines to <code>.env</code>, then run <code>docker compose up -d</code>.</p>
      <pre className="overflow-x-auto rounded-lg bg-soft px-3.5 py-2.5 font-mono text-[12.5px]">{'DEZENT_BROWSER=ready\nCOMPOSE_FILE=compose.yaml:compose.browser.yaml'}</pre>
    </div>
  );
}

function On({ data }: { data: WatchState }) {
  const act = useDo();
  const watches = data.watches ?? [];
  const sites = data.sites ?? [];
  const send = (links: Links) => act(() => sendLinks(links, { call, check }));
  const inHand = useHeld(s => s.held);
  const parts = [
    <Give key="give" most={data.most_minutes ?? 30} send={send} />,
    <Section key="videos" title="Videos">
      {watches.length ? <ul>{watches.map(w => <One key={w.id} w={w} again={() => void send({ urls: [w.url], minutes: Math.max(1, Math.round(w.most_seconds / 60)), keep: w.keep, again: true })} end={() => void act(() => endWatch(w))} />)}</ul>
        : <p className="py-2 text-quiet">Nothing yet. Give a link above, or ask an agent to watch one.</p>}
    </Section>,
  ];
  // while the browser is in their hand it stands first; by its key it is moved, not made anew
  parts.splice(inHand ? 0 : parts.length, 0, <SignIn key="signin" sites={sites.map(s => s.site)} />);
  return (
    <div className="grid gap-8">
      {parts}
      {sites.length > 0 && (
        <Section title="Sites you agreed to">
          <ul>{sites.map(s => (
            <Row key={s.site} icon={<GlobeIcon />} title={s.site} say={`Agreed ${when(s.agreed_at)}`}
              end={<Button small look="quiet" aria-label={`Take back ${s.site}`} onClick={() => void act(() => takeBack(s.site), 'Taken back. You are asked again next time.')}>Take back</Button>} />
          ))}</ul>
        </Section>
      )}
    </div>
  );
}

/** The links, how long each may be, and whether the recordings stay. */
function Give({ most, send }: { most: number; send: (links: Links) => Promise<Watched[] | null | undefined> }) {
  const [text, setText] = useState('');
  const [minutes, setMinutes] = useState(String(Math.min(10, most)));
  const [keep, setKeep] = useState(false);
  const [bad, setBad] = useState<string[]>([]);
  const [sends, setSends] = useState(false);
  const submit = async () => {
    const found = parseLinks(text);
    setBad(found.bad);
    // nothing is sent while a word is no address, so that none is lost on the way
    if (found.bad.length || !found.urls.length || sends) return;
    setSends(true);
    const made = await send({ urls: found.urls, minutes: Number(minutes), keep });
    setSends(false);
    if (made) setText(was => (was === text ? '' : was));
  };
  const choices = [...new Set([1, 2, 5, 10, 15, 20, 30].filter(n => n < most).concat(most))];
  return (
    <form className="grid gap-3" onSubmit={e => (e.preventDefault(), void submit())}>
      <Area aria-label="Links to videos" aria-describedby="watch-how" aria-invalid={bad.length > 0} rows={3} placeholder="https://www.youtube.com/watch?v=…" value={text}
        onChange={e => (setText(e.target.value), setBad([]))}
        onKeyDown={e => {
          if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return;
          e.preventDefault();
          void submit();
        }} />
      <p id="watch-how" className="text-[12.5px] text-quiet">One link per line, or divided by spaces. A browser plays each video in real time.</p>
      {bad.length > 0 && <p role="alert" className="text-[12.5px] wrap-anywhere text-bad">No web address: {bad.join(', ')}. Correct or remove {bad.length === 1 ? 'it' : 'them'}; nothing was sent.</p>}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <label className="flex items-center gap-2">At most <Select name="At most, for each video" value={minutes} set={setMinutes} of={choices.map(n => [String(n), `${n} min`])} /></label>
        <label className="flex min-h-9 cursor-pointer items-center gap-2 pointer-coarse:min-h-11"><input type="checkbox" className="size-4 accent-accent" checked={keep} onChange={e => setKeep(e.target.checked)} /> Keep the recording</label>
        <Button type="submit" look="solid" className="ml-auto" disabled={!text.trim() || sends}><PlayIcon /> Watch</Button>
      </div>
      {!keep && <p className="text-[12.5px] text-quiet">The recording is deleted after it is read; what was read stays in the library.</p>}
    </form>
  );
}

function One({ w, again, end }: { w: Watched; again: () => void; end: () => void }) {
  const state = stateOfWatch(w);
  const act = actOf(w.status);
  const name = shortOf(w.url);
  const facts = [
    w.seconds ? `${clock(w.seconds)} recorded` : `up to ${clock(w.most_seconds)}`,
    cutOf(w),
    w.by === 'agent' ? 'asked by an agent' : null,
    when(w.made_at),
  ].filter(Boolean).join(' · ');
  return (
    <Row icon={<PlayIcon />}
      title={<span className="line-clamp-2">{name}</span>}
      say={<>
        <span className={cn('font-medium', TONE[state.tone], state.tone === 'busy' && 'busy')}>{state.label}</span> · {facts}
        {w.problem && <span className="block">{w.problem}</span>}
        {w.item && <Link to={addressOf(w.item)} className="block w-fit py-1 text-accent underline underline-offset-2">Open in the library</Link>}
      </>}
      end={<>
        {(w.status === 'failed' || w.status === 'stopped') && !w.item && <Icon name={`Try again: ${name}`} onClick={again}><RotateCcwIcon /></Icon>}
        {act === 'stop' && <Button small onClick={end} aria-label={`Stop ${name}`}><CircleStopIcon /> Stop</Button>}
        {act === 'remove' && <Icon name={`Take off the list: ${name}`} onClick={end}>{w.item ? <XIcon /> : <Trash2Icon />}</Icon>}
      </>}
    />
  );
}
