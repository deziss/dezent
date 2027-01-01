/* A document handed to the editor of an agent that is not saved yet: "Change first" in the gallery and "Make a copy" on an
   agent's page. Handing it over saves nothing; the editor keeps it until its first save. Kept in memory only, so a reload
   starts again from the gallery. */
import type { Doc } from '@/lib/data/specs';

const seeds = new Map<string, Doc>();

export const offerSeed = (name: string, doc: Doc) => void seeds.set(name, doc);
export const seedOf = (name: string): Doc | undefined => seeds.get(name);
export const clearSeed = (name: string) => void seeds.delete(name);
