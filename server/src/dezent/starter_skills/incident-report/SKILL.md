---
name: incident-report
description: Write a blameless post-incident report from a timeline, impact, causes and actions. Use it after an outage, data problem, security event or near miss.
---
# Incident report

## When to use it

Use this after anything that hurt users, lost or exposed data, or came close. Write it within a few days, while logs still exist and memories are fresh.

## Steps

1. Gather the evidence: alerts, dashboards, logs, deploy history, Git commits and chat messages. Save graphs as images before retention removes them.
2. Build the timeline in one time zone, preferably UTC. Include the trigger, first symptom, detection, each action, mitigation and full recovery.
3. State the impact in numbers: duration, requests failed, users or tenants affected, data lost, money or error budget spent. Say what you do not know.
4. Find the causes. Ask why each step was possible, not who did it. Separate the trigger from the conditions that let it do damage.
5. Note what went well, what went badly and where you were lucky.
6. Write actions. Each has an owner, a due date, a priority and a way to prove it is done. Prefer changes to systems over reminders to be careful.
7. Read it once as the affected customer and once as the person who made the change. Remove blame and guesswork.

## Shape of the result

- **Title and summary**: three or four sentences a non-participant can follow.
- **Impact**: figures and who was affected.
- **Timeline**: time, event, source.
- **Causes**: trigger, contributing conditions, why detection or recovery took as long as it did.
- **What went well and badly**
- **Actions**: table of action, owner, date, priority, status.
- **Open questions**

## What makes it good

- No person is presented as the cause.
- Facts and hypotheses are clearly marked apart.
- Every major cause has at least one action.
- Time to detect and time to recover are stated.
- The action list is short enough to be done.
