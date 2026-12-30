/* Who may sign in, and what they may do. Only admins see it. */
import { PlusIcon } from 'lucide-react';
import { useState } from 'react';
import { call, why } from '@/lib/api';
import { useDo, useMe, usePeople, type Person, type Role } from '@/lib/data';
import { cn, count, when } from '@/lib/format';
import { Button, Empty, Field, Lines, Page, Select } from '@/ui';
import { sure } from '@/ui/ask';

const ROLES: [Role, string][] = [['user', 'User'], ['builder', 'Builder'], ['admin', 'Admin']];

export function People() {
  const { data: me } = useMe();
  const { data, error } = usePeople();
  const [adds, setAdds] = useState(false);
  const active = data?.filter(p => p.active).length ?? 0;
  return (
    <Page title="People" buttons={!adds && data && <Button look="solid" onClick={() => setAdds(true)}><PlusIcon /> Add a person</Button>}>
      <p className="max-w-[62ch] text-pretty text-quiet">Only the people listed here can sign in. Users chat with agents, builders also change them, and admins also manage this list.</p>
      {adds && <Add close={() => setAdds(false)} />}
      {error ? <Empty>{why(error)}</Empty> : !data ? <Lines /> : (
        <section aria-label="People">
          <p className="nums border-b pb-2 text-[12.5px] text-quiet">{count(active, 'person', 'people')} can sign in</p>
          <ul>{[...data].sort((a, b) => Number(b.active) - Number(a.active) || nameOf(a).localeCompare(nameOf(b))).map(p => <One key={p.id} of={p} me={p.id === me?.id} />)}</ul>
        </section>
      )}
    </Page>
  );
}
const nameOf = (p: Person) => p.name || p.email;

function Add({ close }: { close: () => void }) {
  const act = useDo();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('user');
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    const done = await act(async () => (await call('/people', { json: { email: email.trim(), role } }), true), `${email.trim()} can sign in now.`);
    setBusy(false);
    if (done) close();
  };
  return (
    <form className="rise grid gap-3 rounded-xl border bg-side p-4" onSubmit={e => (e.preventDefault(), void add())}>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid min-w-0 flex-1 basis-60 gap-1 font-medium">Email address<Field autoFocus type="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="name@company.com" className="font-normal" /></label>
        <label className="grid gap-1 font-medium">Role<Select value={role} set={r => setRole(r as Role)} of={ROLES} className="h-10 font-normal" /></label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" look="solid" disabled={busy || !email.trim()}>Add</Button><Button look="quiet" onClick={close}>Cancel</Button>
        <p className="text-[12.5px] text-pretty text-quiet">No email is sent. Tell them the address of this page.</p>
      </div>
    </form>
  );
}

function One({ of: p, me }: { of: Person; me: boolean }) {
  const act = useDo();
  const name = nameOf(p);
  const change = (json: { role?: Role; active?: boolean }, said: string) => void act(() => call(`/people/${p.id}`, { method: 'PATCH', json }), said);
  const end = async () => {
    if (await sure(`Remove access for ${name}?`, 'They are signed out and cannot sign in again until you allow it. Their chats stay.', 'Remove access')) change({ active: false }, `${name} can no longer sign in.`);
  };
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b py-3">
      <div className={cn('grid min-w-0 flex-1 basis-56', !p.active && 'text-quiet')}>
        <p className="truncate font-medium">{name}{me && <span className="font-normal text-quiet"> (you)</span>}</p>
        <p className="truncate text-[12.5px] text-quiet">{p.name ? p.email : 'Has not signed in yet'}</p>
      </div>
      <p className="w-52 text-[12.5px] text-quiet max-md:hidden">{p.signed_in_at ? `Signed in ${when(p.signed_in_at).replace(/^\d.*/, t => `today, ${t}`).replace(/^Y/, 'y')}` : p.name && 'Has not signed in yet'}</p>
      {p.fixed ? <p className="w-60 text-right text-[12.5px] text-quiet max-sm:w-auto max-sm:text-left">Admin, set on the server</p> : (
        <div className="flex w-60 items-center justify-end gap-1 max-sm:w-auto">
          {p.active ? (
            <>
              <Select name={`Role of ${name}`} value={p.role} set={r => change({ role: r as Role }, `${name} is now ${{ user: 'a user', builder: 'a builder', admin: 'an admin' }[r as Role]}.`)} of={ROLES} disabled={me} />
              {!me && <Button small look="quiet" onClick={() => void end()}>Remove access</Button>}
            </>
          ) : <Button small onClick={() => change({ active: true }, `${name} can sign in again.`)}>Allow again</Button>}
        </div>
      )}
    </li>
  );
}
