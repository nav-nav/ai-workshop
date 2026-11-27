// Integration tests for the browser backend: the same scan, but returning structured results with
// SKILL.md bodies. Every spec case in spec/web.md and spec/analysis.md that applies to the web view.
import assert from 'node:assert/strict';
import { get, type Server } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createContext, Script } from 'node:vm';
import { createBrowserBackend, type WebOwnerResult, type WebScanResult } from '../src/browser.ts';
import { browserCommand, createWebServer, loadEnvFile } from '../src/serve.ts';
import type { Fetch } from '../src/core/github.ts';
import { replay, type Recording } from '../src/core/replay.ts';
import { atlas, privately, recorded, EXAMPLE_COMMIT } from './helpers.ts';

/** The browser backend without the server, on a repository: `scan` gives one repository's result. */
function backend(recording: Recording) {
  const browser = createBrowserBackend({ fetch: replay(recording) });
  return {
    ...browser,
    async scan(url: string): Promise<WebScanResult> {
      const result = await browser.scan(url);
      assert.ok(!('owner' in result), `${url}: a repository's result`);
      return result;
    },
  };
}

/**
 * The browser backend as `npm run serve` with GITHUB_TOKEN serves it, without the server: its
 * GitHub requests answered from the recording. `scan` gives an owner's result.
 */
function ownerBackend(recording: Recording) {
  const browser = createBrowserBackend({ fetch: withServerToken(recording) });
  return {
    ...browser,
    async scan(url: string): Promise<WebOwnerResult> {
      const result = await browser.scan(url);
      assert.ok('owner' in result, `${url}: an owner's result`);
      return result;
    },
  };
}

/** What the page's fetch gets from a server that has a token, with GitHub answering from the recording. */
function withServerToken(recording: Recording): Fetch {
  const github = replay(recording);
  return async (url, init) => {
    if (url === '/api/config') return new Response(JSON.stringify({ token: true }));
    const target = new URL(url, 'http://localhost').searchParams.get('url');
    assert.ok(url.startsWith('/api/github?') && target, `through the server: ${url}`);
    return github(target, init);
  };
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

test('scan of a repository URL copied from the browser (/tree/<branch>, #readme, /pulls) is the repository\'s (issue #39)', async () => {
  const plain = await backend(recorded('JetBrains/koog')).scan('https://github.com/JetBrains/koog');
  for (const url of ['https://github.com/JetBrains/koog/tree/develop', 'https://github.com/JetBrains/koog#readme', 'https://github.com/JetBrains/koog/pulls']) {
    assert.deepEqual(await backend(recorded('JetBrains/koog')).scan(url), plain, url);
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
function startServer(options: Parameters<typeof createWebServer>[0] = {}): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const server = createWebServer(options);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: typeof addr === 'object' && addr ? addr.port : 0 });
    });
  });
}

/** A request with the path sent as is: fetch would normalize the `..` away. */
function rawGet(port: number, path: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    get({ host: '127.0.0.1', port, path, headers }, (res) => {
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

// --- the page: web/web.js in web/index.html, on a minimal DOM ---

/** An element with just what src/web.ts touches. */
class FakeElement {
  tagName: string;
  type = '';
  className = '';
  value = '';
  hidden = false;
  dataset: Record<string, string> = {};
  children: FakeElement[] = [];
  listeners: Record<string, (event: { preventDefault(): void }) => unknown> = {};
  #text = '';
  #html = '';
  constructor(tagName = 'div') { this.tagName = tagName.toUpperCase(); }
  get textContent() { return this.#text + this.children.map((child) => child.textContent).join(''); }
  set textContent(text: string) { this.#text = String(text); this.#html = this.#text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); this.children = []; }
  get innerHTML() { return this.#html; }
  set innerHTML(html: string) { this.#html = String(html); this.#text = this.#html.replace(/<[^>]*>/g, ''); this.children = []; }
  appendChild(child: FakeElement) { this.children.push(child); return child; }
  addEventListener(type: string, listener: (event: { preventDefault(): void }) => unknown) { this.listeners[type] = listener; }
  querySelector(selector: string): FakeElement | null {
    const all = this.querySelectorAll(selector);
    return all.length > 0 ? all[0] : null;
  }
  querySelectorAll(selector: string): FakeElement[] {
    const matches: FakeElement[] = [];
    const classes = selector.split('.').filter(Boolean);
    assert.ok(classes.length > 0, 'a class selector');
    const visit = (el: FakeElement) => {
      const elClasses = el.className.split(' ');
      if (classes.every((cls) => elClasses.includes(cls))) matches.push(el);
      for (const child of el.children) visit(child);
    };
    for (const child of this.children) visit(child);
    return matches;
  }
}

/**
 * Loads web/web.js the way web/index.html does, into a window-like global. As in a browser,
 * the global has the legacy `window.status`, which turns whatever is assigned to it into a string.
 */
async function openPage(fetch: typeof globalThis.fetch) {
  const html = await readFile(join(WEB, 'index.html'), 'utf8');
  const tag = /<script\b([^>]*)\bsrc="web\.js"[^>]*>/.exec(html);
  assert.ok(tag, 'index.html loads web.js');
  const isModule = /\btype="module"/.test(tag[1]);
  const code = await readFile(join(WEB, 'web.js'), 'utf8');
  assert.doesNotMatch(code, /^\s*(import|export)\b/m, 'the bundle is self-contained');

  const elements: Record<string, FakeElement> = {};
  for (const id of ['scan-form', 'repo-url', 'filter', 'status', 'results', 'detail-panel']) {
    const element = new FakeElement();
    // As in a browser, an element starts as index.html declares it: the `hidden` attribute hides it.
    const tag = new RegExp(`<[a-z]+\\b[^>]*\\bid="${id}"[^>]*>`).exec(html);
    assert.ok(tag, `index.html has #${id}`);
    element.hidden = /\shidden(\s|=|\/?>)/.test(tag[0]);
    elements[id] = element;
  }
  const window: Record<string, unknown> = {
    fetch,
    TextDecoder,
    document: { getElementById: (id: string) => elements[id] ?? null, createElement: (tag: string) => new FakeElement(tag) },
  };
  let windowStatus = '';
  Object.defineProperty(window, 'status', { get: () => windowStatus, set: (value) => { windowStatus = String(value); } });
  const context = createContext(window);
  // A module has its own scope, and is strict; a classic script's top-level `var`s are the window's.
  new Script(isModule ? `"use strict"; (() => {\n${code}\n})();` : code).runInContext(context);

  return {
    status: elements.status,
    results: elements.results,
    filter: elements.filter,
    detail: elements['detail-panel'],
    /** Types the URL and presses Scan; resolves once the page has handled it. */
    async scan(url: string, whileScanning?: () => void) {
      elements['repo-url'].value = url;
      const submit = elements['scan-form'].listeners.submit;
      assert.ok(submit, 'the form listens for submit');
      const handled = submit({ preventDefault() {} });
      whileScanning?.();
      await handled;
    },
    /** Types the URL and presses Scan, without waiting: resolves once the page has handled it. */
    press(url: string): Promise<unknown> {
      elements['repo-url'].value = url;
      const submit = elements['scan-form'].listeners.submit;
      assert.ok(submit, 'the form listens for submit');
      return Promise.resolve(submit({ preventDefault() {} }));
    },
    /** Types into the filter input and fires the input event. */
    type(text: string) {
      elements.filter.value = text;
      const handler = elements.filter.listeners.input;
      assert.ok(handler, 'the filter listens for input');
      handler({ preventDefault() {} });
    },
    /** Clicks a skill card by its index among all rendered cards. */
    select(index: number) {
      const cards = elements.results.querySelectorAll('.skill-card');
      assert.ok(index < cards.length, `card index ${index} is within ${cards.length} cards`);
      const handler = cards[index].listeners.click;
      assert.ok(handler, 'the card listens for click');
      handler({ preventDefault() {} });
    },
  };
}

test('index.html loads web.js as a module, as esbuild bundles it (--format=esm)', async () => {
  const html = await readFile(join(WEB, 'index.html'), 'utf8');
  assert.match(html, /<script type="module" src="web\.js"><\/script>/);
  const pkg = JSON.parse(await readFile(join(fileURLToPath(new URL('..', import.meta.url)), 'package.json'), 'utf8'));
  assert.match(pkg.scripts['build:web'], /--format=esm/);
});

const LIMITED: Recording = {
  'https://api.github.com/repos/JetBrains/kotlin': { status: 403, body: { message: 'API rate limit exceeded for 192.0.2.1.' } },
};

test('page: pressing Scan shows "Scanning…", then the error GitHub gave (issue #5)', async () => {
  const page = await openPage(replay(LIMITED) as typeof fetch);
  await page.scan('https://github.com/JetBrains/kotlin', () => {
    assert.equal(page.status.textContent, 'Scanning…');
    assert.equal(page.status.className, 'status loading');
  });
  assert.equal(page.status.textContent, WEB_RATE_LIMIT);
  assert.equal(page.status.className, 'status error');
});

test('page: pressing Scan shows the repository and its skills', async () => {
  const page = await openPage(replay(EXAMPLE) as typeof fetch);
  await page.scan('https://github.com/JetBrains/example');
  assert.equal(page.status.textContent, '');
  assert.equal(page.status.className, 'status');
  assert.match(page.results.textContent, /JetBrains\/example/);
  assert.match(page.results.textContent, /1 skill/);
  assert.match(page.results.textContent, /commits — Write commit messages/);
});

// --- filter ---

function multiSkillRecording(): Recording {
  return {
    'https://api.github.com/repos/JetBrains/multi': { status: 200, body: { full_name: 'JetBrains/multi', default_branch: 'main' } },
    'https://api.github.com/repos/JetBrains/multi/commits/main': { status: 200, body: { sha: EXAMPLE_COMMIT } },
    [`https://api.github.com/repos/JetBrains/multi/git/trees/${EXAMPLE_COMMIT}?recursive=1`]: {
      status: 200,
      body: { truncated: false, tree: [
        { path: '.claude/skills/commits/SKILL.md', mode: '100644', type: 'blob', sha: 'aaa' },
        { path: '.claude/skills/deploy/SKILL.md', mode: '100644', type: 'blob', sha: 'bbb' },
        { path: '.claude/skills/testing/SKILL.md', mode: '100644', type: 'blob', sha: 'ccc' },
      ] },
    },
    [`https://raw.githubusercontent.com/JetBrains/multi/${EXAMPLE_COMMIT}/.claude/skills/commits/SKILL.md`]: {
      status: 200, body: '---\nname: commits\ndescription: Write commit messages.\n---\n# Commits',
    },
    [`https://raw.githubusercontent.com/JetBrains/multi/${EXAMPLE_COMMIT}/.claude/skills/deploy/SKILL.md`]: {
      status: 200, body: '---\nname: deploy\ndescription: Deploy the application to production.\n---\n# Deploy',
    },
    [`https://raw.githubusercontent.com/JetBrains/multi/${EXAMPLE_COMMIT}/.claude/skills/testing/SKILL.md`]: {
      status: 200, body: '---\nname: testing\ndescription: Run and write tests.\n---\n# Testing',
    },
  };
}

test('index.html has the filter input', async () => {
  const html = await readFile(join(WEB, 'index.html'), 'utf8');
  assert.ok(html.includes('id="filter"'), 'has the filter input');
  assert.ok(html.includes('placeholder="Filter skills'), 'filter has a placeholder');
});

test('page: filter is hidden before scan', async () => {
  const page = await openPage(replay(EXAMPLE) as typeof fetch);
  assert.equal(page.filter.hidden, true, 'the filter starts hidden, before any scan');
  assert.equal(page.results.hidden, false, 'the results container starts visible');
});

test('page: filter is shown after a scan with skills', async () => {
  const page = await openPage(replay(multiSkillRecording()) as typeof fetch);
  await page.scan('https://github.com/JetBrains/multi');
  assert.equal(page.filter.hidden, false, 'filter is visible after scan');
});

test('page: filter is hidden after a scan with no skills', async () => {
  const page = await openPage(replay(recorded('JetBrains/android')) as typeof fetch);
  await page.scan('https://github.com/JetBrains/android');
  assert.equal(page.filter.hidden, true, 'filter stays hidden when no skills');
});

test('page: typing in filter hides non-matching skills', async () => {
  const page = await openPage(replay(multiSkillRecording()) as typeof fetch);
  await page.scan('https://github.com/JetBrains/multi');
  const cards = page.results.querySelectorAll('.skill-card');
  assert.equal(cards.length, 3, 'three skill cards rendered');

  page.type('deploy');
  assert.equal(cards[0].hidden, true, 'commits card is hidden');
  assert.equal(cards[1].hidden, false, 'deploy card is visible');
  assert.equal(cards[2].hidden, true, 'testing card is hidden');
});

test('page: filter is case-insensitive', async () => {
  const page = await openPage(replay(multiSkillRecording()) as typeof fetch);
  await page.scan('https://github.com/JetBrains/multi');
  const cards = page.results.querySelectorAll('.skill-card');

  page.type('DEPLOY');
  assert.equal(cards[1].hidden, false, 'deploy card matches uppercase query');
  assert.equal(cards[0].hidden, true);
});

test('page: clearing filter shows all skills again', async () => {
  const page = await openPage(replay(multiSkillRecording()) as typeof fetch);
  await page.scan('https://github.com/JetBrains/multi');
  const cards = page.results.querySelectorAll('.skill-card');

  page.type('deploy');
  assert.equal(cards[0].hidden, true);

  page.type('');
  for (const card of cards) {
    assert.equal(card.hidden, false, 'all cards visible after clearing filter');
  }
});

test('page: filter matches on description', async () => {
  const page = await openPage(replay(multiSkillRecording()) as typeof fetch);
  await page.scan('https://github.com/JetBrains/multi');
  const cards = page.results.querySelectorAll('.skill-card');

  page.type('production');
  assert.equal(cards[0].hidden, true, 'commits hidden');
  assert.equal(cards[1].hidden, false, 'deploy matches via description');
  assert.equal(cards[2].hidden, true, 'testing hidden');
});

test('page: filter is reset on new scan', async () => {
  const rec = multiSkillRecording();
  const page = await openPage(replay(rec) as typeof fetch);
  await page.scan('https://github.com/JetBrains/multi');
  page.type('deploy');
  assert.equal(page.filter.value, 'deploy');

  await page.scan('https://github.com/JetBrains/multi');
  assert.equal(page.filter.value, '', 'filter value is cleared on new scan');
});

// --- skill detail panel: clicking a skill on the right shows its details on the left ---

test('index.html has the detail panel', async () => {
  const html = await readFile(join(WEB, 'index.html'), 'utf8');
  assert.ok(html.includes('id="detail-panel"'), 'has the detail panel');
});

test('page: detail panel is hidden before scan', async () => {
  const page = await openPage(replay(EXAMPLE) as typeof fetch);
  assert.equal(page.detail.hidden, true, 'the detail panel starts hidden');
});

test('page: detail panel is hidden after scan, before clicking a skill', async () => {
  const page = await openPage(replay(multiSkillRecording()) as typeof fetch);
  await page.scan('https://github.com/JetBrains/multi');
  assert.equal(page.detail.hidden, true, 'detail panel stays hidden until a skill is clicked');
});

test('page: clicking a skill shows its details in the detail panel', async () => {
  const page = await openPage(replay(EXAMPLE) as typeof fetch);
  await page.scan('https://github.com/JetBrains/example');
  page.select(0);
  assert.equal(page.detail.hidden, false, 'detail panel is shown after clicking');
  assert.match(page.detail.textContent, /commits/, 'shows the skill name');
  assert.match(page.detail.textContent, /Write commit messages/, 'shows the description');
  assert.match(page.detail.textContent, /\.claude\/skills\/commits\/SKILL\.md/, 'shows the path');
  assert.match(page.detail.textContent, /Body here\./, 'shows the body');
});

test('page: clicking a different skill replaces the detail panel content', async () => {
  const page = await openPage(replay(multiSkillRecording()) as typeof fetch);
  await page.scan('https://github.com/JetBrains/multi');
  page.select(0);
  assert.match(page.detail.textContent, /commits/);
  page.select(1);
  assert.match(page.detail.textContent, /deploy/);
  assert.doesNotMatch(page.detail.textContent, /# Commits/);
});

test('page: clicking a skill highlights it as selected', async () => {
  const page = await openPage(replay(multiSkillRecording()) as typeof fetch);
  await page.scan('https://github.com/JetBrains/multi');
  const cards = page.results.querySelectorAll('.skill-card');
  page.select(0);
  assert.ok(cards[0].className.includes('selected'), 'first card is selected');
  page.select(1);
  assert.ok(!cards[0].className.includes('selected'), 'first card is deselected');
  assert.ok(cards[1].className.includes('selected'), 'second card is selected');
});

test('page: each skill card is a button, so the keyboard can reach and activate it', async () => {
  const page = await openPage(replay(multiSkillRecording()) as typeof fetch);
  await page.scan('https://github.com/JetBrains/multi');
  const cards = page.results.querySelectorAll('.skill-card');
  assert.ok(cards.length > 0, 'there are cards');
  for (const card of cards) {
    // A browser focuses a <button> with Tab and fires its click listener on Enter and Space.
    assert.equal(card.tagName, 'BUTTON', 'the card is a button');
    assert.equal(card.type, 'button', 'the button submits nothing');
  }
});

test('index.html keeps the skill list on the right while the detail panel is hidden', async () => {
  const html = await readFile(join(WEB, 'index.html'), 'utf8');
  const list = /\.skill-list\s*\{([^}]*)\}/.exec(html);
  assert.ok(list, 'has a .skill-list rule');
  // The panel comes first in the flex row; when hidden, only the auto margin keeps the list right.
  assert.ok(html.indexOf('id="detail-panel"') < html.indexOf('class="skill-list"'), 'the panel is left of the list');
  assert.match(list[1], /margin-left:\s*auto/, 'the list is pushed to the right edge');
});

test('index.html keeps a filtered-out card hidden, though cards are display: block', async () => {
  const html = await readFile(join(WEB, 'index.html'), 'utf8');
  assert.match(html, /\.skill-card\[hidden\]\s*\{\s*display:\s*none;?\s*\}/);
});

test('page: detail panel is cleared on new scan', async () => {
  const rec = multiSkillRecording();
  const page = await openPage(replay(rec) as typeof fetch);
  await page.scan('https://github.com/JetBrains/multi');
  page.select(0);
  assert.equal(page.detail.hidden, false);
  await page.scan('https://github.com/JetBrains/multi');
  assert.equal(page.detail.hidden, true, 'detail panel is hidden after a new scan');
});

// --- overlapping scans: only the last one pressed is shown (issue #35) ---

/**
 * GitHub answering from the recordings, but holding back every request for `id` until `release()`:
 * a slow scan, such as JetBrains/kotlin, that a newer scan overtakes.
 */
function slow(recording: Recording, id: string) {
  const answer = replay(recording);
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  const fetch = (async (url: string, init?: RequestInit) => {
    if (String(url).includes(`/${id}/`) || String(url).endsWith(`/${id}`)) await released;
    return answer(String(url), init as Parameters<Fetch>[1]);
  }) as typeof globalThis.fetch;
  return { fetch, release };
}

/** The repository headers and the number of skill cards on the page. */
function shown(page: Awaited<ReturnType<typeof openPage>>) {
  return {
    headers: page.results.querySelectorAll('.repo-header').map((header) => header.textContent.replace(/\s+/g, ' ').trim()),
    cards: page.results.querySelectorAll('.skill-card').length,
  };
}

const KOOG_AND_MPS: Recording = { ...recorded('JetBrains/koog'), ...recorded('JetBrains/MPS') };

test('page: Scan pressed twice for the same repository (a double-click) lists it once (issue #35)', async () => {
  const page = await openPage(replay(KOOG_AND_MPS) as typeof fetch);
  const first = page.press('https://github.com/JetBrains/koog');
  const second = page.press('https://github.com/JetBrains/koog');
  await Promise.all([first, second]);
  assert.deepEqual(shown(page), { headers: ['JetBrains/koog 4 skills'], cards: 4 });
  assert.equal(page.status.textContent, '');
});

test('page: a scan that answers after a newer one is dropped, not added to the list (issue #35)', async () => {
  const github = slow(KOOG_AND_MPS, 'JetBrains/MPS');
  const page = await openPage(github.fetch);
  const mps = page.press('https://github.com/JetBrains/MPS');
  await page.press('https://github.com/JetBrains/koog');
  assert.deepEqual(shown(page), { headers: ['JetBrains/koog 4 skills'], cards: 4 });
  github.release();
  await mps;
  assert.deepEqual(shown(page), { headers: ['JetBrains/koog 4 skills'], cards: 4 }, 'MPS answered late: still only koog');
  assert.equal(page.filter.hidden, false, 'the filter of koog\'s skills stays');
});

test('page: a newer scan still shows "Scanning…" when an older one answers first (issue #35)', async () => {
  const github = slow(KOOG_AND_MPS, 'JetBrains/koog');
  const page = await openPage(github.fetch);
  const mps = page.press('https://github.com/JetBrains/MPS');
  const koog = page.press('https://github.com/JetBrains/koog');
  await mps;
  assert.equal(page.status.textContent, 'Scanning…', 'koog has not answered yet');
  assert.deepEqual(shown(page), { headers: [], cards: 0 }, 'MPS answered, but koog was pressed after it');
  github.release();
  await koog;
  assert.deepEqual(shown(page), { headers: ['JetBrains/koog 4 skills'], cards: 4 });
});

test('page: a slow scan that answers after an invalid address leaves only the error (issue #35)', async () => {
  const github = slow(KOOG_AND_MPS, 'JetBrains/MPS');
  const page = await openPage(github.fetch);
  const mps = page.press('https://github.com/JetBrains/MPS');
  await page.press('not a url');
  assert.equal(page.status.textContent, 'Not a GitHub repository URL: not a url');
  github.release();
  await mps;
  assert.equal(page.status.textContent, 'Not a GitHub repository URL: not a url', 'the error stays');
  assert.equal(page.status.className, 'status error');
  assert.deepEqual(shown(page), { headers: [], cards: 0 }, 'no MPS skills under the error');
  assert.equal(page.filter.hidden, true);
});

test('page: an earlier scan that fails late does not replace the newer scan\'s skills with its error (issue #35)', async () => {
  const github = slow({ ...KOOG_AND_MPS, ...LIMITED }, 'JetBrains/kotlin');
  const page = await openPage(github.fetch);
  const kotlin = page.press('https://github.com/JetBrains/kotlin');
  await page.press('https://github.com/JetBrains/koog');
  github.release();
  await kotlin;
  assert.equal(page.status.textContent, '');
  assert.equal(page.status.className, 'status');
  assert.deepEqual(shown(page), { headers: ['JetBrains/koog 4 skills'], cards: 4 });
});

// --- GITHUB_TOKEN: the server's token, used for the page's GitHub requests (issue #10) ---

/** What the page says when GitHub's rate limit is reached and the server has no token. */
const WEB_RATE_LIMIT = 'GitHub rate limit reached; set GITHUB_TOKEN in .env at the project root, then restart npm run serve';

/** JetBrains/example as GitHub answers it with a token: through code search, not the tree. */
const EXAMPLE_SEARCH: Recording = {
  'https://api.github.com/repos/JetBrains/example': EXAMPLE['https://api.github.com/repos/JetBrains/example'],
  'https://api.github.com/repos/JetBrains/example/commits/main': EXAMPLE['https://api.github.com/repos/JetBrains/example/commits/main'],
  'https://api.github.com/search/code?q=filename:SKILL.md+repo:JetBrains/example&per_page=100&page=1': {
    status: 200,
    body: { total_count: 1, items: [{ path: '.claude/skills/commits/SKILL.md' }] },
  },
  [`https://raw.githubusercontent.com/JetBrains/example/${EXAMPLE_COMMIT}/.claude/skills/commits/SKILL.md`]: {
    status: 200,
    body: SKILL_CONTENT,
  },
};

/** GitHub as the server sees it: answers from a recording, and keeps the Authorization each request carried. */
function github(recording: Recording) {
  const requests: { url: string; authorization?: string }[] = [];
  const answer = replay(recording);
  const fetch: Fetch = (url, init) => {
    requests.push({ url, authorization: init?.headers?.Authorization });
    return answer(url, init);
  };
  return { fetch, requests };
}

/** The page's fetch when the server served it: relative URLs go to that server. */
function servedFrom(port: number): typeof fetch {
  return ((url: string, init?: RequestInit) => fetch(new URL(url, `http://localhost:${port}`), init)) as typeof fetch;
}

test('page: with GITHUB_TOKEN set for the server, Scan reaches GitHub with the token, not the rate limit (issue #10)', async (t) => {
  const upstream = github(EXAMPLE_SEARCH);
  const { server, port } = await startServer({ token: 'secret-token', fetch: upstream.fetch });
  t.after(() => server.close());
  const page = await openPage(servedFrom(port));
  await page.scan('https://github.com/JetBrains/example');
  assert.equal(page.status.textContent, '');
  assert.match(page.results.textContent, /JetBrains\/example/);
  assert.match(page.results.textContent, /commits — Write commit messages/);
  const api = upstream.requests.filter((r) => r.url.startsWith('https://api.github.com/'));
  assert.ok(api.length >= 3, 'the API requests went through the server');
  for (const request of api) assert.equal(request.authorization, 'Bearer secret-token', request.url);
  assert.ok(upstream.requests.some((r) => r.url.includes('/search/code?')), 'with a token, skills are found through code search');
});

test('page: rate limit with the server\'s token → try again later, not "set GITHUB_TOKEN"', async (t) => {
  const { server, port } = await startServer({ token: 'secret-token', fetch: github(LIMITED).fetch });
  t.after(() => server.close());
  const page = await openPage(servedFrom(port));
  await page.scan('https://github.com/JetBrains/kotlin');
  assert.equal(page.status.textContent, 'GitHub rate limit reached; try again in a minute');
});

test('page: rate limit without a token → says where to set GITHUB_TOKEN: for the server', async (t) => {
  const upstream = github(LIMITED);
  const { server, port } = await startServer({ fetch: upstream.fetch });
  t.after(() => server.close());
  const page = await openPage(servedFrom(port));
  await page.scan('https://github.com/JetBrains/kotlin');
  assert.equal(page.status.textContent, WEB_RATE_LIMIT);
  assert.deepEqual(upstream.requests, [{ url: 'https://api.github.com/repos/JetBrains/kotlin', authorization: undefined }]);
});

test('serve: /api/config tells whether the server has a token, never the token', async (t) => {
  for (const token of ['secret-token', undefined]) {
    const { server, port } = await startServer({ token });
    t.after(() => server.close());
    const res = await fetch(`http://localhost:${port}/api/config`);
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.deepEqual(JSON.parse(body), { token: Boolean(token) });
    assert.doesNotMatch(body, /secret/);
  }
});

test('serve: /api/github sends the token to GitHub, raw files too, and reaches nothing but GitHub', async (t) => {
  const upstream = github(EXAMPLE_SEARCH);
  const { server, port } = await startServer({ token: 'secret-token', fetch: upstream.fetch });
  t.after(() => server.close());
  const proxy = (url: string) => rawGet(port, `/api/github?url=${encodeURIComponent(url)}`, { 'X-Skill-Atlas': '1' });

  const raw = `https://raw.githubusercontent.com/JetBrains/example/${EXAMPLE_COMMIT}/.claude/skills/commits/SKILL.md`;
  assert.deepEqual(await proxy(raw), { status: 200, body: SKILL_CONTENT });
  assert.deepEqual(upstream.requests, [{ url: raw, authorization: 'Bearer secret-token' }], 'a private repository\'s raw files need it (issue #33)');

  for (const url of ['https://example.com/', 'http://api.github.com/repos/JetBrains/example', 'https://api.github.com.example.com/x', 'not a url']) {
    assert.equal((await proxy(url)).status, 400, url);
  }
  assert.equal(upstream.requests.length, 1, 'nothing else was fetched');
});

test('serve: /api/github refuses requests another site could make (no X-Skill-Atlas header, or a foreign Host)', async (t) => {
  const upstream = github(EXAMPLE_SEARCH);
  const { server, port } = await startServer({ token: 'secret-token', fetch: upstream.fetch });
  t.after(() => server.close());
  const path = `/api/github?url=${encodeURIComponent('https://api.github.com/repos/JetBrains/example')}`;
  assert.equal((await rawGet(port, path)).status, 403, 'a cross-site GET carries no custom header');
  assert.equal((await rawGet(port, path, { 'X-Skill-Atlas': '1', Host: 'evil.example' })).status, 403, 'DNS rebinding');
  assert.equal(upstream.requests.length, 0);
  assert.equal((await rawGet(port, path, { 'X-Skill-Atlas': '1', Host: `127.0.0.1:${port}` })).status, 200);
});

test('browser backend: without the server (no /api/config), it asks GitHub directly, as before', async () => {
  const result = await backend(EXAMPLE).scan('https://github.com/JetBrains/example');
  assert.equal(result.skills.length, 1);
  await assert.rejects(backend(LIMITED).scan('https://github.com/JetBrains/kotlin'), { message: WEB_RATE_LIMIT });
});

// --- IntelliJ IDEA run configuration ---

test('the "Web UI" IDEA run configuration rebuilds before launch, then runs an npm script that builds and serves', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const xml = await readFile(join(root, '.run', 'Web UI.run.xml'), 'utf8');
  assert.match(xml, /name="Web UI" type="js\.build_tools\.npm"/);
  assert.match(xml, /<package-json value="\$PROJECT_DIR\$\/package\.json" \/>/);
  const script = /<scripts>\s*<script value="([^"]+)" \/>/.exec(xml)?.[1];
  assert.equal(script, 'serve');
  // Before launch: rebuild the bundle, so the page never runs a stale web/web.js.
  const beforeRun = /<option name="NpmBeforeRunTask" enabled="true">([\s\S]*?)<\/option>/.exec(xml)?.[1];
  assert.ok(beforeRun, 'an enabled npm "Before launch" task');
  assert.match(beforeRun, /<package-json value="\$PROJECT_DIR\$\/package\.json" \/>/);
  assert.match(beforeRun, /<script value="build:web" \/>/);
  assert.match(xml, /<env name="OPEN" value="1" \/>/);
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  assert.match(pkg.scripts[script], /build:web.*serve\.ts/);
});

/**
 * Runs the `node …` part of the `serve` npm script (the one the **Web UI** run configuration runs),
 * as npm would, from `cwd`, with `env` only: whether the server it starts has a GITHUB_TOKEN.
 */
async function serveScriptToken(t: import('node:test').TestContext, cwd: string, env: Record<string, string>) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const node = (pkg.scripts.serve as string).split('&&').map((part) => part.trim()).find((part) => part.startsWith('node '));
  assert.ok(node, `a node command in "serve": ${pkg.scripts.serve}`);
  const args = node.split(/\s+/).slice(1).map((arg) => (arg.endsWith('.ts') ? join(root, arg) : arg));
  const { PATH = '' } = process.env;
  const child = spawn(process.execPath, args, { cwd, env: { PATH, PORT: '0', ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill());
  const line = await new Promise<string>((resolve, reject) => {
    child.on('exit', (code) => reject(new Error(`serve exited with ${code} before listening`)));
    child.stdout.setEncoding('utf8').on('data', (text: string) => { if (text.includes('http://localhost:')) resolve(text); });
  });
  const url = /http:\/\/localhost:\d+/.exec(line)![0];
  const config = await new Promise<string>((resolve, reject) =>
    get(`${url}/api/config`, (res) => { let body = ''; res.setEncoding('utf8').on('data', (c) => (body += c)).on('end', () => resolve(body)); }).on('error', reject));
  return { line: line.trim(), config: JSON.parse(config) as { token: boolean } };
}

test('serve (issue #22): the "Web UI" run configuration\'s script reads GITHUB_TOKEN from a git-ignored .env', async (t) => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const xml = await readFile(join(root, '.run', 'Web UI.run.xml'), 'utf8');
  assert.doesNotMatch(xml, /GITHUB_TOKEN/, 'the shared run configuration holds no secret');
  assert.match(await readFile(join(root, '.gitignore'), 'utf8'), /^\.env$/m, '.env is never committed');

  const dir = await mkdtemp(join(tmpdir(), 'skill-atlas-env-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, '.env'), 'GITHUB_TOKEN=token-from-env-file\n');
  const fromFile = await serveScriptToken(t, dir, {});
  assert.deepEqual(fromFile.config, { token: true });
  assert.match(fromFile.line, /\(GitHub with GITHUB_TOKEN\)$/);
});

test('serve (issue #28): an empty GITHUB_TOKEN in the environment does not hide the one in .env', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'skill-atlas-env-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, '.env'), 'GITHUB_TOKEN=token-from-env-file\n');
  // `export GITHUB_TOKEN=` in a shell profile, the IDE's environment or an empty run configuration entry.
  const fromFile = await serveScriptToken(t, dir, { GITHUB_TOKEN: '' });
  assert.deepEqual(fromFile.config, { token: true });
  assert.match(fromFile.line, /\(GitHub with GITHUB_TOKEN\)$/);
});

test('serve (issue #28): a .env saved with a UTF-8 BOM is read', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'skill-atlas-env-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, '.env'), '\uFEFFGITHUB_TOKEN=token-from-env-file\n');
  assert.deepEqual((await serveScriptToken(t, dir, {})).config, { token: true });
});

test('serve (issue #28): without a token, the server says at startup where to set it', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'skill-atlas-env-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { line } = await serveScriptToken(t, dir, {});
  assert.match(line, /^Skill Atlas → http:\/\/localhost:\d+ \(no GITHUB_TOKEN: set it in \.env at the project root to scan organizations and users\)$/);
});

test('loadEnvFile (issue #28): fills unset and empty variables, keeps the environment\'s non-empty ones', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'skill-atlas-env-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, '.env');
  await writeFile(file, '\uFEFFGITHUB_TOKEN=from-file\nPORT=4000\nHOST="0.0.0.0"\n# a comment\n');
  const env: Record<string, string | undefined> = { GITHUB_TOKEN: '', PORT: '3000' };
  await loadEnvFile(file, env);
  assert.deepEqual(env, { GITHUB_TOKEN: 'from-file', PORT: '3000', HOST: '0.0.0.0' });

  const unchanged: Record<string, string | undefined> = { GITHUB_TOKEN: 'from-environment' };
  await loadEnvFile(join(dir, 'missing.env'), unchanged);
  assert.deepEqual(unchanged, { GITHUB_TOKEN: 'from-environment' }, 'no .env → nothing changes, no error');
});

test('serve (issue #22): without .env the script still starts, with the environment\'s GITHUB_TOKEN or none', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'skill-atlas-env-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.deepEqual((await serveScriptToken(t, dir, {})).config, { token: false });
  assert.deepEqual((await serveScriptToken(t, dir, { GITHUB_TOKEN: 'from-environment' })).config, { token: true });
});

test('serve: OPEN opens the page with the platform\'s browser command', () => {
  const url = 'http://localhost:3000';
  assert.deepEqual(browserCommand(url, 'darwin'), ['open', [url]]);
  assert.deepEqual(browserCommand(url, 'linux'), ['xdg-open', [url]]);
  assert.deepEqual(browserCommand(url, 'win32'), ['cmd', ['/c', 'start', '', url]]);
});

test('serve: `node src/serve.ts` keeps serving until it is stopped', async (t) => {
  // From an empty directory: serve.ts reads `.env` from its cwd and fills empty variables (OPEN: '') from it,
  // so run from the project root it would pick up the developer's own `.env` (OPEN, HOST, GITHUB_TOKEN).
  const dir = await mkdtemp(join(tmpdir(), 'skill-atlas-serve-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/serve.ts', import.meta.url))], {
    cwd: dir,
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

// --- an organization or a user (issue #17) ---

test('scan of an organization returns each repository with skills, as a repository scan does', async () => {
  const result = await ownerBackend(recorded('Kotlin')).scan('https://github.com/Kotlin');
  assert.deepEqual(result.owner, { login: 'Kotlin', type: 'Organization', url: 'https://github.com/Kotlin' });
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.repositories.map((r) => [r.repository.id, r.skills.length]), [
    ['Kotlin/dataframe', 1],
    ['Kotlin/kotlin-agent-skills', 10],
    ['Kotlin/kotlinx-rpc', 17],
    ['Kotlin/multik', 2],
  ]);
  const multik = result.repositories[3];
  assert.equal(multik.repository.commit, '3ad5efe5628a9c3767569f5da8e0ed711341182d');
  assert.equal(multik.skills[0].name, 'multik-docs');
  assert.equal(multik.skills[0].link, `https://github.com/Kotlin/multik/blob/${multik.repository.commit}/.claude/skills/multik-docs/SKILL.md`);
  assert.ok(multik.skills[0].body.length > 0, 'with its Markdown body');
});

test('run prints an organization as the CLI does', async () => {
  const output = await createBrowserBackend({ fetch: withServerToken(recorded('Kotlin')) }).run('scan https://github.com/Kotlin');
  assert.equal(output, (await atlas(['scan', 'https://github.com/Kotlin'], { recording: recorded('Kotlin') })).stdout);
});

test('page: an organization shows the owner, then each repository with its skills', async () => {
  const page = await openPage(withServerToken(recorded('Kotlin')) as typeof fetch);
  await page.scan('https://github.com/Kotlin');
  assert.equal(page.status.textContent, '');
  assert.equal(page.status.className, 'status');
  const [header] = page.results.children;
  assert.match(header.innerHTML, /<h2><a href="https:\/\/github\.com\/Kotlin"[^>]*>Kotlin<\/a><\/h2>/);
  assert.match(header.textContent, /4 repositories · 30 skills/);
  const groups = page.results.querySelectorAll('.repo-group');
  assert.deepEqual(groups.map((group) => /Kotlin\/[\w.-]+/.exec(group.children[0].textContent)?.[0]), [
    'Kotlin/dataframe', 'Kotlin/kotlin-agent-skills', 'Kotlin/kotlinx-rpc', 'Kotlin/multik',
  ]);
  assert.match(groups[3].children[0].innerHTML, /<h3><a href="https:\/\/github\.com\/Kotlin\/multik"/);
  assert.match(groups[3].children[0].textContent, /2 skills/);
  assert.deepEqual(groups.map((group) => group.querySelectorAll('.skill-card').length), [1, 10, 17, 2]);
  assert.equal(page.filter.hidden, false, 'the filter is shown');
});

test('page: the filter works across repositories, and hides a repository without a match', async () => {
  const page = await openPage(withServerToken(recorded('Kotlin')) as typeof fetch);
  await page.scan('https://github.com/Kotlin');
  const groups = page.results.querySelectorAll('.repo-group');
  const visible = () => page.results.querySelectorAll('.skill-card').filter((card) => !card.hidden).map((card) => card.dataset.name);

  page.type('KDOC');
  // update-doc and multik-docs mention KDoc in their descriptions only.
  assert.deepEqual(visible(), ['update-doc', 'multik-docs', 'multik-kdoc'], 'by name and description, case-insensitive, in any repository');
  assert.deepEqual(groups.map((group) => group.hidden), [true, true, false, false]);

  page.type('');
  assert.equal(visible().length, 30);
  assert.deepEqual(groups.map((group) => group.hidden), [false, false, false, false]);
});

test('page: an organization without skills → the empty message, and no filter', async () => {
  const recording: Recording = {
    'https://api.github.com/users/Empty': { status: 200, body: { login: 'Empty', type: 'Organization' } },
    'https://api.github.com/search/code?q=filename:SKILL.md+org:Empty&per_page=100&page=1': { status: 200, body: { total_count: 0, items: [] } },
  };
  const page = await openPage(withServerToken(recording) as typeof fetch);
  await page.scan('https://github.com/Empty');
  assert.match(page.results.textContent, /0 repositories · 0 skills/);
  assert.match(page.results.textContent, /No SKILL\.md files found in this organization's repositories\./);
  assert.equal(page.filter.hidden, true);
});

test('page: an organization without the server\'s GITHUB_TOKEN → says where to set it, and asks GitHub nothing', async (t) => {
  const upstream = github({});
  const { server, port } = await startServer({ fetch: upstream.fetch });
  t.after(() => server.close());
  const page = await openPage(servedFrom(port));
  await page.scan('https://github.com/JetBrains');
  assert.equal(page.status.textContent, 'Scanning every repository of https://github.com/JetBrains needs GitHub code search, which needs a token; set GITHUB_TOKEN in .env at the project root, then restart npm run serve');
  assert.equal(page.status.className, 'status error');
  assert.deepEqual(upstream.requests, []);
});

test('page: an organization\'s private repositories with the server\'s GITHUB_TOKEN → every skill, no "not found" warning (issue #33)', async (t) => {
  const upstream = github(recorded('Kotlin'));
  const { server, port } = await startServer({ token: 'secret-token', fetch: privately(upstream.fetch, ['Kotlin'], 'secret-token') });
  t.after(() => server.close());
  const page = await openPage(servedFrom(port));
  await page.scan('https://github.com/Kotlin');
  assert.equal(page.status.textContent, '');
  assert.match(page.results.textContent, /4 repositories · 30 skills/);
  assert.doesNotMatch(page.results.textContent, /not found at the scanned commit/);
  const raw = upstream.requests.filter((r) => r.url.startsWith('https://raw.githubusercontent.com/'));
  assert.equal(raw.length, 30);
  for (const request of raw) assert.equal(request.authorization, 'Bearer secret-token', request.url);
});

test('page: an organization with the server\'s GITHUB_TOKEN → through the server, with the token', async (t) => {
  const upstream = github(recorded('Kotlin'));
  const { server, port } = await startServer({ token: 'secret-token', fetch: upstream.fetch });
  t.after(() => server.close());
  const page = await openPage(servedFrom(port));
  await page.scan('https://github.com/Kotlin');
  assert.equal(page.status.textContent, '');
  assert.match(page.results.textContent, /4 repositories · 30 skills/);
  for (const request of upstream.requests.filter((r) => r.url.startsWith('https://api.github.com/'))) {
    assert.equal(request.authorization, 'Bearer secret-token', request.url);
  }
});
