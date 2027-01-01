---
name: rag-evaluation
description: Evaluate a retrieval-augmented generation system with a fixed dataset, retrieval and answer metrics and a failure review. Use it before changing or shipping the pipeline.
---
# RAG evaluation

## When to use it

Use this to set a baseline, compare a change (chunking, embedding model, reranker, prompt or generator) or investigate poor answers.

## Steps

1. Build a fixed question set, starting with 50 to 200 items. Draw from real queries where allowed. Include multi-document questions, exact identifiers, vague wording and questions the corpus cannot answer.
2. For each item record the question, the passages that hold the answer and a reference answer. Have a person check them. Keep the set in Git and version it with the corpus snapshot.
3. Measure retrieval on its own: recall at k, precision at k and mean reciprocal rank. Use the k that actually reaches the model, after reranking and truncation.
4. Measure answers: correctness against the reference, faithfulness to the retrieved text, relevance, citation accuracy and correct refusal when there is no answer.
5. If a model does the grading, give it a written rubric. Hand-label a sample and check that the two agree before trusting it.
6. Record latency, tokens and cost per query.
7. Change one thing at a time. Run each configuration more than once if output varies.
8. Read the failures. Sort each into: missing from corpus, bad parsing or chunking, not retrieved, ranked too low, ignored by the model, or wrong ground truth.
9. Fix the largest group first and run again.

## Shape of the result

- **Setup**: corpus version, dataset size, configuration, grader
- **Retrieval metrics**: baseline against candidate
- **Answer metrics**: the same
- **Latency and cost**
- **Failure breakdown**: category, count, example
- **Recommendation**: adopt, reject or test further

## What makes it good

- Retrieval and generation are scored separately.
- Unanswerable questions are included.
- Results can be reproduced from a logged run.
- Small differences on small sets are not claimed as wins.
- Regressions on particular question types are shown, not averaged away.
