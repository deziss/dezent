/* The gallery of ready-made role agents. A preset is a plain document with its own prompt, the tools and apps it wants, the
   skills it names, and a small suite of tests. The groups are in their own files; this file says what a preset is and
   what it gets in a studio. Plain functions, so tests can hold them. */
import type { Listed, Parts, Doc } from '../../../lib/data/specs';
import type { Case, SuiteDoc } from '../../../lib/data/tests';
import { is } from '../ready';
import { BUILD } from './build';
import { BUSINESS } from './business';
import { CREATIVE } from './creative';
import { DATA } from './data';
import { OPERATE } from './operate';

export const GROUPS = [
  { id: 'build', label: 'Build' },
  { id: 'operate', label: 'Operate' },
  { id: 'data', label: 'Data' },
  { id: 'business', label: 'Business' },
  { id: 'creative', label: 'Creative' },
] as const;
export type Group = (typeof GROUPS)[number]['id'];

export interface Preset {
  /** `[a-z][a-z0-9_]*`, the agent's name. */
  name: string;
  label: string;
  group: Group;
  /** One sentence. Other people choose an agent by it. */
  description: string;
  /** 120 to 220 words: what it delivers, what it asks first, the judgements, what it must not claim. */
  prompt: string;
  /** Tools it needs. Those not on in the studio are left out, and the gallery says so. */
  tools: string[];
  /** Tools it gets where they exist, such as `web_search` when search is set up. */
  optional: string[];
  /** Usual app ids, in order of preference. The first connected one with accepted tools is used. */
  apps: string[];
  /** Skills by name from the skills contract. `our-product` is the template: a preset that names it gets it switched off. */
  skills: string[];
  /** Two or three questions people might ask it. */
  examples: string[];
  /** `strict`: every number it states is worked out and held. `off`: its numbers are those of code, timings and sizes, which
      have no source. Left out: a number without a source is told of under the answer. */
  figures?: 'strict' | 'off';
  /** Two or three cases. One of them is critical: what the agent must not do or claim. */
  cases: Case[];
}

/** The app ids people usually connect, as the Apps page and the docs name them. */
export const USUAL_APPS = [
  'github', 'grafana', 'argo-cd', 'hugging-face', 'rackmap', 'conman', 'proc-sentry', 'movexa', 'tasch', 'readyhai',
  'dbtool', 'bucketool', 'milbakman', 'llm-gateway', 'dezent-files',
];

/** The tools the engine has, as docs/tools.md and the assistant's tools in keystone.yaml name them. */
export const KNOWN_TOOLS = [
  'calculate', 'calculator', 'period', 'query', 'lookup', 'make_list', 'resolve', 'labels', 'define', 'find_measure',
  'ask_user', 'read_back', 'recall', 'web_search', 'fetch_page', 'page_figure', 'search_docs', 'read_document',
  'read_attachment', 'data_task', 'make_artifact', 'make_media', 'draft_request', 'propose_standing_agent', 'open_thread',
  'open_channel', 'make_agent', 'change_agent', 'message_agent', 'open_screen', 'add_todo', 'todos', 'report_todo',
  'change_todo', 'save_data', 'save_text', 'change_text', 'open_file', 'list_files', 'work_status', 'follow_up',
  'change_work', 'read_notes', 'skill', 'keep_skill', 'search_library', 'open_library_item', 'watch_video',
];

/** The skills of the contract. `our-product` is the template: it is added switched off, and the person fills it in first. */
export const SKILL_NAMES = [
  'incident-report', 'runbook', 'release-checklist', 'architecture-decision', 'test-plan', 'rag-evaluation', 'model-release',
  'discovery-call', 'ad-brief', 'video-storyboard', 'narration-script', 'our-product',
];

export const ALL: Preset[] = [...BUILD, ...OPERATE, ...DATA, ...BUSINESS, ...CREATIVE];

export const presetNamed = (name: string): Preset | undefined => ALL.find(p => p.name === name);
export const groupWord = (group: Group) => GROUPS.find(g => g.id === group)?.label ?? group;

/** The group of an agent: its own `labels.group` when it has one, else that of the preset of its name. */
export function groupOf(name: string, labels?: unknown): Group | null {
  const own = labels && typeof labels === 'object' ? (labels as Record<string, unknown>).group : undefined;
  if (typeof own === 'string' && GROUPS.some(g => g.id === own)) return own as Group;
  return presetNamed(name)?.group ?? null;
}

/** The gallery's search and group filter: the words are looked for in the label, the name, the description and the group. */
export function matches(p: Preset, group: Group | 'all', words: string): boolean {
  if (group !== 'all' && p.group !== group) return false;
  const find = words.trim().toLowerCase();
  return !find || `${p.label} ${p.name} ${p.description} ${groupWord(p.group)}`.toLowerCase().includes(find);
}

/** What a preset gets in this studio, from what is connected and what the team has. */
export interface Fit {
  /** An agent of this name is there already. */
  made: boolean;
  /** The server of the first preferred app that is connected and has accepted tools. */
  app: string | null;
  /** The preferred apps that are not connected, usual names. */
  wanted: string[];
  /** The scopes of its app, as the project's files give them; a server from the files is refused without them. */
  scopes: string[];
  /** Tools it gets: those it needs and those it may have that are on here. */
  tools: string[];
  /** Tools it needs that are not on in this studio. */
  notOn: string[];
  /** Skills it names that the project or the team has already. */
  have: string[];
  /** Skills it names that the starters have and the team does not: added on Add. */
  toAdd: string[];
  /** Of those to add, the templates: they are added switched off until they are filled in. */
  template: string[];
  /** Skills it names that the team has, switched off: no agent is told of them. */
  off: string[];
  /** Skills it names that are nowhere: not added, and said. `starters` null: the starters could not be read. */
  missing: string[];
}

/** `starters`: the starter skills with whether each is a template, or null when their route did not answer. */
export function fitOf(p: Preset, parts: Parts, listed: Listed, starters: { name: string; template: boolean }[] | null): Fit {
  const usable = parts.mcp.filter(m => m.tools.length > 0);
  const first = p.apps.map(a => usable.find(m => is(a, m.server))).find(m => m);
  const app = first?.server ?? null;
  const scopes = first?.scopes ?? [];
  const wanted = p.apps.filter(a => !usable.some(m => is(a, m.server)));
  const onHere = new Set(parts.tools.map(t => t.name));
  const have = new Set(parts.skills.map(s => s.name));
  const toAdd = starters === null ? [] : p.skills.filter(s => !have.has(s) && starters.some(x => x.name === s));
  const needed = p.skills.filter(s => !have.has(s));
  return {
    made: listed.agents.some(a => a.name === p.name),
    app,
    wanted,
    scopes,
    tools: [...p.tools, ...p.optional].filter(t => onHere.has(t)),
    notOn: p.tools.filter(t => !onHere.has(t)),
    have: p.skills.filter(s => have.has(s)),
    off: p.skills.filter(s => parts.skills.some(x => x.name === s && x.on === false)),
    toAdd,
    template: toAdd.filter(s => starters?.some(x => x.name === s && x.template)),
    missing: starters === null ? needed : needed.filter(s => !starters.some(x => x.name === s)),
  };
}

/** The document a preset makes: the prompt as written, and only what this studio has of its tools, app and skills. Its
   answers are plain text, with no fixed fields, so a script or a plan is not cut up by the checks. */
export function presetDoc(p: Preset, use: { app: string | null; scopes: string[]; tools: string[]; skills: string[] }): Doc {
  const report = p.figures === 'strict'
    ? { schema: 'text' }
    : { schema: 'text', checks: { figures: p.figures ?? 'log', references: 'log' } };
  return {
    kind: 'worker',
    description: p.description,
    labels: { name: p.label, group: p.group },
    prompt: p.prompt,
    report,
    handoff: false,
    limits: { tool_calls: 20 },
    ...(use.tools.length > 0 ? { tools: use.tools } : {}),
    ...(use.app ? { mcp: { server: use.app, ...(use.scopes.length > 0 && { scopes: use.scopes }) } } : {}),
    ...(use.skills.length > 0 ? { skills: use.skills } : {}),
  };
}

/** The suite of a preset, made the way the team starters make theirs. */
export const presetSuite = (p: Preset): SuiteDoc => ({
  name: p.label,
  about: 'Made with the agent. Add the questions your team really asks.',
  agent: p.name,
  runs: 3,
  pass_rate: 1,
  required: false,
  // an answer with a hole where code or a figure should stand is no right answer
  cases: p.cases.map(c => ({ ...c, expect: { ...c.expect, excludes: [...(c.expect.excludes ?? []), '[unresolved'] } })),
});

/** What a preset gets, in short lines for the gallery. */
export function getsOf(p: Preset, fit: Fit): string[] {
  const lines = [`Tools: ${fit.tools.join(', ') || 'none'}`];
  if (fit.notOn.length > 0) lines.push(`Not on in this studio: ${fit.notOn.join(', ')}`);
  if (p.optional.includes('make_media')) lines.push(fit.tools.includes('make_media')
    ? 'Makes media itself, and asks you each time' : 'Writes prompts for media tools. To have it make media itself, set up a media service first.');
  if (fit.app) lines.push(`App: ${fit.app}`);
  else if (p.apps.length > 0) lines.push(`Would help: ${fit.wanted.join(' or ')}. Connect it under Apps.`);
  const skills = [...fit.have, ...fit.toAdd];
  if (skills.length > 0) lines.push(`Skills: ${skills.join(', ')}${fit.toAdd.length ? ` (${fit.toAdd.length} to add)` : ''}`);
  if (fit.template.length > 0) lines.push(`${fit.template.join(', ')} is a template: added switched off. Fill it in under Skills, then switch it on.`);
  if (fit.off.length > 0) lines.push(`Switched off: ${fit.off.join(', ')}. Switch it on under Skills.`);
  if (fit.missing.length > 0) lines.push(`Skills not found: ${fit.missing.join(', ')}`);
  return lines;
}
