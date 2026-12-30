/* Who a version was saved by, in words: the person themselves, or a name from the people list when this person may read it. */
import { useQuery } from '@tanstack/react-query';
import { call } from '@/lib/api';
import { useMe, type Person } from '@/lib/data';

export function useWho() {
  const { data: me } = useMe();
  const { data: people } = useQuery({
    queryKey: ['people'], enabled: me?.role === 'admin', // the list is for admins only; others see no names of others
    queryFn: async () => (await call<{ people: Person[] }>('/people')).people,
  });
  return (id: string | null | undefined) => {
    if (!id) return 'someone';
    if (id === me?.id) return 'You';
    const found = people?.find(p => p.id === id);
    return found ? found.name || found.email : 'another person';
  };
}
