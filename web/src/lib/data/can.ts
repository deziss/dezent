/* What the server and this frontend can do. */
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { call } from '../api';
import { config, PARTS, type PartId } from '../config';
import { HERE, words } from '../format';

interface Feature {
  id: string;
  on: boolean;
  /** The optional parts of it that are on, such as `try` of `standing`. */
  parts: string[] | null;
  steps: string[] | null;
}
function useFeatures() {
  return useQuery({
    queryKey: ['can'],
    queryFn: async () => new Map((await call<Feature[]>('/capabilities')).filter(f => f.on).map(f => [f.id, f])),
    staleTime: 60_000,
  }).data;
}
/** Whether the server has a feature on for this person, and with a second word whether that part of it is. */
export function useCan() {
  const features = useFeatures();
  return (feature: string, part?: string) =>
    !!features?.has(feature) && (!part || !!features.get(feature)!.parts?.includes(part));
}
/** How deep a question can be looked into: the steps of the project. */
export const RESEARCH = 'research';
export const useDepths = () => (useFeatures()?.get('depth')?.steps ?? []).filter(s => s !== RESEARCH);
/** The same as choices, the lightest first. No step is how the bot works anyway. */
export const depthChoices = (steps: string[]) => {
  const at = steps.indexOf('quick') + 1;
  return [...steps.slice(0, at), undefined, ...steps.slice(at)].map(step => ({ step, say: step ? words(step) : 'Normal' }));
};
/** Whether a question can be looked into in many sources, over several rounds. */
export const useResearch = () => !!useFeatures()?.get('depth')?.steps?.includes(RESEARCH);
/** What each part needs of the server. */
const NEEDS: Partial<Record<PartId, string>> = {
  bots: 'own_agents', jobs: 'standing', projects: 'binders', requests: 'requests', skills: 'skills', folder: 'folder', todos: 'todos', notes: 'notes', memory: 'memory', computer: 'computer', board: 'artifacts', voice: 'voice',
};
/** Whether a part is chosen and the server has it. */
export function useParts() {
  const can = useCan();
  const chosen = config().parts ?? PARTS;
  return (part: PartId) =>
    chosen.includes(part) && (!NEEDS[part] || can(NEEDS[part]));
}
/** Whether answers can be read aloud here, and by whom. */
export const useSpeech = (on: boolean) =>
  useQuery({ queryKey: ['speech'], queryFn: () => call<{ speaks: boolean; voices: { name: string; from: string }[] }>('/speech'), enabled: on, staleTime: Infinity }).data;
/** Tells the server once where the person is, so that "every morning at 8" is their morning. What they set stays. */
export function useHere() {
  const on = useCan()('preferences');
  useEffect(() => {
    if (!on) return;
    void call<{ settings: { name: string; set: boolean }[] }>('/preferences')
      .then(({ settings }) => {
        if (!settings.some(s => s.name === 'timezone' && !s.set)) return;
        return call('/preferences', { method: 'PATCH', json: { values: { timezone: HERE } } });
      })
      .catch(() => undefined); // times are then the project's own
  }, [on]);
}
