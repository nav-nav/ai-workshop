---
name: issue-triage
description: "Triage a GitHub issue in Skill Atlas: read it, find the code, calibrate priority against other open issues, record the behaviour and label it \"Can reproduce\", ask in Slack whether to fix it, and label it \"Ready to fix\". Use when asked to triage an issue."
user-invocable: true
---

# Issue triage

The user's argument is the issue: a number or a URL. Triage it; do not fix it. Never add the
**Ready to fix** label without an approving reply in Slack (step 6).

## 1. Read the issue

```bash
gh issue view <number> --comments
```

Note the expected and the actual behaviour, the steps, the version or commit, and any repository
or organization the reporter scanned. If the description is too vague to act on, comment on the
issue with the questions you need answered, and stop.

## 2. Find the context in the code

Read [spec/](../../../spec/) first: it tells you whether the reported behaviour is a bug, a missing
feature, or what the spec intends. Then find the code involved (`jbcontext search "<what the issue
describes>"`, then direct reads) and the tests that cover it in [tests/](../../../tests/). Note the
files and functions involved, and whether the spec, the code or the tests are wrong.

## 3. Calibrate the priority

```bash
gh issue list --state open --limit 100 --json number,title,labels,createdAt
```

Look for duplicates (if one exists, comment with a link, label `duplicate`, and stop) and related
issues. Rank this issue against the others by impact (crash or wrong result > cosmetic), by how
many users it reaches (CLI and web view, every scan vs. a corner case), and by whether a workaround
exists. Choose **high**, **medium** or **low**.

## 4. Reproduce and record

- **Web view**: write a QA script that follows the issue's steps, in a directory outside the
  repository (for example `$TMPDIR/triage-<number>/`), using the `QAScript` format of
  [manual-qa](../manual-qa/SKILL.md), and assert the *expected* behaviour so the script fails
  while the issue is there:

  ```bash
  npm ci && npx playwright install chromium && npm run build:web
  node .claude/skills/manual-qa/run.ts --scripts $TMPDIR/triage-<number> [--live]
  ```

  The video is `demo/qa/<script-name>.webm`; name the script `issue-<number>`.
- **CLI**: run the command from the issue (`node src/cli.ts …`) and keep the command and its output.

Offline, only the repositories in [tests/recordings/](../../../tests/recordings/) can be scanned;
anything else needs `--live` and `GITHUB_TOKEN`.

If the issue **does not reproduce**, comment on the issue with what you ran and saw (and the video),
ask the reporter for more detail, and stop: no `Can reproduce` label, no Slack question, no
`Ready to fix` label.

## 5. Attach the recording to the issue

GitHub's API cannot upload attachments, so push the recording to a branch and link it:

```bash
git switch -c triage/issue-<number>
git add -f demo/qa/issue-<number>.webm          # demo/ is in .gitignore
git commit -m "Recording for issue #<number>"
git push -u origin triage/issue-<number>
git switch -
```

Then comment on the issue with the triage: a summary of the behaviour, the steps you used, the link
`https://github.com/<owner>/<repo>/blob/triage/issue-<number>/demo/qa/issue-<number>.webm` (or the
CLI command and output in a code block), the code involved (file and function), the related issues,
and the priority with its reason.

```bash
gh issue comment <number> --body-file <file>
```

Once the comment with the recording of the reproduced behaviour is on the issue, label it:

```bash
gh issue edit <number> --add-label "Can reproduce"
```

Only a reproduced issue gets this label, and only after the recording is attached.

## 6. Ask in Slack whether to fix it

Only for a reproduced issue. Post to channel `C0CMJCT120L` with `SLACK_BOT_TOKEN`, as a command
of its own:

```bash
node .claude/skills/issue-triage/slack.ts ask <<'EOF'
Issue #<number> reproduces: <title>
<issue URL>
Priority: <high|medium|low>. <one-line summary of the behaviour and the code involved>
Recording: <link>
Should it be fixed? Reply in this thread.
EOF
```

Pass the message on stdin through a quoted heredoc (`<<'EOF'`, quotes included), never in a
double-quoted `--text "…"`: the title and the replies are written by other people, and inside
double quotes bash still runs `` `…` `` and `$(…)` and expands `$VAR`. If the message has a line
that is exactly `EOF`, pick another delimiter.

It prints the thread timestamp `<ts>`. Write it down (it is in the output; keep it in your notes
and in the report): every later command needs it. Run `ask` only once per issue; if you already
have a `<ts>` for this issue, wait on that thread instead of asking again.

Then wait for a reply. The wait lasts up to 60 minutes in all, longer than a foreground command
may run, so either run it in the background (for example with `run_in_background`):

```bash
node .claude/skills/issue-triage/slack.ts wait --ts <ts> --timeout 60
```

or, in the foreground, in rounds shorter than the command time limit (here 9 minutes, with a
10-minute command timeout), repeating while it exits 2 until 60 minutes have passed in all:

```bash
node .claude/skills/issue-triage/slack.ts wait --ts <ts> --timeout 9
```

`wait` prints the human replies newer than the question, one per line as `<reply ts> <user>: <text>`
(replies from bots are ignored). Read them:

- **Approved** ("yes", "fix it", …): go to step 7.
- **Declined** ("no", "won't fix", …): comment on the issue with the decision, label `wontfix` if
  the reply says so, and stop.
- **Anything else** (a question, "later"): answer in the thread if you can, then wait again, as
  above (in the background or in rounds), for a reply newer than the latest one you have read, so
  it is not returned again (commands below).
- **No reply** (exit 2 once 60 minutes have passed): do not label the issue. Tell the user the
  question is still open, with the thread timestamp `<ts>` and the latest reply ts you read, so the
  wait can be resumed later with `wait --ts <ts> [--after <latest reply ts>]`.

To answer and wait again (the answer goes through a quoted heredoc, like the question; the closing
`EOF` must start its line):

```bash
node .claude/skills/issue-triage/slack.ts reply --ts <ts> <<'EOF'
<answer>
EOF
node .claude/skills/issue-triage/slack.ts wait --ts <ts> --after <latest reply ts> --timeout <minutes>
```

If `SLACK_BOT_TOKEN` is missing or Slack returns an error, stop and report it; do not label the
issue without the approval.

## 7. Label it

```bash
gh issue edit <number> --add-label "Ready to fix"
```

Comment on the issue that the fix was approved in Slack (by whom). Report to the user: the priority,
the recording link, the Slack decision, and the labels.
