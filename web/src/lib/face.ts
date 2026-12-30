import { useChat } from './chat';
import { useAgents } from './data';

/** Who answers in a chat: `of` gives the signature, `name` is for people. */
export interface Face {
  of: string;
  name: string;
}
/** Who answers in the open chat, or who would in a new one. */
export function useFace(): Face {
  const { data: agents } = useAgents();
  const own = useChat(s => s.own?.name);
  const agent = useChat(s => s.agent) ?? agents?.[0]?.name ?? '';
  return own ? { of: own, name: own } : { of: agent, name: agents?.find(a => a.name === agent)?.label ?? '' };
}
