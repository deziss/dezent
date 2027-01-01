---
name: test-plan
description: Plan the testing of a feature or change, covering scope, risks, cases, data and exit criteria. Use it before building or before merging anything non-trivial.
---
# Test plan

## When to use it

Use this for a feature, migration, integration or risky refactor. A one-line fix needs one regression test, not a plan.

## Steps

1. Describe the change and the behaviour users should see.
2. Set the scope. List what will be tested and what will not, with reasons.
3. List the risks. For each, rate likelihood and damage. Think about money, data loss, permissions, tenant isolation, concurrency, retries and partial failure.
4. Write cases from the risks, highest first. Cover the normal path, boundaries, bad input, denied access, timeouts, repeated requests and recovery after a crash.
5. Choose the lowest level that can catch each problem: unit, integration, end to end or manual. Say which need a real database, queue or third-party sandbox, because mocks can hide faults.
6. Plan the data: how it is created, reset and kept free of personal information.
7. Name the environment and how it differs from production.
8. Add non-functional checks where they matter: load, security, upgrade and rollback.
9. Set exit criteria that a person can check without judgement calls.
10. After running, record results, defects found and what remains untested.

## Shape of the result

- **Change under test**
- **In scope and out of scope**
- **Risks**: risk, likelihood, damage, how it is covered
- **Cases**: identifier, setup, action, expected result, level, priority
- **Data and environment**
- **Exit criteria**
- **Results and gaps**

## What makes it good

- Every high risk has at least one case.
- Expected results are specific enough to fail.
- New tests are seen to fail without the change.
- Skipped tests are reported, not counted as passes.
- Gaps are written down so someone can accept them.
