/* Skills: how a kind of work is done. Agents follow one whenever it fits. Team skills are the team's, and the builders
   write them; Yours are the person's own. Both can be read in from text, files or a GitHub folder. */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import { toast } from 'sonner';
import { call, why } from '@/lib/api';
import {
  addStarter, conflicted, mentioned, newestTeam, OWN, readSkills, teamKeyOf, textOf, useStarters, useTeam, type Reading, type Starter, type TeamSkill,
} from '@/lib/data/skills';
import { useCan, useDo } from '@/lib/data';
import { useWho } from '@/studio/agents/who';
import { Area, Button, Empty, Field, Icon, Lines, OnOff, Page, Sure } from '@/ui';
import { Group, Set } from './settings';

/** Where a team skill came from, in a word or a link. `ready`: it stands as the ready-made one is. */
function Source({ source, ready }: { source: string | null; ready: boolean }) {
  return source ? <a href={source} target="_blank" rel="noreferrer" className="text-accent underline underline-offset-2">From GitHub</a> : <span>{ready ? 'Ready-made' : 'Written here'}</span>;
}

/** Reads skills in: pasted text, one or more .md files, or an address. Nothing is added until the person says so. */
function Import({ add, addLabel, note }: { add: (read: Reading) => Promise<boolean>; addLabel: string; note: string }) {
  const [pasted, setPasted] = useState('');
  const [address, setAddress] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<(Reading & { from?: string })[] | null>(null);
  const [broken, setBroken] = useState<string[]>([]);
  const read = async (e: FormEvent) => {
    e.preventDefault();
    if (!pasted.trim() && !files.length && !address.trim()) return toast.error('Paste text, pick .md files, or give a GitHub address.');
    setBusy(true);
    setFound(null);   // what was read before does not stand under what is read now
    setBroken([]);
    try {
      if (address.trim()) {
        setFound(await readSkills({ address: address.trim() }));
        return;
      }
      const texts: string[] = [];
      const from: string[] = [];
      const problems: string[] = [];
      if (pasted.trim()) { texts.push(pasted); from.push('Pasted text'); }
      for (const file of files) {
        const got = await textOf(file);
        if (got.text !== undefined) { texts.push(got.text); from.push(file.name); }
        else if (got.problem) problems.push(got.problem);
      }
      setBroken(problems);
      setFound(texts.length ? (await readSkills({ texts })).map((r, i) => ({ ...r, from: from[i] })) : []);
    } catch (err) {
      toast.error(why(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="grid gap-3 py-4" aria-labelledby="import-head">
      <h3 id="import-head" className="font-semibold">Import</h3>
      <p className="text-[12.5px] text-pretty text-quiet">{note}</p>
      <form className="grid gap-2.5" onSubmit={read}>
        <Area aria-label="Paste a skill" rows={4} value={pasted} onChange={e => setPasted(e.target.value)} placeholder={'Paste a SKILL.md here, with its name and description at the top'} />
        <label className="grid gap-1 text-[13px]">
          <span>Or pick .md files</span>
          <input type="file" accept=".md,text/markdown,text/plain" multiple onChange={(e: ChangeEvent<HTMLInputElement>) => setFiles([...(e.target.files ?? [])])} />
        </label>
        <Field aria-label="Or a GitHub address" value={address} onChange={e => setAddress(e.target.value)} placeholder="Or a GitHub address, such as https://github.com/owner/repo/tree/main/skills/name" />
        <div><Button small type="submit" look="solid" disabled={busy}>{busy ? 'Reading…' : 'Read'}</Button></div>
      </form>
      {broken.map(b => <p key={b} className="text-[13px] text-bad">{b}</p>)}
      {found?.map((r, i) => <Found key={`${r.name}-${i}`} read={r} addLabel={addLabel} add={add} />)}
      {found && !found.length && !broken.length && <Empty>No skill was found in that.</Empty>}
    </section>
  );
}

/** One read skill, in full, with what was left out and whether it can be added. */
function Found({ read, add, addLabel }: { read: Reading & { from?: string }; add: (r: Reading) => Promise<boolean>; addLabel: string }) {
  const [gone, setGone] = useState(false);
  const refers = mentioned(read.text, read.left_out);
  return (
    <article className="grid gap-2 rounded-lg border p-3.5" aria-label={`Read: ${read.name || read.from || 'no name'}`}>
      <p className="font-medium">{read.name || read.from || 'No name'}{read.name && read.from && <span className="font-normal text-quiet"> from {read.from}</span>}{read.renamed_from && <span className="font-normal text-quiet"> (was “{read.renamed_from}”)</span>}</p>
      <p className="text-[13px] text-pretty text-quiet">{read.when}</p>
      {read.source && <p className="text-[12.5px]"><a href={read.source} target="_blank" rel="noreferrer" className="text-accent underline underline-offset-2">{read.source}</a></p>}
      <pre className="max-h-80 overflow-auto rounded-md bg-soft p-3 text-[12.5px] whitespace-pre-wrap">{read.text}</pre>
      {read.left_out.length > 0 && (
        <div className="text-[13px]">
          <p>Left out, and never run: {read.left_out.join(', ')}</p>
          {refers.length > 0 && <p className="text-bad">This text refers to files that were left out: {refers.join(', ')}. Its steps may not work without them.</p>}
        </div>
      )}
      {read.problem ? <p className="text-[13px] text-bad">{read.problem}</p> : gone ? <p className="text-[13px]">Added.</p> : (
        <div><Button small look="solid" onClick={() => void add(read).then(ok => ok && setGone(true))}><PlusIcon /> {addLabel}</Button></div>
      )}
    </article>
  );
}

/** Team skills: everybody reads them; builders write, switch on and off, and delete. */
export function TeamSkills() {
  const can = useCan();
  const builder = can('agent_editing');
  const client = useQueryClient();
  const who = useWho();
  const { data, error } = useTeam(can('skills'));
  const starters = useStarters(builder);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [conflict, setConflict] = useState<{ name: string; newer: TeamSkill } | null>(null);
  const names = (data ?? []).map(s => s.name);

  const change = async (what: () => Promise<unknown>, done?: string): Promise<'ok' | 'conflict' | 'failed'> => {
    try {
      await what();
      if (done) toast(done);
      return 'ok';
    } catch (e) {
      if (conflicted(e)) return 'conflict';
      toast.error(why(e));
      return 'failed';
    } finally {
      teamKeyOf(client);
    }
  };
  const onOff = (s: TeamSkill, on: boolean) => void change(() => call(`/skills/shared/${encodeURIComponent(s.name)}`, { method: 'PATCH', json: { on, revision: s.revision } }));
  const remove = (s: TeamSkill) => void change(() => call(`/skills/shared/${encodeURIComponent(s.name)}?revision=${s.revision}`, { method: 'DELETE' }), 'Deleted.');
  const addTeam = async (r: Reading, on: boolean) => {
    const made = await change(() => call('/skills/shared', { method: 'POST', json: { name: r.name, when: r.when, text: r.text, on, source: r.source } }), on ? 'Added.' : 'Added, switched off.');
    if (made === 'conflict') toast.error(`There is already a skill called ${r.name}.`);
    return made === 'ok';
  };
  const take = async (s: Starter) => {
    const made = await change(() => addStarter(s), s.template ? 'Added, switched off: fill in its blanks first.' : 'Added.');
    if (made === 'conflict') toast.error(`There is already a skill called ${s.name}.`);
  };

  return (
    <Page title="Skills for the team" buttons={builder && editing !== 'new' && <Button look="solid" onClick={() => setEditing('new')}><PlusIcon /> New skill</Button>}>
      {error ? <Empty>{why(error)}</Empty> : !data ? <Lines /> : (
        <>
          <Group title="Team" say={builder ? 'Agents follow the ones that are on. Deleting one: agents that name it go on without it.' : 'Agents follow the ones that are on.'}>
            {editing === 'new' && builder && <Editor key="new" onDone={() => setEditing(null)} onSaved={() => setEditing(null)} />}
            {data.length === 0 && editing !== 'new' && <Empty>No team skill yet.</Empty>}
            {data.map(s => editing === s.name && builder ? (
              <Editor key={s.name} skill={s} conflict={conflict?.name === s.name ? conflict.newer : undefined}
                onConflict={async () => {
                  const newer = await newestTeam(s.name);
                  if (newer) setConflict({ name: s.name, newer });
                  toast.error('Somebody changed this skill. The newer one is shown below; what you typed is kept.');
                }}
                onDone={() => { setEditing(null); setConflict(null); }}
                onSaved={() => { setEditing(null); setConflict(null); }} />
            ) : (
              <Set key={s.name} name={s.name} say={s.when}>
                <span className="flex flex-wrap items-center gap-3 text-[12.5px] text-quiet">
                  <span>{s.on ? 'On' : 'Off'} · <Source source={s.source} ready={starters.data?.some(x => x.name === s.name && x.text === s.text) ?? false} /> · changed {new Date(s.changed_at).toLocaleDateString()}{s.changed_by && ` by ${who(s.changed_by)}`}</span>
                  {builder && (
                    <span className="flex items-center gap-1">
                      <Icon name={`Change ${s.name}`} onClick={() => setEditing(s.name)}><PencilIcon /></Icon>
                      <Sure name={`Delete ${s.name}`} icon={<Trash2Icon />} say="Delete" go={() => remove(s)} />
                      <OnOff name={`Use ${s.name}`} on={s.on} set={on => onOff(s, on)} />
                    </span>
                  )}
                </span>
              </Set>
            ))}
          </Group>
          {builder && starters.data && (
            <Group title="Ready-made" say="Add one with a press. Ones with blanks are added switched off: fill them in first.">
              {starters.data.map(s => (
                <Set key={s.name} name={s.name} say={s.when}>
                  <Button small disabled={names.includes(s.name)} onClick={() => void take(s)}>{names.includes(s.name) ? <><CheckIcon /> Added</> : <><PlusIcon /> {s.template ? 'Add, switched off' : 'Add'}</>}</Button>
                </Set>
              ))}
            </Group>
          )}
          {builder && <Import note="A skill is an instruction that agents follow, so read it first. Scripts that came with it were left out and are never run." add={r => addTeam(r, false)} addLabel="Add, switched off" />}
        </>
      )}
    </Page>
  );
}

/** A team skill being written, with its revision. On a change by somebody else the newer one is shown beside it. */
function Editor({ skill, conflict, onConflict, onDone, onSaved }: {
  skill?: TeamSkill; conflict?: TeamSkill; onConflict?: () => Promise<void>; onDone: () => void; onSaved: () => void;
}) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent<HTMLFormElement>, revision: number) => {
    e.preventDefault();
    const json = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    try {
      if (skill) await call(`/skills/shared/${encodeURIComponent(skill.name)}`, { method: 'PATCH', json: { when: json.when, text: json.text, revision } });
      else await call('/skills/shared', { method: 'POST', json: { name: json.name, when: json.when, text: json.text, on: true, source: null } });
      toast('Kept.');
      onSaved();
    } catch (err) {
      if (skill && conflicted(err) && onConflict) await onConflict();
      else toast.error(why(err));
    } finally {
      setBusy(false);
      teamKeyOf(client);
    }
  };
  return (
    <form className="grid gap-2.5 py-4" onSubmit={e => void save(e, conflict ? conflict.revision : skill?.revision ?? 0)}>
      {skill ? <p className="font-medium">{skill.name}</p> : <Field name="name" required maxLength={64} aria-label="Name" placeholder="Name, such as: weekly-stall-report" pattern="[a-z0-9]+(-[a-z0-9]+)*" title="Letters a to z, digits and single hyphens" />}
      <Field name="when" required maxLength={1024} defaultValue={skill?.when} aria-label="When to use it" placeholder="What it does and when to use it" />
      <Area name="text" required rows={8} maxLength={20_000} defaultValue={skill?.text} aria-label="How it is done" placeholder={'How it is done, step by step:\n1. Begin with what changed.\n2. Then what is still open.'} />
      {conflict && (
        <div className="grid gap-2 rounded-lg border border-bad p-3 text-[13px]">
          <p>Somebody changed this skill while you were writing. Their version:</p>
          <pre className="max-h-60 overflow-auto whitespace-pre-wrap">{conflict.when}{'\n\n'}{conflict.text}</pre>
          <p>Press Save to keep what you typed over it, or Use theirs to drop what you typed.</p>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button small type="submit" look="solid" disabled={busy}>Save</Button>
        {conflict && <Button small look="quiet" onClick={onDone}>Use theirs</Button>}
        {!conflict && <Button small look="quiet" onClick={onDone}>Cancel</Button>}
      </div>
    </form>
  );
}

/** The person's own skills, with Import. Their own chats use them; `useSkills` is read by the composer too. */
export const useSkills = () => {
  const on = useCan()('skills');
  return useQuery({ queryKey: ['skills'], queryFn: async () => (await call<{ skills: Own[] }>('/skills')).skills, enabled: on });
};
interface Own { id: string; name: string; when: string; text: string; on: boolean }
export function Skills() {
  const act = useDo();
  const [edits, setEdits] = useState<string>();
  const { data, error } = useSkills();
  const form = (was?: Own) => (
    <form key={was?.id ?? 'new'} className="grid gap-2.5 py-4" onSubmit={e => {
      e.preventDefault();
      const json = Object.fromEntries(new FormData(e.currentTarget));
      void act(() => call(`/skills${was ? `/${was.id}` : ''}`, { method: was ? 'PATCH' : 'POST', json }), 'Kept.').then(kept => kept && setEdits(undefined));
    }}>
      <Field autoFocus name="name" required maxLength={OWN.name} defaultValue={was?.name} aria-label="Name" placeholder="Name, such as: Weekly report" />
      <Field name="when" required maxLength={OWN.when} defaultValue={was?.when} aria-label="When to use it" placeholder="When to use it, such as: when I ask how the week went" />
      <Area name="text" required rows={5} maxLength={OWN.text} defaultValue={was?.text} aria-label="How it is done" placeholder={'How it is done, step by step:\n1. Begin with what changed since last week.\n2. Then what is still open, and who has it.'} />
      <div className="flex gap-2"><Button small type="submit" look="solid">Save</Button><Button small look="quiet" onClick={() => setEdits(undefined)}>Cancel</Button></div>
    </form>
  );
  return (
    <Page title="Your skills"
      buttons={edits !== 'new' && <Button look="solid" onClick={() => setEdits('new')}><PlusIcon /> New skill</Button>}>
      {error ? <Empty>{why(error)}</Empty> : !data ? <Lines /> : (
        <>
          <Group title="Yours">
            {edits === 'new' && form()}
            {data.length === 0 && edits !== 'new' && <Empty>No skill yet.</Empty>}
            {data.map(s => edits === s.id ? form(s) : (
              <Set key={s.id} name={s.name} say={s.when}>
                <span className="flex items-center gap-1">
                  <Icon name={`Change ${s.name}`} onClick={() => setEdits(s.id)}><PencilIcon /></Icon>
                  <Sure name={`Delete ${s.name}`} icon={<Trash2Icon />} go={() => void act(() => call(`/skills/${s.id}`, { method: 'DELETE' }))} />
                  <OnOff name={`Use ${s.name}`} on={s.on} set={on => void act(() => call(`/skills/${s.id}`, { method: 'PATCH', json: { on } }))} />
                </span>
              </Set>
            ))}
          </Group>
          <Import note={`Your skills have limits: a name of ${OWN.name} characters, a description of ${OWN.when} and a text of ${OWN.text}.`}
            add={async r => {
              if (r.name.length > OWN.name || r.when.length > OWN.when || r.text.length > OWN.text) {
                toast.error(`Too long for your own skills: the name is at most ${OWN.name}, the description ${OWN.when} and the text ${OWN.text} characters.`);
                return false;
              }
              return !!(await act(() => call('/skills', { method: 'POST', json: { name: r.name, when: r.when, text: r.text } }), 'Added.'));
            }}
            addLabel="Add" />
        </>
      )}
    </Page>
  );
}
