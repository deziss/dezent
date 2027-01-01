---
name: model-release
description: Ship or roll back a model version using an evaluation gate, shadow or canary traffic and a rollback plan. Use it for any model change that reaches production.
---
# Model release

## When to use it

Use this when new weights, a new fine-tune, a quantised build, a new prompt template or a new serving configuration will affect production output.

## Steps

1. Register the candidate: weights digest, training data version, code commit, serving image, parameters and tokeniser. Use a registry such as MLflow.
2. Write the gate before looking at results: minimum quality scores, maximum regression on any important slice, latency, memory, cost and safety checks.
3. Evaluate candidate and current model on the same frozen set, with the same settings. A failed gate stops the release.
4. Load test on production-like hardware with realistic input and output lengths.
5. Prepare rollback: the previous version stays deployable and warm if possible. Write the exact command and check that features and output formats are compatible both ways.
6. Shadow first when outputs can be compared without reaching users. Do not let shadow calls cause side effects.
7. Canary with a small share of traffic. Increase in stages, each with a minimum duration and sample size.
8. At each stage compare errors, latency, cost, output length, refusal rate and a business signal with the current model.
9. Roll back at once if a threshold is crossed. Investigate afterwards, not during.
10. After full rollout, update the registry, keep the old version for an agreed period and record what you learned.

## Shape of the result

- **Candidate and current versions**
- **Gate**: metric, threshold, current, candidate, pass or fail
- **Rollout stages**: traffic, duration, observations
- **Rollback**: triggers, command, owner, time to recover
- **Decision and date**

## What makes it good

- Thresholds were set before the numbers were seen.
- Slices are checked, not only the average.
- Rollback has been rehearsed.
- Any request can be traced to the model version that served it.
