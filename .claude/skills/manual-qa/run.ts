// Runs QA scripts in a real Chromium, records each, and reports pass/fail.
//
//   node .claude/skills/manual-qa/run.ts [--script <name>] [--scripts <dir>] [--live]
//
// Without --script, runs every script in the scripts directory (scripts/ unless --scripts). Each produces a video in demo/qa/.
// GitHub answers from tests/recordings/ unless --live.
import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL, fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { createWebServer } from '../../../src/serve.ts';
import { replay, type Recording } from '../../../src/core/replay.ts';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const OUTPUT = resolve(ROOT, 'demo/qa');
const RECORDINGS = resolve(ROOT, 'tests/recordings');
const SIZE = { width: 1280, height: 800 };

/** What a QA script exports: a name, what it checks, and the steps that check it. */
export interface QAScript {
  name: string;
  description: string;
  steps: (ctx: {
    page: import('playwright').Page;
    pause: (ms?: number) => Promise<void>;
    expect: (condition: boolean, message: string) => void;
  }) => Promise<void>;
}

export interface QAResult {
  name: string;
  description: string;
  passed: boolean;
  error?: string;
  video: string;
}

const { values } = parseArgs({
  options: {
    script: { type: 'string' },
    scripts: { type: 'string' },
    live: { type: 'boolean', default: false },
  },
});
const SCRIPTS = values.scripts ? resolve(values.scripts) : fileURLToPath(new URL('scripts', import.meta.url));

let chromium: typeof import('playwright').chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.error('playwright is not installed: npm ci && npx playwright install chromium');
  process.exit(1);
}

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

const scriptFiles: string[] = [];
if (values.script) {
  scriptFiles.push(resolve(SCRIPTS, `${values.script}.ts`));
} else {
  for (const file of (await readdir(SCRIPTS)).filter((f) => f.endsWith('.ts')).sort()) {
    scriptFiles.push(resolve(SCRIPTS, file));
  }
}

await mkdir(OUTPUT, { recursive: true });

const browser = await chromium.launch();
const results: QAResult[] = [];

try {
  for (const file of scriptFiles) {
    const script: QAScript = (await import(pathToFileURL(file).href)).default;
    const videoDir = resolve(OUTPUT, '.tmp');
    await mkdir(videoDir, { recursive: true });
    const context = await browser.newContext({
      viewport: SIZE,
      recordVideo: { dir: videoDir, size: SIZE },
    });
    const page = await context.newPage();
    const video = page.video();
    const videoPath = resolve(OUTPUT, `${script.name}.webm`);
    let passed = true;
    let error: string | undefined;

    try {
      await page.goto(url);
      await script.steps({
        page,
        pause: (ms = 800) => page.waitForTimeout(ms),
        expect(condition, message) {
          if (!condition) throw new Error(message);
        },
      });
      await page.waitForTimeout(500);
    } catch (e) {
      passed = false;
      error = e instanceof Error ? e.message : String(e);
    }

    await context.close();
    if (video) {
      await video.saveAs(videoPath);
      await video.delete();
    }
    await rm(videoDir, { recursive: true, force: true });

    results.push({ name: script.name, description: script.description, passed, error, video: videoPath });
  }
} finally {
  await browser.close();
  server.close();
}

console.log('\nManual QA Report');
console.log('================\n');
for (const r of results) {
  const status = r.passed ? 'PASS' : 'FAIL';
  const rel = r.video.slice(ROOT.length);
  console.log(`${status}  ${r.name}`);
  console.log(`      ${r.description}`);
  console.log(`      → ${rel}`);
  if (r.error) console.log(`      Error: ${r.error}`);
  console.log();
}
const passed = results.filter((r) => r.passed).length;
const failed = results.filter((r) => !r.passed).length;
console.log(`Summary: ${passed} passed, ${failed} failed out of ${results.length} scripts`);
process.exit(failed > 0 ? 1 : 0);
