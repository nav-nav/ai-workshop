// Integration tests for the manual-qa skill: the runner executes QA scripts with pass/fail.
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { execFile } from 'node:child_process';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RUNNER = resolve(ROOT, '.claude/skills/manual-qa/run.ts');
const SCRIPTS = resolve(ROOT, '.claude/skills/manual-qa/scripts');
const OUTPUT = resolve(ROOT, 'demo/qa');

function run(...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [RUNNER, ...args], { timeout: 60_000 }, (error, stdout, stderr) => {
      resolve({ code: error && 'code' in error ? (error.code as number) : 0, stdout, stderr });
    });
  });
}

test('every QA script has a unique name and exports the right shape', async () => {
  const files = (await readdir(SCRIPTS)).filter((f) => f.endsWith('.ts'));
  assert.ok(files.length >= 5, `at least 5 scripts, got ${files.length}`);
  const names = new Set<string>();
  for (const file of files) {
    const { default: script } = await import(new URL(`../.claude/skills/manual-qa/scripts/${file}`, import.meta.url).href);
    assert.ok(script.name, `${file}: has a name`);
    assert.ok(script.description, `${file}: has a description`);
    assert.equal(typeof script.steps, 'function', `${file}: steps is a function`);
    assert.ok(!names.has(script.name), `${file}: name "${script.name}" is unique`);
    names.add(script.name);
  }
});

test('the runner runs all scripts and produces a video for each', async () => {
  const { code, stdout } = await run();
  assert.equal(code, 0, `runner exits 0 when all pass: ${stdout}`);
  assert.match(stdout, /Manual QA Report/);
  assert.match(stdout, /5 passed, 0 failed/);

  const files = (await readdir(SCRIPTS)).filter((f) => f.endsWith('.ts'));
  for (const file of files) {
    const { default: script } = await import(new URL(`../.claude/skills/manual-qa/scripts/${file}`, import.meta.url).href);
    const video = resolve(OUTPUT, `${script.name}.webm`);
    const info = await stat(video);
    assert.ok(info.size > 0, `${script.name}.webm exists and is not empty`);
  }
});

test('the runner can run a single script by name', async () => {
  const { code, stdout } = await run('--script', 'scan-repository');
  assert.equal(code, 0);
  assert.match(stdout, /1 passed, 0 failed out of 1/);
  assert.match(stdout, /scan-repository/);
});

test('a failing script is reported as FAIL with its error and the runner exits 1', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'manual-qa-'));
  try {
    await writeFile(join(dir, 'always-fails.ts'), `export default {
  name: 'always-fails',
  description: 'A script whose expectation never holds',
  steps: async ({ expect }) => { expect(false, 'boom'); },
};
`);
    const { code, stdout } = await run('--scripts', dir);
    assert.equal(code, 1, `runner exits 1 when a script fails: ${stdout}`);
    assert.match(stdout, /FAIL  always-fails/);
    assert.match(stdout, /Error: boom/);
    assert.match(stdout, /0 passed, 1 failed out of 1/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
