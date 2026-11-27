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
import { openGitHub, openGitHubOwner, parseGitHubOwner, parseGitHubUrl } from '../src/core/github.ts';
import { parseSkill } from '../src/core/parse.ts';
import { scanOwner } from '../src/core/scan.ts';
import { replay, type Recording } from '../src/core/replay.ts';
import { atlas, CLI, EXAMPLE_COMMIT, FIXTURE, NO_WAIT } from './helpers.ts';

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

// --- an organization or a user: every repository with skills (issue #17) ---

const OWNER_COMMIT = '0123456789abcdef0123456789abcdef01234567';
const SKILL = (name: string, description: string) => `---\nname: ${name}\ndescription: ${description}\n---\n`;

/**
 * What GitHub answers for an owner whose code search finds `items`; each repository in `repositories`
 * resolves to OWNER_COMMIT on main, and each of `files` is a raw file at that commit.
 */
function ownerRecording(login: string, type: 'Organization' | 'User', pages: { total: number; items: [string, string][] }[], repositories: string[], files: Record<string, string>): Recording {
  const qualifier = type === 'Organization' ? 'org' : 'user';
  // GitHub finds an owner whatever the case it is typed in.
  const user = { status: 200, body: { login, type } };
  const recording: Recording = { [`https://api.github.com/users/${login}`]: user, [`https://api.github.com/users/${login.toLowerCase()}`]: user };
  pages.forEach(({ total, items }, index) => {
    recording[`https://api.github.com/search/code?q=filename:SKILL.md+${qualifier}:${login}&per_page=100&page=${index + 1}`] = {
      status: 200,
      body: { total_count: total, items: items.map(([full_name, path]) => ({ path, repository: { full_name } })) },
    };
  });
  for (const id of repositories) {
    recording[`https://api.github.com/repos/${id}`] = { status: 200, body: { full_name: id, default_branch: 'main' } };
    recording[`https://api.github.com/repos/${id}/commits/main`] = { status: 200, body: { sha: OWNER_COMMIT } };
  }
  for (const [file, text] of Object.entries(files)) {
    const [id, path] = file.split(':');
    recording[`https://raw.githubusercontent.com/${id}/${OWNER_COMMIT}/${path}`] = { status: 200, body: text };
  }
  return recording;
}

test('a GitHub URL with only an owner is an organization or a user; one with a repository is not', () => {
  for (const url of ['https://github.com/JetBrains', 'https://github.com/JetBrains/', 'http://www.github.com/JetBrains', 'github.com/JetBrains', ' github.com/my-user_name ']) {
    assert.ok(parseGitHubOwner(url), url);
    assert.equal(parseGitHubUrl(url), undefined, url);
  }
  assert.deepEqual(parseGitHubOwner('https://github.com/JetBrains'), { owner: 'JetBrains' });
  for (const url of ['https://github.com/JetBrains/kotlin', 'https://github.com/', 'https://github.com/a/b/c', 'https://gitlab.com/JetBrains', 'JetBrains']) {
    assert.equal(parseGitHubOwner(url), undefined, url);
  }
});

test('an organization without GITHUB_TOKEN → a clear message before any request, exit code 1', async () => {
  const requests: string[] = [];
  const github = (url: string) => {
    requests.push(url);
    return Promise.reject(new Error('no request expected'));
  };
  await assert.rejects(openGitHubOwner('https://github.com/JetBrains', { fetch: github }), {
    message: 'Scanning every repository of https://github.com/JetBrains needs GitHub code search, which needs a token; set GITHUB_TOKEN',
  });
  assert.deepEqual(requests, []);

  const result = await atlas(['scan', 'https://github.com/JetBrains'], { recording: {}, search: false });
  assert.equal(result.code, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, 'Scanning every repository of https://github.com/JetBrains needs GitHub code search, which needs a token; set GITHUB_TOKEN');
});

test('an owner that does not exist → a clear message, exit code 1', async () => {
  const recording: Recording = { 'https://api.github.com/users/no-such-owner': { status: 404, body: { message: 'Not Found' } } };
  const result = await atlas(['scan', 'https://github.com/no-such-owner'], { recording });
  assert.equal(result.code, 1);
  assert.equal(result.stderr, 'Organization or user not found: https://github.com/no-such-owner');
});

test('a user: searched with user:, named as GitHub spells the login, grouped by repository', async () => {
  const recording = ownerRecording('Someone', 'User', [{ total: 3, items: [['Someone/tools', 'skills/b/SKILL.md'], ['Someone/Agents', '.claude/skills/a/SKILL.md'], ['Someone/tools', 'skills/a/SKILL.md']] }], ['Someone/Agents', 'Someone/tools'], {
    'Someone/Agents:.claude/skills/a/SKILL.md': SKILL('alpha', 'First. Second.'),
    'Someone/tools:skills/a/SKILL.md': SKILL('a-tool', 'A tool.'),
    'Someone/tools:skills/b/SKILL.md': SKILL('b-tool', 'B tool.'),
  });
  const result = await atlas(['scan', 'https://github.com/someone'], { recording });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.equal(
    result.stdout,
    [
      'Someone · 2 repositories · 3 skills',
      '',
      'Someone/Agents · 1 skill',
      'alpha — First.',
      `  https://github.com/Someone/Agents/blob/${OWNER_COMMIT}/.claude/skills/a/SKILL.md`,
      '',
      'Someone/tools · 2 skills',
      'a-tool — A tool.',
      `  https://github.com/Someone/tools/blob/${OWNER_COMMIT}/skills/a/SKILL.md`,
      'b-tool — B tool.',
      `  https://github.com/Someone/tools/blob/${OWNER_COMMIT}/skills/b/SKILL.md`,
    ].join('\n'),
    'repositories sorted by name, whatever the case',
  );
});

test('an organization with no SKILL.md → 0 repositories, exit code 0', async () => {
  const recording = ownerRecording('Empty', 'Organization', [{ total: 1, items: [['Empty/docs', 'skill.md']] }], [], {});
  const result = await atlas(['scan', 'https://github.com/Empty'], { recording });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'Empty · 0 repositories · 0 skills');
  assert.equal(result.stderr, '');
});

test('more than 1000 code search results → all ten pages, and a warning that skills may be missing', async () => {
  // Ten full pages; only the first file is a SKILL.md, the others are lowercase skill.md files.
  const pages = Array.from({ length: 10 }, (_, page) => ({
    total: 1500,
    items: Array.from({ length: 100 }, (_, i): [string, string] => (page === 0 && i === 0 ? ['Big/one', '.claude/skills/one/SKILL.md'] : ['Big/other', `docs/${page}-${i}/skill.md`])),
  }));
  const recording = ownerRecording('Big', 'Organization', pages, ['Big/one'], { 'Big/one:.claude/skills/one/SKILL.md': SKILL('one', 'The one.') });
  const result = await atlas(['scan', 'https://github.com/Big'], { recording });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout.split('\n')[0], 'Big · 1 repository · 1 skill');
  assert.equal(result.stderr, 'warning: GitHub code search returns at most 1000 results and 1500 files named SKILL.md matched; some skills may be missing');

  const requested: string[] = [];
  const answer = replay(recording);
  await openGitHubOwner('https://github.com/Big', { fetch: (url, init) => (requested.push(url), answer(url, init)), token: 'test' });
  assert.equal(requested.filter((url) => url.includes('/search/code?')).length, 10, 'ten pages, no more');
  assert.ok(!requested.some((url) => url.includes('Big/other')), 'a repository with only skill.md files is not resolved');
});

test('a repository code search still finds, but GitHub no longer has → a warning, the others are scanned', async () => {
  const recording = ownerRecording('Org', 'Organization', [{ total: 2, items: [['Org/gone', 'SKILL.md'], ['Org/kept', 'x/SKILL.md']] }], ['Org/kept'], {
    'Org/kept:x/SKILL.md': SKILL('x', 'Kept.'),
  });
  recording['https://api.github.com/repos/Org/gone'] = { status: 404, body: { message: 'Not Found' } };
  const result = await atlas(['scan', 'https://github.com/Org'], { recording });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout.split('\n')[0], 'Org · 1 repository · 1 skill');
  assert.equal(result.stderr, 'warning: Org/gone: Repository not found: https://github.com/Org/gone; skipped');
});

test('an organization: a repository GitHub cannot be reached for → a warning, the others are scanned (issue #30)', async () => {
  const items: [string, string][] = [['Org/broken', 'SKILL.md'], ['Org/cut', 'SKILL.md'], ['Org/down', 'SKILL.md'], ['Org/kept', 'x/SKILL.md'], ['Org/offline', 'SKILL.md'], ['Org/unread', 'y/SKILL.md']];
  const recording = ownerRecording('Org', 'Organization', [{ total: 6, items }], ['Org/kept', 'Org/unread'], { 'Org/kept:x/SKILL.md': SKILL('x', 'Kept.') });
  // GitHub's own error: not tried again, but still only this repository is lost.
  recording['https://api.github.com/repos/Org/broken'] = { status: 500, body: { message: 'Server Error' } };
  // What src/serve.ts answers the page when its own fetch throws, on every try.
  recording['https://api.github.com/repos/Org/down'] = { status: 502, body: { message: 'Cannot reach GitHub: fetch failed' } };
  // Org/offline is not recorded: the fetch throws, as Node's does on a connection reset.
  // Org/unread resolves, but GitHub does not serve its SKILL.md.
  const unread = `https://raw.githubusercontent.com/Org/unread/${OWNER_COMMIT}/y/SKILL.md`;
  recording[unread] = { status: 503, body: 'Service Unavailable' };
  // Org/cut answers its headers, then the connection drops while its body is read, on every try.
  const cut = 'https://api.github.com/repos/Org/cut';

  const requested: string[] = [];
  const answer = replay(recording);
  const fetch = (url: string, init?: { headers?: Record<string, string> }) => (requested.push(url), url === cut ? Promise.resolve(cutOff()) : answer(url, init));
  const result = await scanOwner(await openGitHubOwner('https://github.com/Org', { fetch, token: 'test', retryDelays: NO_WAIT }));
  assert.deepEqual(result.repositories.map((repository) => [repository.repository.id, repository.skills.map((skill) => skill.name)]), [['Org/kept', ['x']]]);
  assert.deepEqual(result.warnings, [
    'Org/broken: GitHub answered 500 for https://api.github.com/repos/Org/broken: Server Error; skipped',
    'Org/cut: Cannot reach GitHub: terminated (other side closed); skipped',
    'Org/down: GitHub answered 502 for https://api.github.com/repos/Org/down: Cannot reach GitHub: fetch failed; skipped',
    'Org/offline: Cannot reach GitHub: not recorded: https://api.github.com/repos/Org/offline; skipped',
    `Org/unread: GitHub answered 503 for ${unread}; skipped`,
  ]);
  // Each request that failed with a network error or a 502, 503 or 504 was tried three times; the others once.
  const tries = (url: string) => requested.filter((item) => item === url).length;
  assert.equal(tries('https://api.github.com/repos/Org/down'), 3);
  assert.equal(tries('https://api.github.com/repos/Org/offline'), 3);
  assert.equal(tries(unread), 3);
  assert.equal(tries(cut), 3);
  assert.equal(tries('https://api.github.com/repos/Org/kept'), 1);
  assert.equal(tries('https://api.github.com/repos/Org/broken'), 1);

  // The CLI prints what was scanned, the warnings, and exits 0.
  const cli = await atlas(['scan', 'https://github.com/Org'], { recording });
  assert.equal(cli.code, 0, cli.stderr);
  assert.equal(cli.stdout.split('\n')[0], 'Org · 1 repository · 1 skill');
  // The recording has no cut-off body: there Org/cut is not answered at all, and skipped the same way.
  const expected = result.warnings.map((warning) => (warning.startsWith('Org/cut:') ? `Org/cut: Cannot reach GitHub: not recorded: ${cut}; skipped` : warning));
  assert.deepEqual(cli.stderr.split('\n'), expected.map((warning) => `warning: ${warning}`));
});

/** GitHub's headers, then a connection that drops while the body is read, as Node's fetch reports it. */
function cutOff(): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"full_'));
      controller.error(new TypeError('terminated', { cause: new Error('other side closed') }));
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });
}

test('a network error or a 502, 503 or 504 is tried again, and the scan goes on as if nothing happened (issue #30)', async () => {
  const recording = ownerRecording('Org', 'Organization', [{ total: 1, items: [['Org/a', 'x/SKILL.md']] }], ['Org/a'], { 'Org/a:x/SKILL.md': SKILL('x', 'A.') });
  const answer = replay(recording);
  // The first try of each request fails, once in each way.
  const failures = [
    () => Promise.reject(new TypeError('fetch failed', { cause: new Error('read ECONNRESET') })),
    () => Promise.resolve(new Response('{"message":"Bad Gateway"}', { status: 502 })),
    () => Promise.resolve(new Response('', { status: 503 })),
    () => Promise.resolve(new Response('', { status: 504 })),
    // The headers arrive, then the connection drops while the body is read: the raw SKILL.md here.
    () => Promise.resolve(cutOff()),
  ];
  const seen = new Set<string>();
  const fetch = (url: string, init?: { headers?: Record<string, string> }) => {
    if (seen.has(url) || failures.length === 0) return answer(url, init);
    seen.add(url);
    return failures.shift()!();
  };
  // With the default delays: the five failed tries wait 0.25 s each.
  const started = Date.now();
  const result = await scanOwner(await openGitHubOwner('https://github.com/Org', { fetch, token: 'test' }));
  assert.ok(Date.now() - started >= 5 * 240, 'waited before each new try');
  assert.equal(failures.length, 0, 'every kind of failure was met');
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.repositories.map((repository) => repository.skills.map((skill) => skill.name)), [['x']]);
});

test('a single repository GitHub cannot be reached for, even after the retries → a clear message, exit code 1', async () => {
  const requested: string[] = [];
  const down = replay({ 'https://api.github.com/repos/JetBrains/example': { status: 503, body: { message: 'Service Unavailable' } } });
  const fetch = (url: string, init?: { headers?: Record<string, string> }) => (requested.push(url), down(url, init));
  await assert.rejects(openGitHub('https://github.com/JetBrains/example', { fetch, token: 'test', retryDelays: NO_WAIT }), {
    message: 'GitHub answered 503 for https://api.github.com/repos/JetBrains/example: Service Unavailable',
  });
  assert.equal(requested.length, 3);
  // A 500 is GitHub's own error, not a busy server: not tried again.
  const broken = replay({ 'https://api.github.com/repos/JetBrains/example': { status: 500, body: { message: 'Server Error' } } });
  requested.length = 0;
  await assert.rejects(openGitHub('https://github.com/JetBrains/example', { fetch: (url, init) => (requested.push(url), broken(url, init)) }), {
    message: 'GitHub answered 500 for https://api.github.com/repos/JetBrains/example: Server Error',
  });
  assert.equal(requested.length, 1);
});

test('an organization: the rate limit for one repository still stops the whole scan, which would only miss the rest', async () => {
  const recording = ownerRecording('Org', 'Organization', [{ total: 2, items: [['Org/a', 'SKILL.md'], ['Org/b', 'SKILL.md']] }], ['Org/b'], {});
  recording['https://api.github.com/repos/Org/a'] = { status: 403, body: { message: 'API rate limit exceeded for user ID 1.' } };
  const result = await atlas(['scan', 'https://github.com/Org'], { recording });
  assert.equal(result.code, 1);
  assert.equal(result.stderr, 'GitHub rate limit reached; try again in a minute');
});

test("an organization: a repository's warnings start with its name, and the scan goes on", async () => {
  const recording = ownerRecording('Org', 'Organization', [{ total: 2, items: [['Org/a', 'skills/broken/SKILL.md'], ['Org/a', 'skills/missing/SKILL.md']] }], ['Org/a'], {
    'Org/a:skills/broken/SKILL.md': '---\nname: [unclosed\n---\n',
  });
  recording[`https://raw.githubusercontent.com/Org/a/${OWNER_COMMIT}/skills/missing/SKILL.md`] = { status: 404, body: '404: Not Found' };
  const result = await atlas(['scan', 'https://github.com/Org'], { recording });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, ['Org · 1 repository · 1 skill', '', 'Org/a · 1 skill', 'broken', `  https://github.com/Org/a/blob/${OWNER_COMMIT}/skills/broken/SKILL.md`].join('\n'));
  const warnings = result.stderr.split('\n');
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /^warning: Org\/a: skills\/broken\/SKILL\.md: malformed front matter: .*; using the directory name$/);
  assert.equal(warnings[1], 'warning: Org/a: skills/missing/SKILL.md: listed, but not found at the scanned commit; skipped');
});

test('an organization: the rate limit with a token → try again later', async () => {
  const recording: Recording = {
    'https://api.github.com/users/JetBrains': { status: 200, body: { login: 'JetBrains', type: 'Organization' } },
    'https://api.github.com/search/code?q=filename:SKILL.md+org:JetBrains&per_page=100&page=1': { status: 403, body: { message: 'API rate limit exceeded for user ID 1.' } },
  };
  const result = await atlas(['scan', 'https://github.com/JetBrains'], { recording });
  assert.equal(result.code, 1);
  assert.equal(result.stderr, 'GitHub rate limit reached; try again in a minute');
});
