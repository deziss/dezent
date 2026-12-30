# Tests

A suite holds questions for one agent, and what a right answer must hold. Run it against the version in use, an earlier version or a draft that isn't saved yet, and against two of them side by side.

## What happens in a test

- The agent answers with the real model and the real apps, with the access of whoever started the test.
- Nothing it would change or send is done. It is noted, as in "Try it" on an agent's page.
- Each run of a case is a chat of its own that is deleted afterwards.
- A case can give a tool's result itself. The tool is then not called, so the answer doesn't depend on the day.
- People's own questions go first. Two suites can run at once.

Model calls in tests cost what others do. A limit on spending for each person doesn't count them, because each run asks as somebody who exists for that run only.

## Must pass before saving

With this switched on, a new version of the agent can be saved only once the suite has passed with exactly that version, and with the suite as it is written now. It holds for whoever saves, in the browser or over the API. Bringing an earlier version back from the history always works.

## Good cases

- Begin with questions that went wrong: a run's page has "Make a test of this".
- Run each case three times or more. An agent can answer the same question differently.
- Check with words, figures and tools where you can. A judged statement asks the model once more, and it can be wrong.
- With few cases, a difference between two versions may be chance. The page says so.

## Not possible here

Test cases that name code, files, regular expressions or people of the project. Keep those in a file and run them with `keystone eval`.
