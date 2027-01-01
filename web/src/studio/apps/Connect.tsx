/* Connect an app, or change how it is reached. A key is typed, never shown again; a kept one stays unless typed over. */
import { PlusIcon, XIcon } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Refused, why } from '@/lib/api';
import { type App, saveApp } from '@/lib/data';
import { cn, first } from '@/lib/format';
import { Button, Field, Icon, Select } from '@/ui';
import { addressProblem, EMPTY, type Field as FieldName, type Form, formOf, fieldOf, headersOf, nameProblem, originOf, PRESETS, type Preset, withPath } from './model';

type Errors = Partial<Record<FieldName, string>>;
const TRANSPORTS: [Form['transport'], string][] = [['streamable_http', 'Streamable HTTP (most servers)'], ['sse', 'SSE (older servers)']];

export function AppForm({ of: app, close, saved }: { of?: App; close: () => void; saved: (name: string) => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState<Form>(app ? formOf(app) : EMPTY);
  const [preset, setPreset] = useState<Preset | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Form>) => setForm(f => ({ ...f, ...patch }));
  const moved = !!app && !!originOf(form.url) && originOf(form.url) !== originOf(app.url ?? '');
  const address = withPath(form.url, preset?.path);

  const choose = (p: Preset) => {
    setPreset(p);
    if (app) return;
    // the name of another preset goes, one that was typed stays
    if (!form.name || PRESETS.some(one => one.id === form.name)) set({ name: p.id === 'any' ? '' : p.id });
    // a hosted app has its address; a preset without one keeps what was typed, or the last preset's address goes
    if (p.url) set({ url: p.url });
    else if (preset?.url && form.url === preset.url) set({ url: '' });
  };
  const fail = (e: unknown) => {
    if (!(e instanceof Refused)) return setErrors({ top: why(e) });
    if (e.code === 'mcp.changed') return setErrors({ top: 'Somebody changed this app meanwhile. Close this and read it again, then change it.' });
    if (e.code === 'mcp.address_refused') return setErrors({ address: first(e.message) });
    setErrors({ [fieldOf(e.message)]: first(e.message) } as Errors);
  };

  const submit = async () => {
    const found: Errors = {};
    const name = app ? app.name : form.name.trim();
    if (!app && nameProblem(name)) found.name = nameProblem(name)!;
    const bad = addressProblem(address);
    if (bad) found.address = bad;
    const built = bad ? null : headersOf({ ...form, url: address }, { names: app?.headers ?? [], movedHost: moved });
    if (built && 'problem' in built) found[built.problem.field] = built.problem.message;
    if (Object.keys(found).length) return setErrors(found);
    setErrors({});
    setBusy(true);
    try {
      await saveApp(name, {
        url: address, transport: form.transport, headers: built && 'headers' in built ? built.headers : undefined,
        reads: app?.reads ?? [], timeout: app?.timeout ?? 30, based_on: app?.version ?? 0,
      });
      toast(app ? 'Saved.' : `${name} is connected. Its tools are next.`);
      void qc.invalidateQueries({ queryKey: ['apps'] });
      void qc.invalidateQueries({ queryKey: ['agent-parts'] });
      void qc.invalidateQueries({ queryKey: ['app', name] });
      saved(name);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const rows = form.rows;
  const setRow = (i: number, patch: Partial<Form['rows'][number]>) => set({ rows: rows.map((r, n) => (n === i ? { ...r, ...patch } : r)) });
  const keptRow = (name: string) => !!app?.headers.some(h => h.toLowerCase() === name.trim().toLowerCase());

  return (
    <form noValidate className="rise grid gap-4 rounded-xl border bg-side p-4" aria-label={app ? `Change ${app.name}` : 'Connect an app'}
      onSubmit={e => (e.preventDefault(), void submit())}>
      {errors.top && <p role="alert" className="text-[13px] text-pretty text-bad">{errors.top}</p>}
      {!app && (
        <div className="grid gap-2">
          <span className="text-[12.5px] font-medium text-quiet">Start from</span>
          <div className="flex flex-wrap gap-2">
            {PRESETS.map(p => (
              <Button key={p.id} small aria-pressed={preset?.id === p.id} look={preset?.id === p.id ? 'soft' : 'line'} onClick={() => choose(p)}>{p.name}</Button>
            ))}
          </div>
          {preset && <p className="text-[12.5px] text-pretty text-quiet">{preset.note}</p>}
        </div>
      )}
      {!app && (
        <Labelled label="Name" problem={errors.name} hint="Small letters, digits, - and _. It is how agents and this page name the app.">
          <Field value={form.name} onChange={e => set({ name: e.target.value })} aria-invalid={!!errors.name} placeholder="tickets" autoComplete="off" spellCheck={false} className="font-normal" />
        </Labelled>
      )}
      <Labelled label="Address" problem={errors.address}
        hint={moved ? 'Another host than before: the key must be typed again.' : 'Where its MCP server listens. Anything after a ? is refused: a key goes in the key field.'}>
        <Field value={form.url} onChange={e => set({ url: e.target.value })} aria-invalid={!!errors.address} placeholder={preset?.placeholder ?? 'https://tools.example.org/mcp'}
          inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} className="font-normal" />
      </Labelled>
      <Labelled label="Transport" hint="Most servers speak streamable HTTP.">
        <Select name="Transport" value={form.transport} set={t => set({ transport: t as Form['transport'] })} of={TRANSPORTS} className="h-10 font-normal" />
      </Labelled>
      <Labelled label="Key" problem={errors.key}
        hint={form.keyKept && !form.key
          ? 'Kept, and never shown. Type a key to replace it, or leave this empty to keep it.'
          : 'Sent as Authorization: Bearer with each request. Kept by Dezent, and never shown again.'}>
        <Field type="password" value={form.key} onChange={e => set({ key: e.target.value })} aria-invalid={!!errors.key} autoComplete="new-password"
          placeholder={form.keyKept ? 'Kept: type to replace' : ''} className="font-normal" />
      </Labelled>
      <div className="grid gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12.5px] font-medium text-quiet">Other headers</span>
          <Button small look="quiet" onClick={() => set({ rows: [...rows, { name: '', value: '' }] })}><PlusIcon /> Add a header</Button>
        </div>
        {errors.headers && <p role="alert" className="text-[12.5px] text-pretty text-bad">{errors.headers}</p>}
        {rows.map((row, i) => (
          <div key={i} className="flex items-center gap-2">
            <Field aria-label={`Header ${i + 1} name`} value={row.name} onChange={e => setRow(i, { name: e.target.value })} placeholder="X-Team" autoComplete="off" spellCheck={false} className="w-40 shrink-0 font-normal" />
            <Field aria-label={`Header ${i + 1} value`} type="password" value={row.value} onChange={e => setRow(i, { value: e.target.value })} autoComplete="new-password"
              placeholder={keptRow(row.name) ? 'Kept: type to replace' : 'Value'} className="min-w-0 flex-1 font-normal" />
            <Icon name={`Take out header ${i + 1}`} onClick={() => set({ rows: rows.filter((_, n) => n !== i) })}><XIcon /></Icon>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" look="solid" disabled={busy}>{app ? 'Save' : 'Connect'}</Button>
        <Button look="quiet" onClick={close}>Cancel</Button>
        <p className={cn('text-[12.5px] text-pretty', moved ? 'text-warn' : 'text-quiet')}>
          {app && address !== app.url ? 'A new address starts with no tools accepted: accept them again.' : 'Its tools are looked at next. No agent gets one before you accept it.'}
        </p>
      </div>
    </form>
  );
}

function Labelled({ label, hint, problem, children }: { label: string; hint: string; problem?: string; children: ReactNode }) {
  return (
    <label className="grid min-w-0 gap-1.5 font-medium">
      {label}
      {children}
      {problem ? <span role="alert" className="text-[12.5px] font-normal text-pretty text-bad">{problem}</span> : <span className="text-[12.5px] font-normal text-pretty text-quiet">{hint}</span>}
    </label>
  );
}
