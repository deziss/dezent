/* The skills routes the gallery needs: the starter skills that ship with Dezent, and the team's skills. The Skills page
   owns the rest. Nothing here is kept between visits. */
import { call, Refused } from '@/lib/api';

/** A starter skill. `template`: it has to be filled in first, so it is added switched off. */
export interface StarterSkill {
  name: string;
  when: string;
  text: string;
  template: boolean;
}
/** A team skill, as the list of the team gives it. */
export interface TeamSkill {
  name: string;
  when: string;
  text: string;
  on: boolean;
  source: string | null;
  revision: number;
}

export const fetchStarters = async () => (await call<{ skills: StarterSkill[] }>('/skills/starters')).skills;
export const fetchTeam = async () => (await call<{ skills: TeamSkill[] }>('/skills/shared')).skills;

/** Adds a starter to the team. A template is added switched off, as the contract says. */
export const addStarter = (s: StarterSkill) =>
  call<TeamSkill>('/skills/shared', { method: 'POST', json: { name: s.name, when: s.when, text: s.text, on: !s.template, source: null } });

/** The name is taken: the add came twice, or another person was first. The skill is there, so it counts as added. */
export const isTaken = (e: unknown) => e instanceof Refused && e.status === 409;
