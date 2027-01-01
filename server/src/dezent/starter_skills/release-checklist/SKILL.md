---
name: release-checklist
description: Run the checks before and after shipping a new version of a service or model. Use it to prepare a release or to decide whether one is safe to ship.
---
# Release checklist

## When to use it

Use this for any version that real users will meet, including small fixes. Cut the list down for low-risk changes, but say which checks you skipped and why.

## Steps before shipping

1. Write what is changing in a few lines, from the diff since the last release tag, not from memory.
2. Confirm CI is green on the exact commit, and that the tests actually ran rather than being skipped.
3. Check schema and data migrations. Can the old code run against the new schema? Is there a backup that you have restored at least once?
4. Check configuration: new variables, secrets, flags and permissions exist in each environment.
5. Check compatibility of APIs, message formats and stored data.
6. Build once and promote the same artefact. Record its version and digest.
7. Write the rollback: command, time it takes, and what cannot be undone.
8. Choose a time when you can watch it. Tell anyone affected.

## Steps after shipping

9. Confirm the running version matches the artefact.
10. Smoke test the main user journeys, including sign-in and payment where they exist.
11. Watch error rate, latency, saturation and logs for an agreed window.
12. Compare with the previous version's baseline. Roll back if a stated threshold is crossed.
13. Tag, update the changelog and close the linked issues.

## Shape of the result

A checklist with these parts:

- **Release**: version, commit, date, owner
- **Changes**
- **Before**: each check marked pass, fail or skipped with a reason
- **Rollback plan and thresholds**
- **After**: checks and observed numbers
- **Decision**: ship, hold or rolled back

## What makes it good

- Every tick is backed by something you looked at.
- Rollback is written before deployment, not during it.
- Thresholds are numbers.
- Surprises become new checklist items.
