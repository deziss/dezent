/* How lists are read from the server, and kept fresh. */
import { QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { call, onSignedOut, why } from '../api';
import { onChange } from '../chat';

export const client = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 5_000, refetchOnWindowFocus: true } },
});
/** What each event of an answer changes: only those lists are read again while it is written. */
const CHANGES: [RegExp, string[]][] = [
  [/^RUN_STARTED$/, ['chats', 'waiting']],
  [/^chat\.titled$/, ['chats']],
  [/^thread\.opened$/, ['chats', 'opened']],
  [/^agent\.(made|changed|deleted)$/, ['own', 'agents']],
  [/^(folder\.saved|artifact\.made)$/, ['folder', 'files']],
  [/^standing\./, ['jobs', 'runs', 'unread']],
  [/^todo\./, ['todos']],
  [/^note\./, ['notes']],
  [/^memory\.saved$/, ['memory']],
  [/^draft\./, ['draft', 'waiting']],
  [/^connection\./, ['connections', 'waiting']],
  [/^computer\.used$/, ['computer']],
  [/^research\.(wants_person|person_over)$/, ['computer', 'waiting']],
];
/** An answer changes none of these. */
const FIXED = new Set(['can', 'speech', 'words', 'own-about', 'inside', 'page', 'came']);
const readAgain = () => client.invalidateQueries({ predicate: q => !FIXED.has(String(q.queryKey[0])) });
const waits = new Set<string>();
onChange(event => {
  if (!event) return void readAgain(); // the answer is there
  const keys = CHANGES.find(([names]) => names.test(event))?.[1] ?? [];
  if (keys.length && !waits.size)
    setTimeout(() => {
      waits.forEach(key => void client.invalidateQueries({ queryKey: [key] }));
      waits.clear();
    }, 400); // several at once are one change
  keys.forEach(key => waits.add(key));
});
export const list = <T,>(key: string, path: string, field: string, every?: number) =>
  function useList(on = true) {
    return useQuery({
      queryKey: [key],
      queryFn: async () => (await call<Record<string, T[]>>(path))[field],
      refetchInterval: every,
      enabled: on,
    });
  };
/** Does something at the server, has the lists read again, and says so when it did not work. */
export function useDo() {
  const lists = useQueryClient();
  return async <T,>(what: () => Promise<T>, done?: string): Promise<T | undefined> => {
    try {
      const found = await what();
      if (done) toast(done);
      return found;
    } catch (e) {
      toast.error(why(e));
    } finally {
      void lists.invalidateQueries();
    }
  };
}
// a cookie that has run out is seen at once, wherever it is noticed
onSignedOut(() => void client.invalidateQueries({ queryKey: ['me'] }));
