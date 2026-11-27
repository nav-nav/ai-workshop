---
name: review
description: "Review a change in Skill Atlas: the diff against main, a branch or a pull request. Checks correctness, tests, spec and stored results, and the commits."
user-invocable: true
---

# Review

Review as **the primary reviewer**: you judge the change as a whole, not only the lines touched. Ask
whether it is reasonable, future-proof, and something the next person can maintain. That means
documented, tested and easy to follow. It does not mean "written the way I would have written it".

Do not edit files during the review. Report the findings; fix them only if the user asks.

## 1. Collect the change

The user's argument gives the target. Without one, review the current branch against `main`,
including uncommitted changes.

```bash
git fetch -q origin main
git diff origin/main...HEAD --stat -- ':/' ':(top,exclude,glob)memory/*.md' && git diff origin/main...HEAD -- ':/' ':(top,exclude,glob)memory/*.md'  # committed
git diff HEAD -- ':/' ':(top,exclude,glob)memory/*.md'                # uncommitted
git diff origin/main...HEAD --name-status -- ':(top)memory/'          # the notes
git log --format='%h %s%n%b' origin/main..HEAD                      # the commits
gh pr diff <number> && gh pr view <number> --json title,body,commits  # a pull request
gh api --paginate 'repos/{owner}/{repo}/pulls/<number>/files' --jq '.[] | select((.filename | startswith("memory/")) or ((.previous_filename // "") | startswith("memory/"))) | "\(.status) \(.previous_filename // "-") \(.filename)"'  # a pull request's notes
```

The pathspecs start at the repository root (`:/`, `top`), so the diff is the whole change from
any directory.

The notes in `memory/` (written by `/update-memory`) are out of the behaviour review: do not judge
their wording or content, and do not use them as context. They are still checked, because nothing
else guards what gets committed there:

- The change only **adds** files, and only `memory/<name>.md` directly under `memory/`. A note that
  is modified, deleted or renamed, any other file type, or a subdirectory is a **blocker**. For a
  branch, the `--name-status` line above lists them. For a pull request, that line compares the
  local `HEAD`, not the PR, so use the `gh api .../pulls/<number>/files` line instead: each
  `memory/` path must have the status `added` and be a top-level `memory/*.md`. Anything else is a
  blocker.
- Scan the added lines of each note (`git diff origin/main...HEAD -- ':(top)memory/'`, or its
  hunks in `gh pr diff`) for secrets and personal data only: token or key values, passwords,
  credentials, e-mail addresses, private hostnames. Any hit is a **blocker**: once merged it is in
  git history. Report only the path and line and what kind of secret it is; never repeat the
  value.

Read [spec/](../../../spec/) and [AGENTS.md](../../../AGENTS.md) before you judge behaviour.
Read each changed file in full, not just its hunks.

## 2. Apply the review rules

Each file in [review-rules/](review-rules/) pairs `watch` paths with `requires` paths. If the change
touches a `watch` path but no `requires` path, report it. It may be fine (a pure refactoring
changes no spec), but the author should say so.

| Rule                                                      | When the change touches            | It usually also needs                                        |
|-----------------------------------------------------------|------------------------------------|--------------------------------------------------------------|
| [spec-update](review-rules/spec-update.toml)             | `src/`                             | `spec/`                                                      |
| [spec-tests](review-rules/spec-tests.toml)               | `spec/`                            | an integration test in `tests/` for each new case            |
| [cli-results](review-rules/cli-results.toml)             | the CLI or `src/core/`             | `tests/results/` (`npm run results`)                         |
| [github-recordings](review-rules/github-recordings.toml) | the GitHub requests                | `tests/recordings/` (`npm run record`, needs `GITHUB_TOKEN`) |
| [web-view](review-rules/web-view.toml)                   | `src/web.ts`, `src/browser.ts`, `web/` | `spec/web.md`, `tests/web.test.ts`                       |

## 3. Verify

Do what CI does ([.github/workflows/ci.yml](../../../.github/workflows/ci.yml)):

```bash
npm ci && npm run typecheck && npm test
npm run results && git status --short tests/results   # any change here fails CI
./skill-atlas scan ./fixture                           # must exit 0
```

Restore `tests/results/` afterwards with `git checkout -- tests/results`.
Report every failure with its output.

## 4. Checklist

**Correctness**
- Does the code do what the spec says, including its edge cases: malformed front matter (warn, go on),
  an unreachable repository (clear message, exit 1), a truncated tree, copies, the name fallback?
- Do links pin the scanned commit? Are errors reported, not swallowed?
- Does `src/serve.ts` still serve only `web/` and listen on `127.0.0.1`?
- Does the CLI stay a thin client, with the logic in `src/core/`?

**Tests**
- A test covers X if reverting X makes it fail. Revert the change mentally, but keep the tests:
  does something fail?
- Any problem that changed the approach, or added a special case, needs a test that would fail
  without it.
- A fixed regression needs a test for that regression.

**Shape of the change**
- Refactorings, reformats and moves belong in their own commits, separate from functional
  changes.
- One problem per change. A second bug found along the way gets its own issue and its own change.
- No leftover `fixup!` commits.
- A new `TODO` must name an issue (`TODO #12 …`) that has enough context to fix it later.

**Commit messages**
- Imperative subject, 72 columns at most, in this repository's style:
  `Add web view for repository skills`.
- The body says what changed, why, and why this way. If the change is hundreds of lines but the
  message reads "use X instead of Y", the message is wrong.
- Tests are committed together with the code they cover.
- Trailers (`Co-Authored-By:`) go in the last paragraph.

## 5. Report

Report findings most severe first. Each finding has:

- `path:line` and a severity: **blocker** (wrong behaviour, failing CI, missing test for a spec
  case), **should fix**, or **nit**
- what is wrong, and a concrete scenario where it breaks
- the fix, briefly

Then list the review rules that fired but were not satisfied, and the result of each verify step.
End with a verdict: **ready**, **ready after nits**, or **changes needed**. Do not report a problem
you could not ground in the code. If something looks wrong but you are unsure, say so.

*Adapted from JetBrains/kotlin: the `review-rules/*.toml` format,
[`docs/code_authoring_and_core_review.md`](https://github.com/JetBrains/kotlin/blob/65d8fb56e213c177d9425830465612a50104646d/docs/code_authoring_and_core_review.md)
and [`.ai/commit-guidelines.md`](https://github.com/JetBrains/kotlin/blob/65d8fb56e213c177d9425830465612a50104646d/.ai/commit-guidelines.md).*
