/* Who is signed in, and who may sign in. */
import { useQuery } from '@tanstack/react-query';
import { call, Refused } from '../api';

export type Role = 'admin' | 'builder' | 'user';
export interface Me {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  login: 'oidc' | 'dev';
}
export interface Person {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  active: boolean;
  /** An admin by the settings of the server, whom nobody can change here. */
  fixed: boolean;
  created_at: string;
  signed_in_at: string | null;
}
export const useMe = () => useQuery({ queryKey: ['me'], queryFn: () => call<Me>('/me'), retry: false, staleTime: 60_000 });
export const isSignedOut = (e: unknown) => e instanceof Refused && e.status === 401;
export const usePeople = () => useQuery({ queryKey: ['people'], queryFn: async () => (await call<{ people: Person[] }>('/people')).people });

/** How people sign in here; the server tells it before they have. */
export const useLogin = () =>
  useQuery({
    queryKey: ['login'], retry: 1, staleTime: Infinity,
    queryFn: async () => {
      const answer = await fetch('/auth/about').catch(() => null);
      if (!answer?.ok) throw new Refused(answer?.status ?? 0, 'offline', 'The server can’t be reached right now.');
      return ((await answer.json()) as { login: Me['login'] }).login;
    },
  });
export async function signOut() {
  await fetch('/auth/logout', { method: 'POST' });
  location.assign('/login');
}
