# Jobs

An agent can work by itself: at set times, once, or when another system calls. **Jobs → New job** has ready-made ones and
an empty form. Each job works in a chat of its own, where you can ask about what it found.

| Setting | What it does |
|---|---|
| Who does it | Any agent you can talk to. A ready-made job picks its own, such as *DevOps engineer*, if you have added it under Agents, and else the assistant. It can't be changed later: make a new job instead |
| When | Every workday, every day, on days of the week, once a month, every so many minutes (15 or more), one time, or when another system calls |
| Tell me each time | Off: you are told only when a figure or a source is new, by comparison in code |
| It may ask me | Off: it only reads and reports. On: it may stop and ask, also for your yes before it changes something, and waits up to three days |

**Try it out** runs a job once and shows what it would have changed or sent, without doing it. Each run uses your model. A
server that was off does what it missed once, late.

Jobs that watch a figure or a list are set up in a chat: "tell me when more than 5 servers have an open alert".

## When another system calls

Choose **When another system calls** and save. Open the job for its address and its secret (`whsec_…`).

| From | Set it up |
|---|---|
| GitHub | Settings → Webhooks → Add: the address, content type `application/json`, the secret, and only the events you need, such as *Workflow runs* |
| GitLab | Settings → Webhooks: the address, and the secret as the *secret token* |
| Grafana | A contact point *Webhook* with the authorization scheme `Bearer` and the secret as its credentials |
| Alertmanager | `webhook_configs: [{url: …, http_config: {authorization: {credentials: whsec_…}}}]` |
| A script | `curl -H "Authorization: Bearer whsec_…" -d '{"what": "backup failed"}' ADDRESS` |
| A program | Signed as [Standard Webhooks](https://www.standardwebhooks.com) |

**Only some calls.** Put conditions after the address: `?if=workflow_run.conclusion=failure,timed_out` lets a call wake the
job only when that field has one of these values. Several `if` must all be met.

- The address has to be reachable from there. `localhost` is not, for GitHub.
- Calls within 15 minutes of its last run are read together in the next one, at most 20.
- What is sent counts as text from outside, never as an instruction. It starts the job you set up and nothing else.
- A call may have 64 KB, after Dezent has taken the API addresses out of what GitHub sends.
- Who has the secret can start the job. **New secret** makes the one before useless.

## The morning brief

Under **Settings → Notifications** you can switch on one short message a day: what waits for you, what is due, and what your
jobs found.
