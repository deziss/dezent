import { Soon, To } from '../soon';

export default function Agents() {
  return (
    <Soon title="Agents" will="Here you will write an agent’s instructions, choose its model, tools and helpers, try it out, and publish it."
      now={<>This page is not built yet. The agents that are set up on the server can already be asked: choose one in <To to="/">a new chat</To>.</>} />
  );
}
