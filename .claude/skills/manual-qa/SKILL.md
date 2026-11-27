---
name: manual-qa
description: "Run QA scripts in a real browser, record each, and report pass or fail with the video. Use when asked to QA, manually test, or verify the web view."
user-invocable: true
---

# Manual QA

Runs each QA script in a headless Chromium with Playwright, records a video, and reports pass or fail.

## 1. Prepare

```bash
npm ci                                             # playwright is a devDependency
npx playwright install chromium                    # the browser, once per machine
npm run build:web                                  # web/web.js from the current src/web.ts
```

## 2. Run

```bash
node .claude/skills/manual-qa/run.ts                       # all scripts
node .claude/skills/manual-qa/run.ts --script scan-repository  # one script by name (without .ts)
node .claude/skills/manual-qa/run.ts --live                # the real GitHub (needs GITHUB_TOKEN)
node .claude/skills/manual-qa/run.ts --scripts <dir>           # the scripts in another directory
```

Without `--live`, GitHub answers from [tests/recordings/](../../../tests/recordings/): only the
recorded repositories and organizations can be scanned. `--live` reaches the real GitHub; set
`GITHUB_TOKEN` for the rate limit.

## 3. Scripts

Each file in [scripts/](scripts/) exports a `QAScript` from [run.ts](run.ts):

```ts
import type { QAScript } from '../run.ts';
export default {
  name: 'my-check',
  description: 'What this script verifies',
  steps: async ({ page, pause, expect }) => {
    await page.locator('#repo-url').pressSequentially('https://github.com/JetBrains/koog', { delay: 40 });
    await page.getByRole('button', { name: 'Scan' }).click();
    await page.locator('.skill-card').first().waitFor();
    expect(await page.locator('.skill-card').count() > 0, 'skills are displayed');
    await pause(1000);
  },
} satisfies QAScript;
```

Built-in scripts, derived from [spec/web.md](../../../spec/web.md):

| Script               | Checks                                                           |
|----------------------|------------------------------------------------------------------|
| `scan-repository`    | Scan a repo → "Scanning…", skill list; click → detail panel     |
| `filter-skills`      | Filter field appears, filters by name/description, clear restores|
| `no-skills`          | Repo with no skills → empty message, filter hidden               |
| `scan-organization`  | Organization → owner header, grouped repos, 30 skills            |
| `filter-organization`| Filter across repos, hides empty groups, clear restores          |

Selectors: `#repo-url`, the **Scan** button, `#status`, `#filter`, `.skill-card` (click shows it in `#detail-panel`),
`.repo-group`, `.repo-header`.

## 4. Report

The runner prints pass/fail for each script with the video path, then a summary. Videos are saved
in `demo/qa/`. Report the full output to the user. If any script failed, include the error and the
video path so the user can watch what happened.

`demo/` is in `.gitignore`, so to keep a video, add it with `git add -f demo/qa/<name>.webm`.
