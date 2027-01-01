/* Skills of the team, the ready-made ones, and reading skills from text or a GitHub folder. The person's own skills are
   in parts/skills.tsx; these are the routes the server keeps for the team and reads with. */
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { call, Refused } from '../api';

/** A team skill: an agent is told of it only while it is on. Its name never changes. */
export interface TeamSkill {
  name: string;
  when: string;
  text: string;
  on: boolean;
  source: string | null;
  revision: number;
  created_at: string;
  changed_at: string;
  changed_by: string | null;
}
export interface Starter {
  name: string;
  when: string;
  text: string;
  /** Has blanks to fill in first, so it is added switched off. */
  template: boolean;
}
/** One skill as read: what it says, where it came from, the files that were left out, and why it can't be added. */
export interface Reading {
  name: string;
  when: string;
  text: string;
  source: string | null;
  left_out: string[];
  problem: string | null;
  renamed_from: string | null;
}

export const TEAM_KEY = ['team-skills'] as const;
export const useTeam = (on: boolean) =>
  useQuery({ queryKey: TEAM_KEY, queryFn: async () => (await call<{ skills: TeamSkill[] }>('/skills/shared')).skills, enabled: on });
export const useStarters = (on: boolean) =>
  useQuery({
    queryKey: ['skill-starters'],
    queryFn: async () => (await call<{ skills: Starter[] }>('/skills/starters')).skills,
    enabled: on,
    staleTime: Infinity,
  });
export const readSkills = async (body: { texts: string[] } | { address: string }) =>
  (await call<{ skills: Reading[] }>('/skills/read', { json: body })).skills;

/** The newest version of one team skill, for when somebody else changed it first. */
export async function newestTeam(name: string): Promise<TeamSkill | undefined> {
  return (await call<{ skills: TeamSkill[] }>('/skills/shared')).skills.find(s => s.name === name);
}
/** Adds a ready-made skill to the team. One with blanks is added switched off. */
export const addStarter = (s: Starter) =>
  call<TeamSkill>('/skills/shared', { json: { name: s.name, when: s.when, text: s.text, on: !s.template, source: null } });
/** A refusal with 409: the name is taken, or a change was made on a newer revision. */
export const conflicted = (e: unknown) => e instanceof Refused && e.status === 409;
/** After a change: the list, and what the agent form offers. */
export const teamKeyOf = (queries: QueryClient) => {
  void queries.invalidateQueries({ queryKey: TEAM_KEY });
  void queries.invalidateQueries({ queryKey: ['agent-parts'] });
};

/** The limits of a person's own skills. Team skills have the larger limits the server gives. */
export const OWN = { name: 80, when: 300, text: 6000 } as const;

/** The files a skill's text points at, when they were left out. Plain words, so the person can see it. */
export function mentioned(text: string, left: string[]): string[] {
  const folders = ['scripts/', 'references/', 'assets/'];
  const named = left.filter(p => text.includes(p));
  const folder = folders.filter(f => text.includes(f) && left.some(p => p.startsWith(f)));
  return [...named, ...folder.filter(f => !named.some(p => p.startsWith(f)))];
}

/** Text of an uploaded file, or nothing when it is not UTF-8: such a file is said so, not read. */
export async function textOf(file: File): Promise<{ text?: string; problem?: string }> {
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()) };
  } catch {
    return { problem: `${file.name} is not UTF-8 text` };
  }
}

