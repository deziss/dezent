/* Says on every other page that the browser is still in the person's hand, so that nothing waits for it unnoticed. */
import { Link } from '@tanstack/react-router';
import { HandIcon } from 'lucide-react';
import { useEffect } from 'react';
import { useComputer, useDo } from '@/lib/data';
import { giveBack, held, useHeld } from '@/lib/data/watch';
import { PATHS, usePlace } from '@/lib/nav';
import { Button } from '@/ui';

export function Held() {
  const is = useHeld(s => s.held);
  const page = usePlace(s => s.page);
  return is && page !== 'watch' ? <Bar /> : null;
}

function Bar() {
  const act = useDo();
  const { data } = useComputer(null);
  // given back somewhere else, such as beside a chat
  useEffect(() => {
    if (data?.hand === 'agent') held(false);
  }, [data]);
  return (
    <div role="status" className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-soft px-4 py-2 text-[13.5px]">
      <HandIcon className="size-4 text-warn" />
      <p className="mr-auto min-w-0 flex-1 basis-40">The browser is still in your hand.</p>
      <Link to={PATHS.watch} className="text-accent underline underline-offset-2">Show it</Link>
      <Button small look="solid" onClick={() => void act(() => giveBack())}>Done, give it back</Button>
    </div>
  );
}
