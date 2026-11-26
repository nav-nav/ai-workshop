---
name: record-demo
description: "Record a video of the Skill Atlas web view in a real browser and save it in demo/. Use when asked to record, capture or make a demo/screencast/video of the UI."
user-invocable: true
---

# Record a demo

Drives the web view ([spec/web.md](../../../spec/web.md)) in a headless Chromium with Playwright and
saves the video as `demo/<name>.webm`.

## 1. Prepare

```bash
npm ci                                             # playwright is a devDependency
npx playwright install chromium                    # the browser, once per machine
npm run build:web                                  # web/web.js from the current src/web.ts
```

## 2. Pick the scenario

The user's argument says what to show. [scenario.ts](scenario.ts), the default, scans
`https://github.com/JetBrains/koog`, filters the skills by "java" and opens two skills in the
detail panel.

For anything else, write a scenario file outside the repository (for example in `$TMPDIR`) that
default-exports a `Scenario` from [record.ts](record.ts):

```ts
import type { Scenario } from '<repo>/.claude/skills/record-demo/record.ts';
export default (async ({ page, pause }) => {
  await page.locator('#repo-url').pressSequentially('https://github.com/JetBrains/android', { delay: 40 });
  await page.getByRole('button', { name: 'Scan' }).click();
  await page.locator('.skill-card').first().waitFor();
  await pause(1500);
}) satisfies Scenario;
```

- Selectors: `#repo-url`, the **Scan** button, `#status`, `#filter`, `.skill-card` (a button;
  clicking it fills `#detail-panel`).
- Type with `pressSequentially(…, { delay })` and `pause()` between steps, so a viewer can follow.
- Offline, GitHub answers from [tests/recordings/](../../../tests/recordings/): only
  `JetBrains/koog`, `JetBrains/android` and `JetBrains/MPS` can be scanned. Any other repository
  needs `--live` (the real GitHub; set `GITHUB_TOKEN` for the rate limit).

## 3. Record

```bash
node .claude/skills/record-demo/record.ts --name <kebab-case-name> [--scenario <file.ts>] [--live]
```

Without `--name`, the file is `demo/web-<timestamp>.webm`. A failing scenario exits 1 and still
keeps the partial video; fix the scenario and record again (same `--name` overwrites it).

## 4. Check and report

Confirm the file exists and is not empty (`ls -lh demo/`). Report its path.

Always commit the demo with the change it shows: `demo/` is in `.gitignore`, so add it with
`git add -f demo/<name>.webm`. The commit message must link to the video on GitHub:
`https://github.com/<owner>/<repo>/blob/<branch>/demo/<name>.webm`.
