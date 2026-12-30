/* The pages of the studio that are still to be built. Each says what will stand there, and what works until then. */
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { Page } from '@/ui';

const Soon = ({ title, will, now }: { title: string; will: string; now: ReactNode }) => (
  <Page title={title}>
    <div className="grid max-w-[60ch] gap-3 border-t pt-4 text-pretty">
      <p>{will}</p>
      <p className="text-quiet">{now}</p>
    </div>
  </Page>
);
const To = ({ to, children }: { to: string; children: ReactNode }) => <Link to={to} className="text-accent underline underline-offset-2">{children}</Link>;

export const Agents = () => (
  <Soon title="Agents" will="Here you will write an agent’s instructions, choose its model, tools and helpers, try it out, and publish it."
    now={<>This page is not built yet. The agents that are set up on the server can already be asked: choose one in <To to="/">a new chat</To>.</>} />
);
export const Apps = () => (
  <Soon title="Apps" will="Here you will connect your apps, over MCP or from an OpenAPI file, and decide which of their actions need a yes."
    now="This page is not built yet, and no app is connected from here." />
);
export const Runs = () => (
  <Soon title="Runs" will="Here every run will stand with its steps, how long it took, its tokens and what it cost."
    now={<>This page is not built yet. How one answer was made already stands beside its chat: open it from <To to="/chats">your chats</To>.</>} />
);
export const Tests = () => (
  <Soon title="Tests" will="Here you will keep questions with the answers you expect, and run them against a draft before you publish it."
    now="This page is not built yet, and nothing is tested by itself." />
);
