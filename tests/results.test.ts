// The stored results: what `skill-atlas scan` printed for each recorded repository, with and
// without GITHUB_TOKEN, in tests/results/. Any change to what the CLI prints fails here, with a
// diff, until the results are stored again on purpose:
//
//   npm run results        (UPDATE_RESULTS=1: write the files instead of comparing)
//
// CI stores them again on every commit and fails when they differ from the committed ones.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { atlas, recorded, RECORDED } from './helpers.ts';

const RESULTS = fileURLToPath(new URL('./results/', import.meta.url));
const UPDATE = process.env.UPDATE_RESULTS === '1';

/** The command, then stdout, stderr and the exit code: what a user sees in the terminal. */
function render(command: string, { code, stdout, stderr }: { code: number; stdout: string; stderr: string }): string {
  return [`$ ${command}`, stdout, '--- stderr', ...(stderr ? [stderr] : []), `--- exit ${code}`, ''].join('\n');
}

if (UPDATE) mkdirSync(RESULTS, { recursive: true });
for (const id of RECORDED) {
  for (const [mode, search] of [['search', true], ['tree', false]] as const) {
    const file = `${id.replace('/', '-')}.${mode}.txt`;
    test(`${id} ${search ? 'with' : 'without'} GITHUB_TOKEN prints tests/results/${file}`, async () => {
      const url = `https://github.com/${id}`;
      const command = `${search ? 'GITHUB_TOKEN=… ' : ''}skill-atlas scan ${url}`;
      const actual = render(command, await atlas(['scan', url], { recording: recorded(id), search }));
      if (UPDATE) return writeFileSync(RESULTS + file, actual);
      assert.ok(existsSync(RESULTS + file), `tests/results/${file} is missing; run npm run results`);
      assert.equal(actual, readFileSync(RESULTS + file, 'utf8'), `differs from tests/results/${file}; if intended, run npm run results`);
    });
  }
}
