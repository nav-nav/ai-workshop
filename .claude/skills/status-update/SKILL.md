---
name: status-update
description: "Post a status update for Skill Atlas to Slack: collect the pull requests merged and the issues resolved since the last status update (or in the time frame the user asks for), write one message line per item, and post them to the AI Workshop Munich 2026 channel. Use when asked for a status update, a progress report, or what changed since the last report."
user-invocable: true
---

# Status update

Posts what got done in this repository to channel `C0CMJCT120L` in the AI Workshop Munich 2026
Slack (`aiworkshopmunich2026.slack.com`), with `SLACK_BOT_TOKEN`. Done means: **pull requests
merged** and **issues resolved** (closed as completed; issues closed as "not planned" or as
duplicates are not resolved).

The helper [slack.ts](slack.ts) finds the last status update and posts the new one. Run it from
the repository root. If `SLACK_BOT_TOKEN` is missing or Slack returns an error, stop and report
it; do not post the update any other way.

## 1. Choose the time frame

All times are UTC, as `YYYY-MM-DDTHH:MM:SSZ`. `<until>` is now:

```bash
date -u +%Y-%m-%dT%H:%M:%SZ
REPO=$(gh repo view --json nameWithOwner --jq .nameWithOwner)
```

`<since>` is:

- **The time frame the user asked for**, if any ("since Monday", "the last 2 days", "this week"):
  turn it into a UTC time. If it also has an end ("last week"), use that end as `<until>`.
- Otherwise **the end of the last status update** for this repository:

  ```bash
  node .claude/skills/status-update/slack.ts last --repo "$REPO"
  ```

  It prints the latest `<until>` among the status updates the bot posted (not that of the most
  recent post: an update for a past time frame the user asked for doesn't move it back), which
  becomes this update's `<since>`, so that updates neither overlap nor leave gaps. It exits 3 when
  there is none.
- Otherwise (no time frame, no earlier update) **the last 7 days**, and say so in the report.

## 2. Collect the merged pull requests and resolved issues

```bash
gh pr list --state merged --search "merged:<since>..<until>" --limit 200 \
  --json number,title,url,author,mergedAt \
  --jq '.[] | select(.mergedAt > "<since>" and .mergedAt <= "<until>")'

gh issue list --state closed --search "closed:<since>..<until> reason:completed" --limit 200 \
  --json number,title,url,closedAt,stateReason,closedByPullRequestsReferences \
  --jq '.[] | select(.stateReason == "COMPLETED" and .closedAt > "<since>" and .closedAt <= "<until>")'
```

The `--jq` filter makes the window exact (`<since>` excluded, `<until>` included), so an item at
the boundary is in exactly one update. If a list has 200 items, narrow the window and collect in
parts rather than drop items.

## 3. Write the messages

Write one line per item to a file outside the repository (for example
`$TMPDIR/status-update.txt`), in Slack's markup: pull requests first, oldest first, then issues,
oldest first.

```text
:white_check_mark: Merged <url|#<number> <title>> by <author login>
:ballot_box_with_check: Resolved <url|#<number> <title>>, fixed by #<pr number>[, #<pr number>]
```

Leave out ", fixed by …" when no pull request closed the issue. Use the titles as they are on
GitHub, except: replace `&` with `&amp;`, `<` with `&lt;`, `>` with `&gt;`, and `|` with `-` (in
a link text it would end the link). Don't add a summary, opinions, or anything not in the data.

If there is nothing in the window, leave the file empty: the helper posts "No pull requests
merged and no issues resolved.", which still marks the window as reported.

## 4. Post it

Post once per window, as a command of its own:

```bash
node .claude/skills/status-update/slack.ts post --repo "$REPO" \
  --since <since> --until <until> --file $TMPDIR/status-update.txt
```

The top-level message starts with `*Status update* for <repo>: <since> to <until>`, which is how
`last` finds it next time; don't post status updates in another format. A long list continues as
replies in the thread. The command prints the message's ts.

## 5. Report

Tell the user the window and how `<since>` was chosen (asked for, last update, or the 7-day
default), the number of merged pull requests and resolved issues, the lines posted, and the
message ts.
