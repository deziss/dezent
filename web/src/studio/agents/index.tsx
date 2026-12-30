/* The Agents section: the list at `/agents`, and one agent's editor at `/agents/$name`. */
import { useParams } from '@tanstack/react-router';
import AgentEditor from './editor';
import { AgentList } from './list';

export default function Agents() {
  const { name } = useParams({ strict: false });
  return name ? <AgentEditor name={name} /> : <AgentList />;
}
