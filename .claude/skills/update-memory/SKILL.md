---
name: update-memory
description: "Write a note to memory/ with what the current task learned. Use at the end of a task, or when asked to remember, note down or save what was learned."
user-invocable: true
---

# Update memory

Adds **one new note** to [memory/](../../../memory/) about the task that just finished.

`memory/` is write-only. Never open, read, list, summarise, edit or review the notes in it, whether
yours or anyone else's. Do not use them as context and do not compare the new note against them.
Each note is a new file, so no note ever needs to read another.

## 1. Decide what was learned

Look back over **this** task (the conversation, the commands you ran, what failed) and keep only
what the next person would not get from the code, [spec/](../../../spec/), `AGENTS.md` or
`git log`:

- surprises and gotchas: a command that fails in a non-obvious way, and its fix
- an approach that was tried and dropped, and why
- a decision the user made that isn't written down anywhere else
- environment facts: which tokens or env vars are needed (names only, never values), flaky steps,
  slow steps, ordering constraints

Leave out the diff, a list of changed files, anything already in the commit message, and secrets
(tokens, credentials, personal data). If the task taught nothing new, say so and write no note.

## 2. Write the note

The path is `memory/<YYYY-MM-DD>-<kebab-case-topic>.md`, using today's date. If that exact path
exists (`test -e`), add `-2`, `-3`, … Don't look at the file itself. Create `memory/` if it is
missing.

```markdown
# <What the task was, one line>

- Date: <YYYY-MM-DD>
- Branch: <git branch --show-current>

## Learned
- <one fact per bullet; say why it matters and what to do about it>
```

Keep it short: a few bullets, not a report.

## 3. Report

Give the path of the new note and its bullets. Commit it only if the user asks, or when the task's
change is committed: then as a separate commit after it, on the same branch. Never put the note in
the same commit as a functional change.
