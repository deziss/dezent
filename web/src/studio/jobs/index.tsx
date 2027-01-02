/* Jobs: what agents do by themselves. Here they are made, changed, tried out and looked after. */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlarmClockIcon, CirclePauseIcon, CopyIcon, EllipsisIcon, PlusIcon, WebhookIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { call, why } from '@/lib/api';
import { useAgents, useDo, useJobs, useRuns, type Job } from '@/lib/data';
import { here, HERE, when } from '@/lib/format';
import { toChat } from '@/lib/nav';
import { Tried, type Trial } from '@/parts/pages';
import { Set } from '@/parts/settings';
import { Area, Button, Empty, Field, Icon, Lines, Menu, OnOff, Page, Row, Section, Select } from '@/ui';
import { sure } from '@/ui/ask';
import { bodyOf, DAYS, EMPTY, formOf, isHere, LEAST_MINUTES, missing, type JobForm, type When } from './logic';
import { filled, READY } from './ready';

type Open = { job: Job | null; form: JobForm };

export function Jobs() {
  const { data, error } = useJobs();
  const { data: agents = [] } = useAgents();
  const [open, setOpen] = useState<Open | 'choose'>();
  const [shown, setShown] = useState<string>();
  const close = () => setOpen(undefined);
  const edit = (job: Job) => setOpen({ job, form: formOf(job) });
  const blank = () => setOpen({ job: null, form: { ...EMPTY, entry: agents[0]?.name ?? '' } });
  if (open && open !== 'choose')
    return <Editor key={open.job?.id ?? open.form.name} of={open} close={close} saved={job => (close(), setShown(job.id))} />;
  const ready = (
    <ul>{READY.map(r => <Row key={r.label} title={r.label} say={<>{r.about} <span className="whitespace-nowrap">Needs {r.needs}.</span></>}
      end={<Button small aria-label={`Use ${r.label}`} onClick={() => setOpen({ job: null, form: filled(r, agents) })}>Use</Button>} />)}</ul>
  );
  if (open === 'choose')
    return (
      <Page title="New job" back={{ say: 'Jobs', go: close }} buttons={<Button look="solid" onClick={blank}>Start empty</Button>}>
        <Section title="Or take a ready-made one and change it">{ready}</Section>
      </Page>
    );
  return (
    <Page title="Jobs" buttons={<Button look="solid" onClick={() => setOpen('choose')}><PlusIcon /> New job</Button>}>
      {error ? <Empty>{why(error)}</Empty> : !data ? <Lines /> : !data.length ? (
        <>
          <Empty><AlarmClockIcon className="mx-auto mb-3 size-6" />No jobs yet. An agent can work at set times, or when GitHub, Grafana or a script calls.</Empty>
          <Section title="Ready-made">{ready}</Section>
        </>
      ) : <ul>{data.map(j => <Line key={j.id} of={j} open={shown === j.id} toggle={() => setShown(shown === j.id ? undefined : j.id)} edit={() => edit(j)} />)}</ul>}
    </Page>
  );
}

const STATES: Record<string, string> = { proposed: 'Suggested', paused: 'Paused', done: 'Finished', ended: 'Finished' };
function Line({ of: j, open, toggle, edit }: { of: Job; open: boolean; toggle: () => void; edit: () => void }) {
  const [trial, setTrial] = useState<Trial | 'works'>();
  const { data: agents } = useAgents();
  const act = useDo();
  const post = (what: string, say?: string) => void act(() => call(`/standing/${j.id}/${what}`, { method: 'POST' }), say);
  const tryOut = async () => {
    setTrial('works');
    setTrial((await act(() => call<Trial>(`/standing/${j.id}/try`, { method: 'POST' }))) || undefined);
  };
  const remove = async () => (await sure(`Delete “${j.name}”?`, 'It stops for good.')) && act(() => call(`/standing/${j.id}`, { method: 'DELETE' }));
  return (
    <Row
      icon={j.state === 'paused' ? <CirclePauseIcon /> : j.trigger.kind === 'webhook' ? <WebhookIcon /> : <AlarmClockIcon />}
      title={j.name}
      say={[STATES[j.state], agents?.find(a => a.name === j.entry)?.label ?? j.entry, here(j.runs), j.trouble].filter(Boolean).join(' · ')}
      go={toggle}
      under={(open || trial || j.state === 'proposed') && (
        <div className="grid gap-4 pt-1.5 pb-3">
          <p className="text-pretty whitespace-pre-line">{j.goal}</p>
          {j.next_at && j.state === 'on' && <p className="text-[12.5px] text-quiet">Next {when(j.next_at)}</p>}
          {trial && <Tried of={trial === 'works' ? undefined : trial} />}
          {open && j.trigger.kind === 'webhook' && j.state !== 'proposed' && <Hook job={j} />}
          {open && <Past job={j} />}
        </div>
      )}
      end={
        <>
          {j.can.includes('confirm') && <Button small look="solid" onClick={() => post('confirm', 'It runs from now on.')}>Start it</Button>}
          <Menu choices={[
            ...(j.can.includes('edit') ? [{ say: 'Change', go: edit }] : []),
            ...(j.can.includes('try') ? [{ say: 'Try it out', go: () => void tryOut() }] : []),
            ...(j.can.includes('run') ? [{ say: 'Run it now', go: () => post('run', 'It has begun.') }] : []),
            ...(j.thread_id && j.last_run_at ? [{ say: 'Open its chat', go: () => toChat(j.thread_id!) }] : []),
            ...(j.can.includes('pause') ? [{ say: 'Pause', go: () => post('pause') }] : []),
            ...(j.can.includes('resume') ? [{ say: 'Go on', go: () => post('resume') }] : []),
            { say: 'Delete', bad: true, go: () => void remove() },
          ]}><Icon name={`More for ${j.name}`}><EllipsisIcon /></Icon></Menu>
        </>
      }
    />
  );
}

const ENDED: Record<string, string> = { finished: 'Done', waiting: 'Waits for you', failed: 'Failed', cancelled: 'Stopped' };
/** What it did, the last first. */
function Past({ job }: { job: Job }) {
  const { data } = useRuns([job.id]);
  if (!data) return <Lines n={1} />;
  if (!data.length) return <p className="text-[12.5px] text-quiet">It has not run yet.</p>;
  return (
    <Section title="Last runs">
      <ul>{data.slice(0, 5).map(r => (
        <Row key={r.id} title={<span className="line-clamp-2">{r.error ?? (r.text.replace(/^\s*[-*] /gm, '').replace(/[*_#|]+/g, '') || 'It works on it.')}</span>}
          say={[r.asked_at && !r.ended_at ? ENDED.waiting : r.outcome ? ENDED[r.outcome] : 'Works', when(r.started_at ?? r.due_at), r.ended_at && !r.told && 'nothing new to tell'].filter(Boolean).join(' · ')} />
      ))}</ul>
      <div><Button small onClick={() => toChat(data[0].thread_id)}>Read the whole in its chat</Button></div>
    </Section>
  );
}

/** Where another system calls, and the secret it shows. */
function Hook({ job }: { job: Job }) {
  const lists = useQueryClient();
  const act = useDo();
  const { data, error } = useQuery({ queryKey: ['hook', job.id], queryFn: () => call<{ path: string; secret: string }>(`/standing/${job.id}/hook`), staleTime: Infinity });
  const [seen, setSeen] = useState(false);
  if (error) return <p className="text-bad">{why(error)}</p>;
  if (!data) return <Lines n={2} />;
  const url = `${location.origin}/api${data.path}`;
  const anew = async () => {
    if (!(await sure('Make a new secret?', 'Calls with the one before are refused from then on.', 'Make it'))) return;
    const made = await act(() => call<{ path: string; secret: string }>(`/standing/${job.id}/hook`, { method: 'POST' }), 'There is a new secret.');
    if (made) lists.setQueryData(['hook', job.id], made);
  };
  return (
    <Section title="Calls that wake it">
      <Copy name="Address" value={url} />
      <Copy name="Secret" value={data.secret} shown={seen ? data.secret : 'whsec_••••••••••••'} />
      <div className="flex gap-2"><Button small onClick={() => setSeen(!seen)}>{seen ? 'Hide the secret' : 'Show the secret'}</Button><Button small onClick={() => void anew()}>New secret</Button></div>
      <ul className="grid list-disc gap-1 pl-5 text-[12.5px] text-pretty text-quiet">
        {isHere(location.hostname) && <li className="text-warn">This address is only reachable from this computer. GitHub needs one on the internet.</li>}
        <li>GitHub: under Settings → Webhooks, give the address, the content type <code>application/json</code> and the secret, and choose Workflow runs. Put <code>?if=workflow_run.conclusion=failure</code> after the address, and only failed runs wake it.</li>
        <li>Grafana, Alertmanager, Argo CD or a script: send JSON with the header <code>Authorization: Bearer</code> and the secret.</li>
        <li>Calls that come within {LEAST_MINUTES} minutes of its last run are read together in the next one. Each run uses your model.</li>
      </ul>
    </Section>
  );
}
function Copy({ name, value, shown = value }: { name: string; value: string; shown?: string }) {
  const copy = () => void navigator.clipboard.writeText(value).then(() => toast(`${name} copied.`), () => toast.error('Your browser did not let it be copied.'));
  return (
    <p className="flex items-center gap-2 rounded-lg border bg-card py-1 pr-1 pl-3">
      <span className="w-16 shrink-0 text-[12.5px] text-quiet">{name}</span><code className="min-w-0 flex-1 truncate text-[12.5px]">{shown}</code>
      <Icon name={`Copy the ${name.toLowerCase()}`} onClick={copy}><CopyIcon /></Icon>
    </p>
  );
}

const WHEN: [When, string][] = [
  ['workday', 'Every workday'], ['day', 'Every day'], ['week', 'On days of the week'], ['month', 'Once a month'], ['minutes', 'Every so many minutes'], ['once', 'One time'], ['webhook', 'When another system calls'],
];
const Label = ({ say, children }: { say: string; children: ReactNode }) => <label className="grid gap-1.5"><span className="font-medium">{say}</span>{children}</label>;
function Editor({ of: { job, form }, close, saved }: { of: Open; close: () => void; saved: (job: Job) => void }) {
  const [f, setForm] = useState(form);
  const [busy, setBusy] = useState(false);
  const { data: agents = [] } = useAgents();
  const act = useDo();
  const set = (some: Partial<JobForm>) => setForm(was => ({ ...was, ...some }));
  const lacks = missing(f);
  const save = async () => {
    setBusy(true);
    const json = bodyOf(f, job?.trigger.schedule?.timezone ?? HERE, !job);
    const done = await act(() => call<Job>(job ? `/standing/${job.id}` : '/standing', { method: job ? 'PATCH' : 'POST', json }), job ? 'Changed.' : f.when === 'webhook' ? 'Made. Its address and secret are below.' : 'It runs from now on.');
    setBusy(false);
    if (done) saved(done);
  };
  const clock = ['workday', 'day', 'week', 'month'].includes(f.when);
  return (
    <Page title={job ? 'Change a job' : 'New job'} back={{ say: 'Jobs', go: close }}>
      <form className="grid gap-5" onSubmit={e => (e.preventDefault(), !lacks && !busy && void save())}>
        <Label say="Name"><Field value={f.name} maxLength={80} onChange={e => set({ name: e.target.value })} /></Label>
        <Label say="What it should do"><Area rows={6} value={f.goal} placeholder="Say what to look at, what to tell you, and what to do when nothing is found." onChange={e => set({ goal: e.target.value })} /></Label>
        <Label say="Who does it"><Select name="Who does it" value={f.entry} disabled={!!job} set={entry => set({ entry })} of={agents.map(a => [a.name, a.label])} /></Label>
        <div className="grid gap-3">
          <Label say="When"><Select name="When" value={f.when} set={w => set({ when: w as When })} of={[...(job && form.when === 'kept' ? [['kept', here(job.runs)] as [string, string]] : []), ...WHEN]} /></Label>
          {f.when === 'week' && <div role="group" aria-label="Days" className="flex flex-wrap gap-1">{DAYS.map(d => (
            <button key={d} type="button" aria-pressed={f.on.includes(d)} aria-label={d} onClick={() => set({ on: f.on.includes(d) ? f.on.filter(x => x !== d) : [...f.on, d] })}
              className="h-9 rounded-full px-3 text-[12.5px] font-medium text-quiet capitalize hover:bg-soft aria-pressed:bg-accent aria-pressed:text-ground">{d.slice(0, 3)}</button>
          ))}</div>}
          {f.when === 'month' && <Select name="Day of the month" value={f.day} set={day => set({ day })} of={[...Array.from({ length: 31 }, (_, i) => [String(i + 1), `Day ${i + 1}`] as [string, string]), ['last', 'The last day']]} />}
          {clock && <div className="flex flex-wrap items-center gap-2">
            {f.at.map((t, i) => <Field key={i} type="time" aria-label={`Time ${i + 1}`} value={t} className="w-32" onChange={e => set({ at: f.at.map((x, k) => (k === i ? e.target.value : x)) })} />)}
            {f.at.length > 1 && <Button small look="quiet" onClick={() => set({ at: f.at.slice(0, -1) })} type="button">Fewer</Button>}
            {f.at.length < 4 && <Button small look="quiet" type="button" onClick={() => set({ at: [...f.at, '17:00'] })}><PlusIcon /> Another time</Button>}
            <span className="text-[12.5px] text-quiet">{job?.trigger.schedule?.timezone ?? HERE}</span>
          </div>}
          {f.when === 'minutes' && <Field type="number" aria-label="Minutes" min={LEAST_MINUTES} value={f.minutes} className="w-32" onChange={e => set({ minutes: e.target.value })} />}
          {f.when === 'once' && <Field type="datetime-local" aria-label="Date and time" value={f.once} className="w-60" onChange={e => set({ once: e.target.value })} />}
          {f.when === 'webhook' && <p className="text-[12.5px] text-pretty text-quiet">GitHub, Grafana, Alertmanager or a script. You get the address and its secret once the job is saved.</p>}
        </div>
        <div className="divide-y border-y">
          <Set name="Tell me each time" say="Otherwise only when a figure or a source is new."><OnOff name="Tell me each time" on={f.tell === 'always'} set={on => set({ tell: on ? 'always' : 'changes' })} /></Set>
          <Set name="It may ask me" say="Also for your yes before it changes something. It waits up to three days. Otherwise it only reads and reports."><OnOff name="It may ask me" on={f.asks} set={asks => set({ asks })} /></Set>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button look="solid" type="submit" disabled={!!lacks || busy}>{job ? 'Save' : 'Start it'}</Button>
          <Button type="button" look="quiet" onClick={close}>Cancel</Button>
          {lacks && <span className="text-[12.5px] text-quiet">{lacks}</span>}
        </div>
      </form>
    </Page>
  );
}
