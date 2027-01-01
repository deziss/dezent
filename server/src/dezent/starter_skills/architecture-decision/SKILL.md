---
name: architecture-decision
description: Write an architecture decision record covering context, options, decision and consequences. Use it for choices that are costly to reverse or likely to be questioned later.
---
# Architecture decision record

## When to use it

Use this when choosing a datastore, a boundary between services, a hosting model, an authentication approach or anything else that would take more than a few days to undo. Skip it for choices you can swap in an afternoon.

## Steps

1. State the question in one sentence, as a choice to be made.
2. Write the context: the forces at play. Load, team size, budget, deadlines, compliance, existing systems and what you already run. Use numbers where you have them.
3. List the decision drivers and rank them. This stops the favourite option choosing the criteria.
4. Describe two to four real options. Include doing nothing or keeping the current setup if it is possible.
5. For each option give benefits, costs, risks and operational load. Who patches it, backs it up and gets paged?
6. Test doubtful claims with a small spike and record the result.
7. State the decision plainly: "We will use X for Y."
8. Write the consequences, good and bad, and the follow-up work.
9. Say what would make you revisit it, such as a traffic level or monthly cost.
10. Number the record and commit it next to the code. Do not rewrite an accepted record; write a new one that supersedes it.

## Shape of the result

- **Title**: number and decision
- **Status**: proposed, accepted, rejected or superseded
- **Date**
- **Context**
- **Decision drivers**
- **Options considered**
- **Decision**
- **Consequences**
- **Revisit when**

## What makes it good

- A new joiner can see why, not only what.
- Rejected options are described fairly.
- At least one honest downside of the chosen option is listed.
- Assumptions are visible and can be checked.
- It is about one decision and takes a few minutes to read.
