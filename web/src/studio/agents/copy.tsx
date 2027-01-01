/* Make a copy: asks for the name of the copy, and opens the editor with this document under that name. Nothing is saved here. */
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useSpecList, type Doc } from '@/lib/data/specs';
import { cn } from '@/lib/format';
import { Button, Field } from '@/ui';
import { labelOf, NAME, setLabel as withLabel } from './draft';
import { offerSeed } from './seed';

export function CopyForm({ doc, close }: { doc: Doc; close: () => void }) {
  const to = useNavigate();
  const { data } = useSpecList();
  const [name, setName] = useState('');
  const [label, setLabel] = useState(() => (labelOf(doc) ? `${labelOf(doc)} (copy)` : ''));
  const clean = name.trim();
  const taken = data?.agents.some(a => a.name === clean) ?? false;
  const problem = !clean ? '' : !NAME.test(clean) ? 'Use small letters, digits and underscores, starting with a letter.' : taken ? 'There is already an agent with this name. Choose another.' : '';
  return (
    <form className="rise grid gap-3 rounded-xl border bg-side p-4" onSubmit={e => {
      e.preventDefault();
      if (!clean || problem) return;
      offerSeed(clean, withLabel(doc, label));
      close();
      void to({ to: '/agents/$name', params: { name: clean } });
    }}>
      <label className="grid gap-1 font-medium">Name of the copy
        <Field autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="sales_2" className="font-normal" aria-invalid={!!problem} aria-describedby="copy-name-help" />
      </label>
      <p id="copy-name-help" className={cn('text-[12.5px] text-pretty', problem ? 'text-bad' : 'text-quiet')}>
        {problem || 'The copy opens in the editor with this agent’s settings. Nothing is saved until you save it.'}
      </p>
      <label className="grid gap-1 font-medium">Name shown to people
        <Field value={label} onChange={e => setLabel(e.target.value)} placeholder="Sales for the north" className="font-normal" />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" look="solid" disabled={!clean || !!problem}>Open the copy</Button>
        <Button look="quiet" onClick={close}>Cancel</Button>
      </div>
    </form>
  );
}
