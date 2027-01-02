/* The person's own bots: who there is, a new one from a few words, a group of several, and what one is and may do. Each has
   one lasting chat, which opens like any other (lib/lasting.ts). The assistant's opens from the menu. */
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { FlaskConicalIcon, MessageSquareIcon, PlayIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { call, why } from '@/lib/api';
import {
  depthChoices, describeBot, readAssistant, RESEARCH, useAboutBots, useDo, useJobs, useOwn, useParts, useRuns, useUnread, type BotWork, type Described, type Job, type OwnAgent, type ReadyBot,
} from '@/lib/data';
import { cn, first, here, HERE, plain, when } from '@/lib/format';
import { toChat, go, PATHS } from '@/lib/nav';
import { Area, Badge, Button, Empty, Field, Lines, OnOff, Page, Pills, Row, Section, Several } from '@/ui';
import { sure } from '@/ui/ask';
import { Figure, type Mood } from '@/ui/figure';
import { Ask } from './asking';
import { READY } from './bots-ready';
import { Tried, type Trial } from './pages';

/** Opens the one lasting chat with the assistant; the server says which it is. */
export function Assistant() {
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    let here = true;
    readAssistant().then(({ thread_id }) => here && go({ page: 'chat', chat: thread_id, panel: null }, { replace: true }), e => here && setProblem(why(e)));
    return () => void (here = false);
  }, []);
  return problem ? <Empty>{problem}</Empty> : <Lines n={4} />;
}

const STATE: Record<OwnAgent['state'], string> = { waits: 'Waits for you', trouble: 'Something went wrong', working: 'At work', on: 'Works by itself', paused: 'Paused', ready: '' };
const MOOD: Record<OwnAgent['state'], Mood> = { waits: 'waiting', trouble: 'blocked', working: 'working', on: 'idle', paused: 'asleep', ready: 'idle' };
const NEW = 'new', GROUP = 'new-group';
/** A group has at least two and at most so many. */
const MOST = 6;

export function Bots() {
  const { name } = useParams({ strict: false }) as { name?: string };
  const { data, error } = useOwn();
  const to = useNavigate();
  const open = (id?: string) => void (id ? to({ to: `${PATHS.bots}/$name`, params: { name: id } }) : to({ to: PATHS.bots }));
  const back = { say: 'Bots', go: () => open() };
  if (error) return <Empty>{why(error)}</Empty>;
  if (!data) return <Lines n={4} />;
  const bots = data.filter(b => !b.members.length);
  if (name === NEW) return <NewBot back={back} />;
  if (name === GROUP) return <GroupForm bots={bots} back={back} />;
  const one = data.find(b => b.id === name);
  if (one) return <One key={one.id} of={one} bots={bots} back={back} />;
  if (name) return <Page title="Bots" back={back}><Empty>This bot is not there any more.</Empty></Page>;
  return <All of={data} bots={bots.length} open={open} />;
}

const heard = (b: OwnAgent) => b.last?.at ?? b.created_at;
function All({ of, bots, open }: { of: OwnAgent[]; bots: number; open: (id: string) => void }) {
  const unread = useUnread();
  return (
    <Page title="Bots" buttons={<>{bots > 1 && <Button onClick={() => open(GROUP)}>New group chat</Button>}<Button look="solid" onClick={() => open(NEW)}><PlusIcon /> New bot</Button></>}>
      <p className="max-w-[62ch] text-pretty text-quiet">Bots are your own: each has a job, one chat that stays, and a memory. Nobody else sees them.</p>
      {!of.length ? <Empty>No bots yet. Say who you need, or take a ready-made one.</Empty> : (
        <ul>
          {of.toSorted((a, b) => heard(b).localeCompare(heard(a))).map(b => {
            const calls = b.state === 'waits' || b.state === 'trouble';
            const said = (b.last && plain(b.last.text)) || (b.members.length ? 'Group chat' : b.does);
            return (
              <Row key={b.id} icon={<Figure of={b.name} mood={MOOD[b.state]} still={b.state !== 'working'} size={24} className="-m-1 size-7!" />} go={() => toChat(b.thread_id)}
                title={<span className="flex items-center gap-2">{b.name}{b.label && <span className="rounded-md bg-soft px-1.5 text-[12px] text-quiet">{b.label}</span>}<Badge n={b.jobs.reduce((sum, j) => sum + unread(j.id), 0)} /></span>}
                say={<span className={cn('line-clamp-1', calls && 'text-warn')}>{[STATE[b.state], said].filter(Boolean).join(' · ')}</span>}
                end={<Button small look="quiet" aria-label={`About ${b.name}`} onClick={() => open(b.id)}>About</Button>} />
            );
          })}
        </ul>
      )}
    </Page>
  );
}

type Back = { say: string; go: () => void };
/** Made from one's own words; the server fills in the rest, and asks once where it can't. */
function NewBot({ back }: { back: Back }) {
  const act = useDo();
  const { data: about } = useAboutBots();
  const [text, setText] = useState('');
  const [ready, setReady] = useState<ReadyBot>();
  const [asks, setAsks] = useState<Described>();
  const [busy, setBusy] = useState(false);
  // what the team has switched off is left out, not refused
  const there = new Set(about?.tools.map(t => t.name));
  const make = async (agent: Described['agent'], job: BotWork | null, more: { tools?: string[]; depth?: string | null } = {}) => {
    const made = await call<OwnAgent>('/own-agents', { json: { ...agent, tools: more.tools?.filter(t => there.has(t)) ?? agent.tools ?? [], depth: more.depth ?? null, jobs: job ? [job] : [] } });
    toChat(made.thread_id);
  };
  const send = async (words: string) => {
    setBusy(true);
    await act(async () => {
      if (ready && words === ready.does) {
        const { name, label = '', does, instructions = '', when: at, goal, tell = 'changes' } = ready;
        return make({ name, label, does, instructions }, at ? { goal: goal || does, tell, trigger: { kind: 'schedule', schedule: { ...at, timezone: at.timezone ?? HERE } } } : null, ready);
      }
      const got = await describeBot({ text: words, ...(asks?.question && { before: asks.agent, question: asks.question.ask }) });
      if (got.question) setAsks(got);
      else await make(got.agent, got.job);
    });
    setBusy(false);
  };
  return (
    <Page title={asks ? asks.agent.name : 'New bot'} back={back}>
      {asks?.question ? <div aria-busy={busy} className={cn('grid', busy && 'pointer-events-none opacity-60')}><Ask key={asks.question.ask} question={asks.question.ask} options={asks.question.options} reply={a => void send(a)} /></div> : (
        <form className="grid gap-3" onSubmit={e => (e.preventDefault(), text.trim() && !busy && void send(text.trim()))}>
          <label className="grid gap-1.5"><span className="text-quiet">Who do you need? Say it in your own words, and when it should work by itself.</span>
            <Area autoFocus rows={3} value={text} onChange={e => setText(e.target.value)} placeholder="Somebody who tells me every Monday at 9 which of my to-dos are overdue" /></label>
          <Button type="submit" look="solid" className="justify-self-start" disabled={!text.trim() || busy}>Make it</Button>
        </form>
      )}
      {busy && <p role="status" className="busy text-quiet">{asks ? 'Nearly there' : 'Reads what you want'}</p>}
      {!asks && about && (
        <Section title="Ready-made">
          <ul>{[...READY, ...(about.ready ?? [])].map(r => <Row key={r.name} title={r.name} say={<>{r.does}</>} end={<Button small aria-label={`Take ${r.name}`} disabled={busy} onClick={() => (setReady(r), setText(r.does))}>Take</Button>} />)}</ul>
        </Section>
      )}
    </Page>
  );
}

function GroupForm({ of, bots, back }: { of?: OwnAgent; bots: OwnAgent[]; back: Back }) {
  const act = useDo();
  const [name, setName] = useState(of?.name ?? '');
  const [members, setMembers] = useState(of?.members ?? []);
  const ready = members.length > 1 && members.length <= MOST;
  const keep = () => void act(async () => {
    const who = bots.filter(b => members.includes(b.id)).map(b => b.name).join(', ');
    const json = { name: name.trim() || who, does: who, members };
    toChat((await call<OwnAgent>(of ? `/own-agents/${of.id}` : '/own-agents', { method: of ? 'PATCH' : 'POST', json })).thread_id);
  });
  return (
    <Page title={of ? of.name : 'New group chat'} back={back}>
      <form className="grid gap-4" onSubmit={e => (e.preventDefault(), ready && keep())}>
        <p className="text-pretty text-quiet">Name one in your question and it answers alone. Otherwise each answers in turn, and who has nothing to add stays silent.</p>
        <label className="grid gap-1 text-[12.5px] text-quiet">Name, if you like<Field className="text-ink" value={name} onChange={e => setName(e.target.value)} maxLength={80} /></label>
        <ul aria-label="Who is in it">
          {bots.map(b => {
            const on = members.includes(b.id);
            return (
              <li key={b.id} className="border-b last:border-0">
                <label className={cn('flex min-h-11 items-center gap-3 py-2', !on && members.length >= MOST && 'opacity-50')}>
                  <input type="checkbox" className="size-4 accent-(--ks-accent)" checked={on} disabled={!on && members.length >= MOST} onChange={() => setMembers(on ? members.filter(m => m !== b.id) : [...members, b.id])} />
                  <Figure of={b.name} still size={22} /><span className="grid min-w-0"><span className="truncate">{b.name}</span><span className="truncate text-[12.5px] text-quiet">{b.label || b.does}</span></span>
                </label>
              </li>
            );
          })}
        </ul>
        <Button type="submit" look="solid" className="justify-self-start" disabled={!ready}>{of ? 'Save' : 'Open the chat'}</Button>
      </form>
    </Page>
  );
}

/** What one is, what it does by itself, and what it did. */
function One({ of, bots, back }: { of: OwnAgent; bots: OwnAgent[]; back: Back }) {
  const act = useDo();
  const has = useParts();
  const { data: all = [] } = useJobs(has('jobs'));
  const jobs = all.filter(j => of.jobs.some(o => o.id === j.id));
  const [trial, setTrial] = useState<Trial | 'works'>();
  const group = of.members.length > 0;
  const end = async () => {
    if (!(await sure(`Delete ${of.name}?`, group ? 'Its bots stay.' : 'Its jobs, files and memory go with it. Its chats stay to be read.'))) return;
    if (await act(async () => (await call(`/own-agents/${of.id}`, { method: 'DELETE' }), true))) back.go();
  };
  if (group)
    return <><GroupForm of={of} bots={bots} back={back} /><div className="mx-auto w-full max-w-[48rem] px-5 pb-6"><Button small look="bad" onClick={() => void end()}><Trash2Icon /> Delete the group</Button></div></>;
  const job = jobs[0];
  const tryOut = async () => {
    setTrial('works');
    setTrial((await act(() => call<Trial>(`/standing/${job.id}/try`, { method: 'POST' }))) || undefined);
  };
  return (
    <Page title={of.name} back={back} buttons={<Button look="solid" onClick={() => toChat(of.thread_id)}><MessageSquareIcon /> Open its chat</Button>}>
      <About of={of} jobs={jobs} />
      {trial && <Tried of={trial === 'works' ? undefined : trial} />}
      <div className="flex flex-wrap gap-2">
        {job?.can.includes('run') && <Button small onClick={() => void act(() => call(`/standing/${job.id}/run`, { method: 'POST' }), 'It begins in a moment.')}><PlayIcon /> Run it now</Button>}
        {job?.can.includes('try') && <Button small title="Once, and nothing is changed or sent" onClick={() => void tryOut()}><FlaskConicalIcon /> Try it out</Button>}
        <Button small look="bad" onClick={() => void end()}><Trash2Icon /> Delete</Button>
      </div>
      {jobs.length > 0 && <Did jobs={jobs} />}
    </Page>
  );
}

const line = 'grid gap-1 text-[12.5px] text-quiet';
/** Each part is kept as soon as one leaves it. */
function About({ of, jobs }: { of: OwnAgent; jobs: Job[] }) {
  const act = useDo();
  const { data: about } = useAboutBots();
  const [wish, setWish] = useState('');
  const [busy, setBusy] = useState(false);
  const keep = (json: object) => call<OwnAgent>(`/own-agents/${of.id}`, { method: 'PATCH', json });
  const its = jobs.find(j => j.trigger.kind === 'schedule');
  const step = (j: Job, what: string, say?: string) => void act(() => call(`/standing/${j.id}/${what}`, { method: 'POST' }), say);
  const change = async () => {
    setBusy(true);
    const done = await act(async () => {
      const got = await describeBot({ text: wish.trim(), before: { name: of.name, label: of.label, does: of.does, instructions: of.instructions, ...(its && { works: its.runs, goal: its.goal, tell: its.tell }) } });
      if (got.question) throw new Error(got.question.ask);
      // asked now: a list from before the bot was made lacks its job, and a second one would be made beside it
      const had = (await call<{ standing: Job[] }>('/standing')).standing.find(j => j.trigger.kind === 'schedule' && of.jobs.some(o => o.id === j.id));
      const { name, label, does, instructions } = got.agent;
      await keep({ name, label, does, instructions });
      if (had && got.job) await call(`/standing/${had.id}`, { method: 'PATCH', json: got.job });
      else if (had) await call(`/standing/${had.id}`, { method: 'DELETE' });
      else if (got.job) await call(`/own-agents/${of.id}/jobs`, { json: got.job });
      return true;
    }, 'Changed.');
    if (done) setWish('');
    setBusy(false);
  };
  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className={line}>Name<Field className="text-ink" key={of.name} defaultValue={of.name} maxLength={80} onBlur={e => e.target.value.trim() && e.target.value !== of.name && void act(() => keep({ name: e.target.value.trim() }), 'Kept.')} /></label>
        <label className={line}>Label<Field className="text-ink" key={of.label} defaultValue={of.label} maxLength={40} placeholder="Letters" onBlur={e => e.target.value !== of.label && void act(() => keep({ label: e.target.value.trim() }), 'Kept.')} /></label>
      </div>
      <label className={line}>What it does<Area key={of.instructions || of.does} className="field-sizing-content max-h-72 min-h-20 text-ink" defaultValue={of.instructions || of.does} maxLength={about?.instructions_chars}
        onBlur={e => { const text = e.target.value.trim(); if (text && text !== (of.instructions || of.does)) void act(() => keep({ instructions: text }), 'Kept.'); }} /></label>
      {jobs.length > 0 && <Section title="By itself"><ul>{jobs.map(j => (
        <Row key={j.id} title={first(here(j.runs))} say={j.trouble ?? (j.state === 'proposed' ? 'Waits for your yes' : j.state === 'paused' ? 'Paused' : j.next_at ? `Next ${when(j.next_at)}` : 'Finished')}
          end={j.state === 'proposed' ? <Button small look="solid" onClick={() => step(j, 'confirm', 'It works from now on.')}>Start it</Button>
            : (j.state === 'on' || j.state === 'paused') && <OnOff name={`${j.name} works by itself`} on={j.state === 'on'} set={on => step(j, on ? 'resume' : 'pause')} />} />
      ))}</ul></Section>}
      <form className="flex gap-2" onSubmit={e => (e.preventDefault(), wish.trim() && !busy && void change())}>
        <Field aria-label="What to change" placeholder="Say what to change, such as “work every Friday at 4 instead”" value={wish} onChange={e => setWish(e.target.value)} />
        <Button type="submit" className="h-10" disabled={!wish.trim() || busy}>{busy ? 'Changing' : 'Change'}</Button>
      </form>
      {about && (
        <details>
          <summary className="w-fit cursor-pointer text-[12.5px] text-quiet hover:text-ink">What it may use, and how thorough it is</summary>
          <div className="grid gap-4 pt-3">
            <div className={line}>May use<Several name="May use" of={about.tools} chosen={of.tools} set={tools => void act(() => keep({ tools }))} /></div>
            {about.depths.length > 0 && <div className={line}>Depth<Pills name="Depth" of={depthChoices(about.depths.filter(d => d !== RESEARCH)).map(({ step: d, say }): [string, string] => [d ?? '', say])} value={of.depth ?? ''} go={d => void act(() => keep({ depth: d || null }))} /></div>}
          </div>
        </details>
      )}
    </div>
  );
}

function Did({ jobs }: { jobs: Job[] }) {
  const { data: runs } = useRuns(jobs.map(j => j.id));
  return (
    <Section title="Last runs">
      {!runs?.length ? <p className="text-quiet">It has not worked yet.</p> : (
        <ul>{runs.slice(0, 10).map(r => <Row key={r.id} title={when(r.ended_at ?? r.started_at ?? r.due_at)} say={r.error ?? (r.ended_at ? plain(r.text) || 'Nothing new' : 'At work')} end={<Link to="/chat/$chat" params={{ chat: r.thread_id }} className="text-[12.5px] text-quiet underline underline-offset-2 hover:text-ink">How it was done</Link>} />)}</ul>
      )}
    </Section>
  );
}
