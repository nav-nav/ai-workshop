// Integration tests for the browser backend: the same scan, but returning structured results with
// SKILL.md bodies. Every spec case in spec/web.md and spec/analysis.md that applies to the web view.
import assert from 'node:assert/strict';
import { get, type Server } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createBrowserBackend } from '../src/browser.ts';
import { browserCommand, createWebServer } from '../src/serve.ts';
import { replay, type Recording } from '../src/core/replay.ts';
import { recorded, EXAMPLE_COMMIT } from './helpers.ts';

function backend(recording: Recording) {
  return createBrowserBackend({ fetch: replay(recording) });
}

const SKILL_CONTENT = '---\nname: commits\ndescription: Write commit messages the way this repository does. Use for every commit.\n---\n# Commits\nBody here.';

function exampleRecording(skillBody = SKILL_CONTENT): Recording {
  return {
    'https://api.github.com/repos/JetBrains/example': { status: 200, body: { full_name: 'JetBrains/example', default_branch: 'main' } },
    'https://api.github.com/repos/JetBrains/example/commits/main': { status: 200, body: { sha: EXAMPLE_COMMIT } },
    [`https://api.github.com/repos/JetBrains/example/git/trees/${EXAMPLE_COMMIT}?recursive=1`]: {
      status: 200,
      body: { truncated: false, tree: [
        { path: '.claude/skills/commits/SKILL.md', mode: '100644', type: 'blob', sha: 'bbb' },
        { path: 'README.md', mode: '100644', type: 'blob', sha: 'ccc' },
      ] },
    },
    [`https://raw.githubusercontent.com/JetBrains/example/${EXAMPLE_COMMIT}/.claude/skills/commits/SKILL.md`]: {
      status: 200,
      body: skillBody,
    },
  };
}

const EXAMPLE = exampleRecording();

// --- scan: structured results ---

test('scan returns structured result with repository, skills and body', async () => {
  const result = await backend(EXAMPLE).scan('https://github.com/JetBrains/example');
  assert.equal(result.repository.id, 'JetBrains/example');
  assert.equal(result.repository.url, 'https://github.com/JetBrains/example');
  assert.equal(result.skills.length, 1);
  const skill = result.skills[0];
  assert.equal(skill.name, 'commits');
  assert.equal(skill.description, 'Write commit messages the way this repository does. Use for every commit.');
  assert.equal(skill.link, `https://github.com/JetBrains/example/blob/${EXAMPLE_COMMIT}/.claude/skills/commits/SKILL.md`);
  assert.equal(skill.path, '.claude/skills/commits/SKILL.md');
  assert.deepEqual(skill.copies, []);
  assert.equal(skill.body, '# Commits\nBody here.');
});

test('scan returns the scanned commit in the repository', async () => {
  const result = await backend(EXAMPLE).scan('https://github.com/JetBrains/example');
  assert.equal(result.repository.commit, EXAMPLE_COMMIT);
});

test('scan returns empty skills for a repository with no SKILL.md', async () => {
  const result = await backend(recorded('JetBrains/android')).scan('https://github.com/JetBrains/android');
  assert.equal(result.repository.id, 'JetBrains/android');
  assert.equal(result.skills.length, 0);
});

test('scan returns all skills for JetBrains/koog sorted by name', async () => {
  const result = await backend(recorded('JetBrains/koog')).scan('https://github.com/JetBrains/koog');
  assert.equal(result.repository.id, 'JetBrains/koog');
  assert.equal(result.skills.length, 4);
  const names = result.skills.map((s) => s.name);
  assert.deepEqual(names, [...names].sort(), 'sorted by name');
  for (const skill of result.skills) {
    assert.ok(skill.link.includes(result.repository.commit), 'link pins the commit');
  }
});

test('scan returns all 43 skills for JetBrains/MPS through the tree', async () => {
  const result = await backend(recorded('JetBrains/MPS')).scan('https://github.com/JetBrains/MPS');
  assert.equal(result.repository.id, 'JetBrains/MPS');
  assert.equal(result.skills.length, 43);
  for (const skill of result.skills) {
    assert.ok(skill.name, `skill has a name`);
    assert.ok(skill.link, `${skill.name} has a link`);
    assert.ok(skill.path, `${skill.name} has a path`);
    assert.ok(skill.copies.includes(`.claude/skills/${skill.name}/SKILL.md`), `${skill.name} has .claude copy`);
  }
});

// --- scan: error handling ---

test('scan propagates errors for invalid URLs', async () => {
  const b = backend({});
  await assert.rejects(b.scan('not-a-url'), /Not a GitHub repository URL/);
});

test('scan propagates 404 for a missing repository', async () => {
  const notFound: Recording = {
    'https://api.github.com/repos/JetBrains/no-such-repo': { status: 404, body: { message: 'Not Found' } },
  };
  await assert.rejects(backend(notFound).scan('https://github.com/JetBrains/no-such-repo'), /Repository not found/);
});

test('scan propagates rate limit errors', async () => {
  const limited: Recording = {
    'https://api.github.com/repos/JetBrains/MPS': {
      status: 403,
      body: { message: 'API rate limit exceeded for 192.0.2.1.' },
    },
  };
  await assert.rejects(backend(limited).scan('https://github.com/JetBrains/MPS'), /rate limit/);
});

// --- scan: copies and warnings ---

test('scan includes copies from the skill roots', async () => {
  const result = await backend(recorded('JetBrains/MPS')).scan('https://github.com/JetBrains/MPS');
  for (const skill of result.skills) {
    assert.deepEqual(skill.copies, [`.claude/skills/${skill.name}/SKILL.md`],
      `${skill.name}: tree mode finds only skill-root copies`);
  }
});

test('scan includes warnings for truncated trees', async () => {
  const result = await backend(recorded('JetBrains/MPS')).scan('https://github.com/JetBrains/MPS');
  assert.ok(result.warnings.length > 0, 'MPS tree is too large, so there is a warning');
  assert.ok(result.warnings[0].includes('too large'), 'warning mentions the tree is too large');
});

test('scan returns no warnings for a small repository', async () => {
  const result = await backend(EXAMPLE).scan('https://github.com/JetBrains/example');
  assert.equal(result.warnings.length, 0);
});

// --- scan: SKILL.md body parsing ---

test('scan separates body from front matter correctly', async () => {
  const content = '---\nname: test\ndescription: A test skill.\n---\n\n# Heading\n\nParagraph one.\n\nParagraph two.';
  const rec = exampleRecording(content);
  const result = await backend(rec).scan('https://github.com/JetBrains/example');
  assert.equal(result.skills[0].body, '# Heading\n\nParagraph one.\n\nParagraph two.');
});

test('scan returns empty body when SKILL.md has only front matter', async () => {
  const content = '---\nname: minimal\ndescription: Nothing else.\n---\n';
  const rec = exampleRecording(content);
  const result = await backend(rec).scan('https://github.com/JetBrains/example');
  assert.equal(result.skills[0].body, '');
});

test('scan handles malformed front matter: name falls back to directory, body is preserved', async () => {
  const content = '---\nbad: yaml: here: broken\n---\n# Still a body';
  const rec = exampleRecording(content);
  const result = await backend(rec).scan('https://github.com/JetBrains/example');
  assert.equal(result.skills[0].name, 'commits');
  assert.equal(result.skills[0].description, '');
  assert.equal(result.skills[0].body, '# Still a body');
});

test('scan handles no front matter: body is the whole file', async () => {
  const content = '# Just markdown\nNo front matter at all.';
  const rec = exampleRecording(content);
  const result = await backend(rec).scan('https://github.com/JetBrains/example');
  assert.equal(result.skills[0].name, 'commits');
  assert.equal(result.skills[0].body, '# Just markdown\nNo front matter at all.');
});

// --- run: text-mode CLI through the browser backend ---

test('run returns formatted text output for a scan command', async () => {
  const output = await backend(EXAMPLE).run('scan https://github.com/JetBrains/example');
  assert.ok(output.includes('JetBrains/example'));
  assert.ok(output.includes('1 skill'));
  assert.ok(output.includes('commits'));
});

test('run handles the leading $ and skill-atlas prefix', async () => {
  const output = await backend(EXAMPLE).run('$ skill-atlas scan https://github.com/JetBrains/example');
  assert.ok(output.includes('JetBrains/example'));
});

test('run returns help for no arguments', async () => {
  const output = await backend(EXAMPLE).run('');
  assert.ok(output.includes('Usage:'));
});

test('run catches errors and returns them as text', async () => {
  const failing: Recording = {};
  const output = await backend(failing).run('scan https://github.com/JetBrains/broken');
  assert.ok(output.includes('Cannot reach GitHub'), 'should contain the error message');
});

// --- serve: static file server ---

const WEB = fileURLToPath(new URL('../web', import.meta.url));
function startServer(): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const server = createWebServer();
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: typeof addr === 'object' && addr ? addr.port : 0 });
    });
  });
}

/** A request with the path sent as is: fetch would normalize the `..` away. */
function rawGet(port: number, path: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    get({ host: '127.0.0.1', port, path }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    }).on('error', reject);
  });
}

test('serve: / returns index.html with correct content type', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());
  const res = await fetch(`http://localhost:${port}/`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'text/html');
  const body = await res.text();
  assert.ok(body.includes('<title>Skill Atlas</title>'));
  assert.ok(body.includes('id="scan-form"'));
  assert.ok(body.includes('id="repo-url"'));
});

test('serve: /web.js returns the bundled JavaScript', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());
  const res = await fetch(`http://localhost:${port}/web.js`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/javascript');
  const body = await res.text();
  assert.ok(body.includes('openGitHub') || body.includes('createBrowserBackend') || body.includes('AtlasError'));
});

test('serve: unknown path returns 404', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());
  const res = await fetch(`http://localhost:${port}/no-such-file`);
  assert.equal(res.status, 404);
  const body = await res.text();
  assert.equal(body, 'Not found');
});

for (const path of ['/../package.json', '/%2e%2e/package.json', '/..%2fpackage.json', '/../../../../etc/hostname']) {
  test(`serve: path traversal ${path} returns 404`, async (t) => {
    const { server, port } = await startServer();
    t.after(() => server.close());
    const res = await rawGet(port, path);
    assert.equal(res.status, 404);
    assert.equal(res.body, 'Not found');
  });
}

test('index.html has the input field, scan button, and result container', async () => {
  const html = await readFile(join(WEB, 'index.html'), 'utf8');
  assert.ok(html.includes('id="repo-url"'), 'has the repository URL input');
  assert.ok(html.includes('type="submit"'), 'has a submit button');
  assert.ok(html.includes('id="results"'), 'has a results container');
  assert.ok(html.includes('placeholder='), 'input has a placeholder');
});

// --- IntelliJ IDEA run configuration ---

test('the "Web UI" IDEA run configuration runs an npm script that builds and serves', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const xml = await readFile(join(root, '.run', 'Web UI.run.xml'), 'utf8');
  assert.match(xml, /name="Web UI" type="js\.build_tools\.npm"/);
  assert.match(xml, /<package-json value="\$PROJECT_DIR\$\/package\.json" \/>/);
  const script = /<script value="([^"]+)" \/>/.exec(xml)?.[1];
  assert.equal(script, 'serve');
  assert.match(xml, /<env name="OPEN" value="1" \/>/);
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  assert.match(pkg.scripts[script], /build:web.*serve\.ts/);
});

test('serve: OPEN opens the page with the platform\'s browser command', () => {
  const url = 'http://localhost:3000';
  assert.deepEqual(browserCommand(url, 'darwin'), ['open', [url]]);
  assert.deepEqual(browserCommand(url, 'linux'), ['xdg-open', [url]]);
  assert.deepEqual(browserCommand(url, 'win32'), ['cmd', ['/c', 'start', '', url]]);
});

test('serve: `node src/serve.ts` keeps serving until it is stopped', async (t) => {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/serve.ts', import.meta.url))], {
    env: { ...process.env, PORT: '0', OPEN: '' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => child.kill());
  const url = await new Promise<string>((resolve, reject) => {
    child.on('exit', (code) => reject(new Error(`serve exited with ${code} before listening`)));
    child.stdout.setEncoding('utf8').on('data', (text: string) => {
      const match = /http:\/\/localhost:\d+/.exec(text);
      if (match) resolve(match[0]);
    });
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(child.exitCode, null, 'still running');
  const status = await new Promise<number | undefined>((resolve, reject) =>
    get(url, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject));
  assert.equal(status, 200);
});
