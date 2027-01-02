/* Ready-made jobs. Each opens the form filled in, and nothing runs before it is saved. */
import type { Agent } from '../../lib/data/agents';
import { EMPTY, type JobForm } from './logic';

export interface ReadyJob {
  label: string;
  /** One line: what comes of it. */
  about: string;
  /** The agent it is for, by name. Where it isn't there, the assistant does it. */
  agent: string;
  /** What has to be connected or set up for it. */
  needs: string;
  form: Partial<JobForm>;
}

export const READY: ReadyJob[] = [
  {
    label: 'Morning check of servers', about: 'What is down, full or alerting, before you start.', agent: 'devops_engineer', needs: 'rackmap, conman or Grafana',
    form: {
      when: 'workday', at: ['08:30'], tell: 'changes',
      goal: 'Look at all servers and containers with the connected apps. List what is down, restarting, nearly out of disk or memory, or has an open alert, the worst first, each with its name and since when. For each, say the one thing to look at first. If all is well, say so in one sentence. Name any app that could not be read.',
    },
  },
  {
    label: 'Explain a failed build', about: 'GitHub calls when a workflow ends; you read what broke.', agent: 'devops_engineer', needs: 'a webhook in GitHub',
    form: {
      when: 'webhook', tell: 'always',
      goal: 'A GitHub workflow has ended. From what was sent, say which repository, branch, workflow and commit it was, who started it, and its link. If it failed and the GitHub app is connected, read the failed job and quote the line that says why. Then give the most likely cause, marked as a guess, and the next step. If it did not fail, say so in one sentence.',
    },
  },
  {
    label: 'First look at an alert', about: 'Grafana or Alertmanager calls; you get the facts and where to start.', agent: 'incident_responder', needs: 'a webhook in Grafana or Alertmanager',
    form: {
      when: 'webhook', tell: 'always',
      goal: 'An alert has come in. From what was sent, say what fires, where, since when and how severe it is. Read the connected apps for what changed shortly before and what else is affected. Keep apart what you read and what you suppose. End with the first three things to check. Change nothing.',
    },
  },
  {
    label: 'Drift in Argo CD', about: 'Apps that are out of sync or unhealthy.', agent: 'kubernetes_gitops_engineer', needs: 'Argo CD',
    form: {
      when: 'workday', at: ['09:00'], tell: 'changes',
      goal: 'List every Argo CD application that is out of sync or not healthy, with its cluster, namespace, state and since when. For each, say what differs. If there is none, say so in one sentence. Sync nothing.',
    },
  },
  {
    label: 'Model gateway check', about: 'Errors, slow models and use, every morning.', agent: 'llm_serving_engineer', needs: 'llm-gateway or Grafana',
    form: {
      when: 'day', at: ['09:00'], tell: 'changes',
      goal: 'Read the model gateway of the last 24 hours: requests, failed requests and response time for each model, and how near each is to its limits. Point out what is clearly worse than usual, with both figures. If nothing stands out, say so in one sentence.',
    },
  },
  {
    label: 'New models this week', about: 'Open models that could replace one you serve.', agent: 'mlops_engineer', needs: 'web search or Hugging Face',
    form: {
      when: 'week', on: ['monday'], at: ['10:00'], tell: 'always',
      goal: 'Find open-weight language, speech, vision and embedding models released in the last seven days. Give at most five that could matter for serving our own models, each with its size, licence, what it is good at by its own model card, and a link. Say which claims are only those of its makers. Leave out what you can’t find a source for.',
    },
  },
  {
    label: 'Capacity of the week', about: 'What fills up, and when it is full.', agent: 'devops_engineer', needs: 'rackmap or Grafana',
    form: {
      when: 'week', on: ['friday'], at: ['15:00'], tell: 'always',
      goal: 'For each server, give disk, memory and CPU use now and, where the apps have it, a week ago. Work out which will be full within 30 days if it goes on like this, and say that this is an estimate. List only what needs attention, the soonest first.',
    },
  },
  {
    label: 'Watch a web page', about: 'Tells you when prices or terms of a page change.', agent: 'business_analyst', needs: 'the address of a page',
    form: {
      when: 'day', at: ['08:00'], tell: 'changes',
      goal: 'Open https://example.com/pricing and list each plan with its price and what it includes, exactly as the page says it. If the page can’t be read, say so and give no prices.',
    },
  },
  {
    label: 'Plan of the week', about: 'Your open to-dos in an order you can work through.', agent: 'assistant', needs: 'your to-dos',
    form: {
      when: 'week', on: ['monday'], at: ['08:30'], tell: 'always',
      goal: 'Read my open to-dos. Put them in the order I should do them this week: first what is late, then what is due, then the rest. Say in a few words why the first three come first, and name what has no date. Change nothing.',
    },
  },
];

/** The form of a ready-made job, for the agents that are here. */
export function filled(r: ReadyJob, agents: Agent[]): JobForm {
  const entry = agents.some(a => a.name === r.agent) ? r.agent : (agents[0]?.name ?? '');
  return { ...EMPTY, name: r.label, entry, ...r.form };
}
