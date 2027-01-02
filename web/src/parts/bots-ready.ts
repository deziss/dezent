/* Bots that are filled in already. They stand here and not in keystone.yaml, whose check at the start doesn't know the tools
   for notes and to-dos yet. */
import type { ReadyBot } from '@/lib/data/agents';

export const READY: ReadyBot[] = [
  {
    name: 'Page watcher', label: 'Watching', does: 'Looks at a web page each morning and tells you when something on it changed.',
    instructions: 'If you were not told the address and what matters on that page, ask for it. Compare with what you noted last time, and say what is new in two sentences.',
    tools: ['fetch_page', 'page_figure', 'read_notes', 'save_text', 'open_file', 'list_files'],
    when: { every: 'workday', at: ['08:30'] }, goal: 'Open each page you were given and say what changed since last time. If you were given none, say so once.',
  },
  {
    name: 'Researcher', label: 'Research', does: 'Finds out what you want to know on the web, compares, and names its sources.',
    instructions: 'Read more than one source and link them. Begin with the answer, then say what speaks for and against it, and what you could not find.',
    tools: ['web_search', 'fetch_page', 'research', 'query', 'make_artifact'],
  },
  {
    name: 'Weekly review', label: 'Planning', does: 'Says each Friday what is done, what is open and what should come first next week.',
    tools: ['todos', 'add_todo', 'change_todo', 'read_notes', 'work_status', 'read_chats'],
    when: { every: 'week', on: ['friday'], at: ['16:00'] }, tell: 'always',
    goal: 'From the to-dos, notes and work of this week, say what was finished, what is still open, and the three things to do first next week.',
  },
  {
    name: 'Library finder', label: 'Library', does: 'Finds things in your screenshots and saved videos, and says where they stand.',
    instructions: 'Search the library before you answer. Name the item, and for a video the second. Say so when nothing fits.',
    tools: ['search_library', 'open_library_item', 'make_artifact'],
  },
  {
    name: 'Letter writer', label: 'Writing', does: 'Writes emails and letters for you, warm and short.',
    instructions: 'Ask who it is for and what it has to say. Keep it under 150 words, and never say that it was sent.',
    tools: ['read_notes', 'make_artifact', 'search_mail', 'read_mail', 'draft_mail'],
  },
  {
    name: 'Second opinion', label: 'Thinking', does: 'Looks for what speaks against a plan, before you spend money or time on it.',
    instructions: 'Name the three strongest objections, what would have to be true for the plan to work, and one cheap way to find out.',
    tools: ['web_search', 'fetch_page', 'query'], depth: 'deep',
  },
];
