import type { Config } from '@/lib/config';

/** What this frontend is: where the server stands, how it calls itself, and which parts it has. */
export default {
  /** The same address as the page: Dezent serves both, and a session cookie says who asks. */
  server: `${location.origin}/api`,

  /** The name over the menu. */
  name: 'Dezent',

  /** The parts to have. One that the server has switched off hides itself (`GET /capabilities`). */
  parts: ['assistant', 'bots', 'needs', 'away', 'jobs', 'projects', 'requests', 'skills', 'todos', 'folder', 'notes', 'memory', 'computer', 'helpers', 'activity', 'board', 'sources', 'voice', 'settings'],

  /** What an empty chat offers, divided by |. */
  starters: import.meta.env.VITE_DEZENT_STARTERS?.split('|') ?? [],

  /** How a tool reads in the list of what was done; without a word here its own name is used. */
  tools: {},
} satisfies Config;
