// The decisions in spec/analysis.md and spec/cli.md, checked on what the real command prints for
// ./fixture and for a small GitHub repository answered in tests/helpers.ts. The edge cases of
// where skills live are yours to add.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { openGitHub, openGitHubOrganization, parseGitHubOrganizationUrl, parseGitHubUrl, retryDelay, type Fetch } from '../src/core/github.ts';
import { scanOrganization } from '../src/core/scan.ts';
import { parseSkill } from '../src/core/parse.ts';
import { replay, type Recording } from '../src/core/replay.ts';
import { atlas, CLI, EXAMPLE_COMMIT, FIXTURE, NOTES_COMMIT, ORGANIZATION } from './helpers.ts';

const fixture = await atlas(['scan', FIXTURE]);
const example = await atlas(['scan', 'github.com/JetBrains/example']);

test('malformed front matter → the directory name, no description and a warning', () => {
  const parsed = parseSkill(readFileSync(join(FIXTURE, '.agents/skills/release-checklist/SKILL.md'), 'utf8'));
  assert.equal(parsed.name, undefined);
  assert.equal(parsed.description, '');
  assert.equal(
    parsed.warning,
    'malformed front matter: Nested mappings are not allowed in compact mappings at line 3, column 14; using the directory name',
  );
});

test('scan prints the repository, then each skill with its first sentence and pinned link', () => {
  assert.equal(example.code, 0, example.stderr);
  assert.equal(
    example.stdout,
    [
      'JetBrains/example · 1 skill',
      'commits — Write commit messages the way this repository does.',
      `  https://github.com/JetBrains/example/blob/${EXAMPLE_COMMIT}/.claude/skills/commits/SKILL.md`,
    ].join('\n'),
  );
});

test('./fixture: every skill, sorted by name, linked to its file, with a warning for the malformed one', () => {
  const root = pathToFileURL(FIXTURE).href;
  assert.equal(fixture.code, 0);
  assert.equal(
    fixture.stdout,
    [
      'fixture · 3 skills',
      "code-style — Follow the project's code style.",
      `  ${root}/.github/skills/code-style/SKILL.md`,
      'commits — Write commit messages the way this repository does.',
      `  ${root}/.claude/skills/commits/SKILL.md`,
      'release-checklist',
      `  ${root}/.agents/skills/release-checklist/SKILL.md`,
    ].join('\n'),
  );
  assert.match(fixture.stderr, /^warning: \.agents\/skills\/release-checklist\/SKILL\.md: malformed front matter: /);
});

test('the CLI prints the result at once and stores nothing', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'skill-atlas-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const scanned = spawnSync(process.execPath, [CLI, 'scan', FIXTURE], { cwd, encoding: 'utf8' });
  assert.equal(scanned.status, 0, scanned.stderr);
  assert.equal(scanned.stdout, `${fixture.stdout}\n`);
  assert.deepEqual(readdirSync(cwd), []);
});

test('unreachable repository → a clear message, exit code 1', async () => {
  const missing = spawnSync(process.execPath, [CLI, 'scan', join(FIXTURE, 'no-such-directory')], { encoding: 'utf8' });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /^Not a GitHub URL or a readable directory: .*no-such-directory\n$/);

  // What GitHub answers for a repository that does not exist.
  const notFound = replay({ 'https://api.github.com/repos/JetBrains/no-such-repository': { status: 404, body: { message: 'Not Found' } } });
  await assert.rejects(openGitHub('https://github.com/JetBrains/no-such-repository', { fetch: notFound }), {
    message: 'Repository not found: https://github.com/JetBrains/no-such-repository',
  });

  const offline = await atlas(['scan', 'https://github.com/JetBrains/not-answered']);
  assert.equal(offline.code, 1);
  assert.match(offline.stderr, /^Cannot reach GitHub: not recorded: https:\/\/api\.github\.com\/repos\/JetBrains\/not-answered$/);
});

test('rate limit → a message that asks for GITHUB_TOKEN', async () => {
  const limited = replay({
    'https://api.github.com/repos/JetBrains/MPS': {
      status: 403,
      body: { message: 'API rate limit exceeded for 192.0.2.1. (But here is the good news: ...)' },
    },
  });
  await assert.rejects(openGitHub('https://github.com/JetBrains/MPS', { fetch: limited }), {
    message: 'GitHub rate limit reached; set GITHUB_TOKEN',
  });
});

// --- organizations (issue #17) ---

test('a GitHub URL with only an owner is an organization; with a repository, a repository', () => {
  for (const url of ['https://github.com/JetBrains', 'https://github.com/JetBrains/', 'github.com/JetBrains', 'http://www.github.com/JetBrains']) {
    assert.deepEqual(parseGitHubOrganizationUrl(url), { owner: 'JetBrains' }, url);
    assert.equal(parseGitHubUrl(url), undefined, url);
  }
  for (const url of ['https://github.com/JetBrains/kotlin', 'https://github.com/', 'https://gitlab.com/JetBrains', './JetBrains']) {
    assert.equal(parseGitHubOrganizationUrl(url), undefined, url);
  }
});

test('scan https://github.com/JetBrains (issue #17): every repository with skills, each pinned to its own commit', async () => {
  const result = await atlas(['scan', 'https://github.com/JetBrains'], { recording: ORGANIZATION });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(
    result.stdout,
    [
      'JetBrains · 2 skills in 2 repositories',
      '',
      'JetBrains/example · 1 skill',
      'commits — Write commit messages the way this repository does.',
      `  https://github.com/JetBrains/example/blob/${EXAMPLE_COMMIT}/.claude/skills/commits/SKILL.md`,
      '',
      'JetBrains/notes · 1 skill',
      'notes',
      `  https://github.com/JetBrains/notes/blob/${NOTES_COMMIT}/notes/SKILL.md`,
    ].join('\n'),
    'sorted by repository; JetBrains/android has only a lowercase skill.md and is left out',
  );
  // A repository's warnings say which repository they are about.
  assert.equal(result.stderr, 'warning: JetBrains/notes: notes/SKILL.md: no front matter; using the directory name');
});

test('scan <organization> without GITHUB_TOKEN → a message that asks for it, exit code 1, no request', async () => {
  const result = await atlas(['scan', 'https://github.com/JetBrains'], { recording: {}, search: false });
  assert.equal(result.code, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, 'Scanning an organization needs GitHub code search; set GITHUB_TOKEN');
});

test('scan <organization> that does not exist → a clear message, exit code 1', async () => {
  const notFound: Recording = { 'https://api.github.com/users/no-such-owner': { status: 404, body: { message: 'Not Found' } } };
  const result = await atlas(['scan', 'https://github.com/no-such-owner'], { recording: notFound });
  assert.equal(result.code, 1);
  assert.equal(result.stderr, 'Organization or user not found: https://github.com/no-such-owner');
});

test('scan <organization> beyond what code search lists, or before it timed out → warnings', async () => {
  // 1500 files found; GitHub answers ten pages of 100. None is a SKILL.md, so no repository is opened.
  const big: Recording = { 'https://api.github.com/users/JetBrains': { status: 200, body: { login: 'JetBrains' } } };
  for (let page = 1; page <= 10; page++) {
    const items = Array.from({ length: 100 }, (_, i) => ({ path: `docs/${page}-${i}/skill.md`, repository: { full_name: 'JetBrains/big' } }));
    big[`https://api.github.com/search/code?q=filename:SKILL.md+user:JetBrains&per_page=100&page=${page}`] = {
      status: 200,
      body: { total_count: 1500, incomplete_results: page === 3, items },
    };
  }
  const result = await atlas(['scan', 'https://github.com/JetBrains'], { recording: big });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'JetBrains · 0 skills in 0 repositories');
  assert.equal(
    result.stderr,
    [
      'warning: code search lists at most 1000 files and found 1500; some skills may be missing',
      'warning: code search timed out before it looked everywhere; some skills may be missing',
    ].join('\n'),
  );
});

test('help names organizations', async () => {
  const help = await atlas(['help']);
  assert.match(help.stdout, /scan <GitHub URL \| directory> +find every SKILL\.md in a repository, or in every repository\n +of a GitHub organization/);
});

// Code search allows a few requests a minute; an organization's pages of results run into it.
const SEARCH_PAGE = 'https://api.github.com/search/code?q=filename:SKILL.md+user:JetBrains&per_page=100&page=1';

/** ORGANIZATION, but the search answers 429 with these headers the first `times` times. */
function throttled(headers: Record<string, string>, times = 1) {
  const answer = replay(ORGANIZATION);
  let left = times;
  const fetch: Fetch = async (url, init) => {
    if (url === SEARCH_PAGE && left-- > 0) return new Response(JSON.stringify({ message: 'try again in 40.1s' }), { status: 429, headers });
    return answer(url, init);
  };
  return fetch;
}

test('GitHub asks to wait (Retry-After) → the scan waits that long, asks again and goes on', async () => {
  const waits: number[] = [];
  const wait = async (seconds: number) => void waits.push(seconds);
  const source = await openGitHubOrganization('https://github.com/JetBrains', { fetch: throttled({ 'Retry-After': '40' }, 2), token: 'test', wait });
  const result = await scanOrganization(source);
  assert.deepEqual(waits, [40, 40]);
  assert.deepEqual(result.repositories.map((r) => r.repository.id), ['JetBrains/example', 'JetBrains/notes']);
});

test('GitHub asks to wait more than 10 times in a row → the rate limit message', async () => {
  const waits: number[] = [];
  const wait = async (seconds: number) => void waits.push(seconds);
  await assert.rejects(openGitHubOrganization('https://github.com/JetBrains', { fetch: throttled({ 'Retry-After': '1' }, 11), token: 'test', wait }), {
    message: 'GitHub rate limit reached; try again in a minute',
  });
  assert.equal(waits.length, 10);
});

test('GitHub asks to wait too long, or never says how long → no wait, the rate limit message', async () => {
  for (const headers of [{ 'Retry-After': '3600' }, {}] as Record<string, string>[]) {
    const waits: number[] = [];
    const wait = async (seconds: number) => void waits.push(seconds);
    await assert.rejects(openGitHubOrganization('https://github.com/JetBrains', { fetch: throttled(headers), token: 'test', wait }), {
      message: 'GitHub rate limit reached; try again in a minute',
    });
    assert.deepEqual(waits, [], JSON.stringify(headers));
  }
});

test('retryDelay: Retry-After, else the reset of a used-up limit; nothing for other answers', () => {
  const now = 1_000_000_000_000;
  const answer = (status: number, headers: Record<string, string>) => new Response(null, { status, headers });
  assert.equal(retryDelay(answer(403, { 'Retry-After': '30' }), now), 30);
  assert.equal(retryDelay(answer(403, { 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': String(now / 1000 + 42) }), now), 42);
  assert.equal(retryDelay(answer(429, { 'X-RateLimit-Remaining': '3', 'X-RateLimit-Reset': String(now / 1000 + 42) }), now), undefined);
  assert.equal(retryDelay(answer(404, { 'Retry-After': '30' }), now), undefined);
  assert.equal(retryDelay(answer(200, {}), now), undefined);
});
