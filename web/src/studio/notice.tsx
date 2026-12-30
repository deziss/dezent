/* What the studio pages share when a change is not saved yet: a short notice, and the question asked when somebody leaves
   with text that is not saved (from inside the app and from the browser's own buttons). */
import { useBlocker } from '@tanstack/react-router';
import { useEffect, useRef, type ReactNode } from 'react';
import { Button } from '@/ui';

/** Shown in place of the wide notes of a page: a short line with the tone of what it says. */
export function Notice({ tone, children }: { tone: 'warn' | 'bad'; children: ReactNode }) {
  return (
    <div role="status" className={tone === 'warn' ? 'rounded-lg border border-warn/30 bg-warn-soft px-3 py-2 text-[13px] text-pretty text-warn' : 'rounded-lg border border-bad/30 bg-bad/8 px-3 py-2 text-[13px] text-pretty text-bad'}>
      {children}
    </div>
  );
}

/** Blocks leaving while `dirty` is true. The page shows `LeaveNotice` with the blocker it returns. */
export function useLeaving(dirty: boolean) {
  const dirtyNow = useRef(dirty);
  useEffect(() => {
    dirtyNow.current = dirty;
  });
  return useBlocker({ shouldBlockFn: () => dirtyNow.current, enableBeforeUnload: () => dirtyNow.current, withResolver: true });
}

export function LeaveNotice({ leaving }: { leaving: ReturnType<typeof useLeaving> }) {
  if (leaving.status !== 'blocked') return null;
  return (
    <Notice tone="warn">
      <span className="flex flex-wrap items-center gap-2">You have changes that are not saved.
        <Button small look="line" onClick={() => leaving.reset?.()}>Stay here</Button>
        <Button small look="bad" onClick={() => leaving.proceed?.()}>Leave without saving</Button>
      </span>
    </Notice>
  );
}
