// Records the web view in a real Chromium and saves the video in demo/.
//
//   node .claude/skills/record-demo/record.ts [--name <file>] [--scenario <file.ts>] [--live]
//
// The page is served by src/serve.ts on a free port. GitHub answers from tests/recordings/ unless
// --live (then the real GitHub, with GITHUB_TOKEN when set). Needs the Chromium of `npx playwright install chromium`.
import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL, fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { createWebServer } from '../../../src/serve.ts';
import { replay, type Recording } from '../../../src/core/replay.ts';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const DEMO = resolve(ROOT, 'demo');
const RECORDINGS = resolve(ROOT, 'tests/recordings');
const SIZE = { width: 1280, height: 800 };

const { values } = parseArgs({
  options: {
    name: { type: 'string' },
    scenario: { type: 'string' },
    live: { type: 'boolean', default: false },
  },
});

let chromium: typeof import('playwright').chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.error('playwright is not installed: npm ci && npx playwright install chromium');
  process.exit(1);
}

/** What a scenario gets: the page at the web view, and a pause so the viewer can follow. */
export type Scenario = (demo: { page: import('playwright').Page; pause: (ms?: number) => Promise<void> }) => Promise<void>;

const scenarioPath = resolve(values.scenario ?? fileURLToPath(new URL('scenario.ts', import.meta.url)));
const scenario: Scenario = (await import(pathToFileURL(scenarioPath).href)).default;

// Every recorded repository, so a scenario can scan any of them offline.
const recording: Recording = {};
for (const file of (await readdir(RECORDINGS)).filter((f) => f.endsWith('.json'))) {
  Object.assign(recording, JSON.parse(await readFile(resolve(RECORDINGS, file), 'utf8')));
}
const token = values.live ? process.env.GITHUB_TOKEN || undefined : 'replay';
const server = createWebServer({
  token,
  fetch: values.live ? (url, init) => fetch(url, init) : replay(recording),
});
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const url = `http://localhost:${(server.address() as AddressInfo).port}`;

const name = (values.name ?? `web-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`).replace(/\.webm$/, '');
const output = resolve(DEMO, `${name}.webm`);
await mkdir(DEMO, { recursive: true });

const browser = await chromium.launch();
let failed = false;
try {
  const context = await browser.newContext({ viewport: SIZE, recordVideo: { dir: resolve(DEMO, '.tmp'), size: SIZE } });
  const page = await context.newPage();
  const video = page.video();
  try {
    await page.goto(url);
    await scenario({ page, pause: (ms = 800) => page.waitForTimeout(ms) });
    await page.waitForTimeout(1000);
  } catch (error) {
    failed = true;
    console.error(`Scenario failed: ${error instanceof Error ? error.message : error}`);
  }
  await context.close();
  if (video) {
    await video.saveAs(output);
    await video.delete();
  }
} finally {
  await browser.close();
  server.close();
  await rm(resolve(DEMO, '.tmp'), { recursive: true, force: true });
}
console.log(`${failed ? 'Partial recording' : 'Recorded'} → ${output}`);
process.exit(failed ? 1 : 0);
