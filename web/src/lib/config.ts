/** The settings of the frontend (`dezent.config.ts`). */
export const PARTS = [
  'assistant', 'bots', 'needs', 'away', 'jobs', 'projects', 'requests', 'skills', 'todos', 'folder', 'notes', 'memory', 'computer', 'helpers', 'activity', 'board', 'sources', 'voice', 'settings',
] as const;
export type PartId = (typeof PARTS)[number];

export interface Config {
  server: string;
  name: string;
  parts?: readonly PartId[];
  starters?: readonly string[];
  tools?: Record<string, string>;
}

let now: Config = { server: '', name: 'Dezent' };
export const configure = (config: Config) => {
  now = { ...config, server: config.server.replace(/\/+$/, '') };
};
export const config = () => now;
