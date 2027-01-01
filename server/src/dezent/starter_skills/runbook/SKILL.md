---
name: runbook
description: Write or tidy an operational runbook for one recurring task or alert. Use it when a job is done from memory, or an alert fires without clear next steps.
---
# Runbook

## When to use it

Use this for a single task or a single alert. If you need two triggers, write two runbooks and link them. Assume the reader is tired, on call, and has not seen this system for months.

## Steps

1. Name the trigger: the exact alert name or the request that starts the task.
2. List what the reader needs before starting: access, tools, environment, and who to tell.
3. Write the first checks. These are read-only and show whether the problem is real and how bad it is. Give the command or dashboard panel, and what normal looks like.
4. Write the fix as numbered steps, one action each. Put the command in a code block, then the expected output. Mark anything destructive and say how to undo it.
5. Add branches as plain conditions: "If the queue is still growing after five minutes, go to step 8."
6. Say how to verify recovery, with a measurable signal.
7. Say when to stop and escalate, to whom, and what to send them.
8. Run it once, ideally by someone else. Fix every place they paused or guessed.

When tidying an old runbook, delete steps for things that no longer exist. Test commands before keeping them. Replace hard-coded hosts and secrets with variables and a pointer to the secret store.

## Shape of the result

- **Title**: the alert or task
- **Trigger and impact**
- **Before you start**
- **Check**
- **Fix**
- **Verify**
- **Escalate**
- **Rollback**
- **Last tested**: date and by whom

## What makes it good

- Commands can be copied and run, with placeholders in capitals.
- Each step has an expected result.
- Dangerous steps are impossible to miss.
- Background theory is linked, not inlined.
- It fits on a few screens and has a recent test date.
