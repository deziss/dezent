/* Signing in to a site by hand: the person takes the browser, types for themselves, and gives it back. */
import { useQueryClient } from '@tanstack/react-query';
import { HandIcon, MonitorIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { call, why } from '@/lib/api';
import { useComputer, useDo, type ComputerState } from '@/lib/data';
import { giveBack, held, signIn } from '@/lib/data/watch';
import { parseLinks } from '@/lib/watch';
import { Button, Field, Section } from '@/ui';
import { check, sure } from '@/ui/ask';
import { Screen } from './computer';

/** Takes away every sign-in of the person, after asking. */
export function Forget() {
  const act = useDo();
  const forget = async () => {
    if (!(await sure('Forget your sign-ins?', 'Every site you signed in to for videos asks you to sign in again.', 'Forget'))) return;
    await act(() => call('/watch/sign-ins', { method: 'DELETE' }), 'Your sign-ins are forgotten.');
  };
  return <Button small onClick={() => void forget()}>Forget my sign-ins</Button>;
}

export function SignIn({ sites }: { sites: string[] }) {
  const { data, error } = useComputer(null);
  const lists = useQueryClient();
  const act = useDo();
  const [text, setText] = useState('');
  const hand = data?.hand;
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (hand) held(hand === 'person');
    if (hand === 'person') panel.current?.scrollIntoView({ block: 'nearest' });
  }, [hand]);
  /** Shown at once, before the next look at the server. */
  const show = async (to: ComputerState['hand']) => {
    await lists.cancelQueries({ queryKey: ['computer', null] });
    lists.setQueryData<ComputerState>(['computer', null], was => ({ ...was, running: true, shows: true, hand: to }));
  };
  const take = async () => {
    const { urls, bad } = parseLinks(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(text.trim()) ? `https://${text.trim()}` : text);
    if (urls.length !== 1 || bad.length) return void toast.error('Write the address of one site, such as youtube.com.');
    if (await act(() => signIn(urls[0], sites, { call, check }))) {
      setText('');
      await show('person');
    }
  };
  const done = () => act(async () => {
    await giveBack();
    await show('agent');
  });

  return (
    <Section title="Sign in to a site">
      {hand === 'person' ? (
        <div ref={panel} className="grid gap-3">
          {/* over the screen: the keys go to the site while it has the focus, and this is reached first */}
          <div className="flex flex-wrap items-center gap-2">
            <p role="status" className="mr-auto min-w-0 flex-1 basis-52">
              <span className="flex items-center gap-2 font-medium"><i className="size-2 rounded-full bg-warn" />You have the browser</span>
              <span className="block text-[12.5px] text-pretty text-quiet">Sign in, then give it back. No video is played until you do, and no agent sees what you type.</span>
            </p>
            <Button look="solid" onClick={() => void done()}>Done, give it back</Button>
          </div>
          {data?.running && data.shows ? <Screen at="" mine label="The browser’s screen" /> : (
            <p className="grid aspect-[16/10] place-content-center justify-items-center gap-2 rounded-xl border border-dashed text-quiet"><MonitorIcon className="busy size-7" /> Opening the page</p>
          )}
        </div>
      ) : (
        <div className="grid gap-2">
          <p className="text-[12.5px] text-pretty text-quiet">Some videos play only when you are signed in. You type your password yourself, on the site; Dezent keeps the sign-in sealed on the server.</p>
          <form className="flex flex-wrap gap-2" onSubmit={e => (e.preventDefault(), void take())}>
            <Field aria-label="Address of the site to sign in to" placeholder="youtube.com" value={text} onChange={e => setText(e.target.value)} className="h-9 min-w-40 flex-1" />
            <Button type="submit" disabled={!text.trim()}><HandIcon /> Sign in</Button>
          </form>
          {error && <p className="text-[12.5px] text-bad">{why(error)}</p>}
        </div>
      )}
      <div className="pt-1"><Forget /></div>
    </Section>
  );
}
