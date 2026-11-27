import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clusterKeys, clusterPrompt, parseClusters } from '../src/core/cluster.ts';
import { askClaude } from '../src/claude.ts';
import { AtlasError } from '../src/core/errors.ts';
import { run } from '../src/commands.ts';
import { isGitHubUrl, openGitHubUrl } from '../src/core/github.ts';
import { replay, type Recording } from '../src/core/replay.ts';
import { openDirectory } from '../src/local.ts';
import { FIXTURE } from './helpers.ts';

// --- clusterPrompt ---

test('clusterPrompt lists every skill with its description', () => {
  const prompt = clusterPrompt([
    { name: 'commits', description: 'Write commit messages.' },
    { name: 'deploy', description: 'Deploy the app.' },
    { name: 'bare', description: '' },
  ]);
  assert.match(prompt, /- commits — Write commit messages\./);
  assert.match(prompt, /- deploy — Deploy the app\./);
  assert.match(prompt, /- bare\n/);
  assert.match(prompt, /JSON/);
});

// --- parseClusters ---

test('parseClusters parses a plain JSON array', () => {
  const response = '[{"cluster": "Build", "skills": ["a", "b"]}, {"cluster": "Test", "skills": ["c"]}]';
  const clusters = parseClusters(response);
  assert.deepEqual(clusters, [
    { cluster: 'Build', skills: ['a', 'b'] },
    { cluster: 'Test', skills: ['c'] },
  ]);
});

test('parseClusters extracts JSON from markdown fences', () => {
  const response = 'Here are the clusters:\n```json\n[{"cluster": "One", "skills": ["x"]}]\n```\n';
  const clusters = parseClusters(response);
  assert.deepEqual(clusters, [{ cluster: 'One', skills: ['x'] }]);
});

test('parseClusters extracts JSON from fences without the json tag', () => {
  const response = '```\n[{"cluster": "One", "skills": ["x"]}]\n```';
  const clusters = parseClusters(response);
  assert.deepEqual(clusters, [{ cluster: 'One', skills: ['x'] }]);
});

test('parseClusters throws on non-JSON response', () => {
  assert.throws(() => parseClusters('I cannot do that'), /Could not parse/);
});

test('parseClusters throws on non-array JSON', () => {
  assert.throws(() => parseClusters('{"cluster": "one"}'), /Could not parse/);
});

test('parseClusters throws on a cluster without the right shape', () => {
  assert.throws(() => parseClusters('[{"name": "one"}]'), /must have a "cluster" string/);
});

test('parseClusters throws an AtlasError on bracketed but invalid JSON', () => {
  const atlasError = (error: unknown) => error instanceof AtlasError && /Could not parse/.test(error.message);
  assert.throws(() => parseClusters('[{"cluster": "A", "skills": ["x"],}]'), atlasError);
  assert.throws(() => parseClusters('[{"cluster": "A", "skills": ["x"]}]\nSee [1] for details.'), atlasError);
});

test('parseClusters throws on skills that are not strings', () => {
  assert.throws(() => parseClusters('[{"cluster": "A", "skills": [1]}]'), /must have a "cluster" string/);
});

// --- clusterKeys ---

test('clusterKeys uses the name, or the repository and name when names repeat, or the id', () => {
  assert.deepEqual(
    clusterKeys([
      { name: 'commits', description: '', repository: 'Org/a', id: 'Org/a:x/SKILL.md' },
      { name: 'deploy', description: '', repository: 'Org/a', id: 'Org/a:y/SKILL.md' },
      { name: 'deploy', description: '', repository: 'Org/b', id: 'Org/b:y/SKILL.md' },
      { name: 'lint', description: '', repository: 'Org/b', id: 'Org/b:p/SKILL.md' },
      { name: 'lint', description: '', repository: 'Org/b', id: 'Org/b:q/SKILL.md' },
    ]),
    ['commits', 'Org/a/deploy', 'Org/b/deploy', 'Org/b:p/SKILL.md', 'Org/b:q/SKILL.md'],
  );
});

// --- the cluster command, with a mock ask ---

const COMMIT = '0123456789abcdef0123456789abcdef01234567';
const SKILL = (name: string, description: string) => `---\nname: ${name}\ndescription: ${description}\n---\n`;

function repoRecording(skills: Record<string, string>, id = 'Test/repo'): Recording {
  const paths = Object.keys(skills);
  const recording: Recording = {
    [`https://api.github.com/repos/${id}`]: { status: 200, body: { full_name: id, default_branch: 'main' } },
    [`https://api.github.com/repos/${id}/commits/main`]: { status: 200, body: { sha: COMMIT } },
    [`https://api.github.com/search/code?q=filename:SKILL.md+repo:${id}&per_page=100&page=1`]: {
      status: 200,
      body: { total_count: paths.length, items: paths.map((path) => ({ path })) },
    },
  };
  for (const [path, content] of Object.entries(skills)) {
    recording[`https://raw.githubusercontent.com/${id}/${COMMIT}/${path}`] = { status: 200, body: content };
  }
  return recording;
}

type AtlasResult = { code: number; stdout: string; stderr: string };

async function atlas(args: string[], options: { recording?: Recording; ask?: (prompt: string) => Promise<string>; search?: boolean } = {}): Promise<AtlasResult> {
  const { recording = {}, ask, search = true } = options;
  const github = replay(recording);
  const token = search ? 'test' : undefined;
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await run(args, {
    open: (input) => (isGitHubUrl(input) ? openGitHubUrl(input, { fetch: github, token }) : openDirectory(input)),
    print: (text) => stdout.push(text),
    error: (text) => stderr.push(text),
    ask,
  });
  return { code, stdout: stdout.join('\n'), stderr: stderr.join('\n') };
}

test('cluster prints the repository, cluster count, and each cluster with its skills', async () => {
  const recording = repoRecording({
    '.claude/skills/commits/SKILL.md': SKILL('commits', 'Write commit messages.'),
    '.claude/skills/deploy/SKILL.md': SKILL('deploy', 'Deploy the application.'),
    '.claude/skills/testing/SKILL.md': SKILL('testing', 'Run and write tests.'),
  });
  const mockAsk = async () => JSON.stringify([
    { cluster: 'Development Workflow', skills: ['commits', 'testing'] },
    { cluster: 'Operations', skills: ['deploy'] },
  ]);
  const result = await atlas(['cluster', 'https://github.com/Test/repo'], { recording, ask: mockAsk });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(
    result.stdout,
    [
      'Test/repo · 3 skills · 2 clusters',
      '',
      'Development Workflow',
      '  commits — Write commit messages.',
      '  testing — Run and write tests.',
      '',
      'Operations',
      '  deploy — Deploy the application.',
    ].join('\n'),
  );
});

test('cluster with zero skills prints the count and nothing else', async () => {
  const recording: Recording = {
    'https://api.github.com/repos/Test/empty': { status: 200, body: { full_name: 'Test/empty', default_branch: 'main' } },
    'https://api.github.com/repos/Test/empty/commits/main': { status: 200, body: { sha: COMMIT } },
    'https://api.github.com/search/code?q=filename:SKILL.md+repo:Test/empty&per_page=100&page=1': {
      status: 200,
      body: { total_count: 0, items: [] },
    },
  };
  const result = await atlas(['cluster', 'https://github.com/Test/empty'], { recording, ask: async () => '[]' });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'Test/empty · 0 skills');
});

test('cluster without an ask function → exit code 1', async () => {
  const result = await atlas(['cluster', FIXTURE]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /claude is not available/);
});

test('cluster with an unparseable response → exit code 1', async () => {
  const recording = repoRecording({
    '.claude/skills/commits/SKILL.md': SKILL('commits', 'Write commit messages.'),
  });
  const mockAsk = async () => 'Sorry, I cannot help with that.';
  const result = await atlas(['cluster', 'https://github.com/Test/repo'], { recording, ask: mockAsk });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /Could not parse/);
});

test('cluster with bracketed but invalid JSON → a clean message and exit code 1', async () => {
  const recording = repoRecording({
    '.claude/skills/commits/SKILL.md': SKILL('commits', 'Write commit messages.'),
  });
  const mockAsk = async () => '[{"cluster": "A", "skills": ["commits"],}]';
  const result = await atlas(['cluster', 'https://github.com/Test/repo'], { recording, ask: mockAsk });
  assert.equal(result.code, 1);
  assert.equal(result.stderr, 'Could not parse the clustering response as JSON');
});

test('cluster lists the skills Claude left out under Other, with a warning', async () => {
  const recording = repoRecording({
    '.claude/skills/commits/SKILL.md': SKILL('commits', 'Write commit messages.'),
    '.claude/skills/deploy/SKILL.md': SKILL('deploy', 'Deploy the application.'),
    '.claude/skills/testing/SKILL.md': SKILL('testing', 'Run and write tests.'),
  });
  const mockAsk = async () => JSON.stringify([{ cluster: 'Development', skills: ['commits'] }]);
  const result = await atlas(['cluster', 'https://github.com/Test/repo'], { recording, ask: mockAsk });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(
    result.stdout,
    [
      'Test/repo · 3 skills · 2 clusters',
      '',
      'Development',
      '  commits — Write commit messages.',
      '',
      'Other',
      '  deploy — Deploy the application.',
      '  testing — Run and write tests.',
    ].join('\n'),
  );
  assert.equal(result.stderr, 'warning: claude left out deploy, testing; listed under Other');
});

test('cluster drops skills Claude invented or misspelled, with a warning', async () => {
  const recording = repoRecording({
    '.claude/skills/commits/SKILL.md': SKILL('commits', 'Write commit messages.'),
  });
  const mockAsk = async () => JSON.stringify([
    { cluster: 'Development', skills: ['commits', 'comits'] },
    { cluster: 'Ghosts', skills: ['invented'] },
  ]);
  const result = await atlas(['cluster', 'https://github.com/Test/repo'], { recording, ask: mockAsk });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, ['Test/repo · 1 skill · 1 cluster', '', 'Development', '  commits — Write commit messages.'].join('\n'));
  assert.equal(
    result.stderr,
    [
      'warning: claude returned a skill that was not scanned, ignored: comits',
      'warning: claude returned a skill that was not scanned, ignored: invented',
    ].join('\n'),
  );
});

test('cluster keeps a skill Claude put in two clusters only in the first, with a warning', async () => {
  const recording = repoRecording({
    '.claude/skills/commits/SKILL.md': SKILL('commits', 'Write commit messages.'),
    '.claude/skills/deploy/SKILL.md': SKILL('deploy', 'Deploy the application.'),
  });
  const mockAsk = async () => JSON.stringify([
    { cluster: 'Development', skills: ['commits', 'deploy'] },
    { cluster: 'Operations', skills: ['deploy'] },
  ]);
  const result = await atlas(['cluster', 'https://github.com/Test/repo'], { recording, ask: mockAsk });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(
    result.stdout,
    ['Test/repo · 2 skills · 1 cluster', '', 'Development', '  commits — Write commit messages.', '  deploy — Deploy the application.'].join('\n'),
  );
  assert.equal(result.stderr, 'warning: claude put deploy in more than one cluster; kept in the first');
});

test('cluster on a local directory works the same way', async () => {
  const mockAsk = async () => JSON.stringify([
    { cluster: 'All', skills: ['code-style', 'commits', 'release-checklist'] },
  ]);
  const result = await atlas(['cluster', FIXTURE], { ask: mockAsk });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /fixture · 3 skills · 1 cluster/);
  assert.match(result.stdout, /All/);
  assert.match(result.stdout, /code-style/);
  assert.match(result.stdout, /commits/);
  assert.match(result.stdout, /release-checklist/);
});

test('cluster passes skill names and descriptions to the ask function', async () => {
  const recording = repoRecording({
    '.claude/skills/alpha/SKILL.md': SKILL('alpha', 'First skill.'),
    '.claude/skills/beta/SKILL.md': SKILL('beta', 'Second skill.'),
  });
  let receivedPrompt = '';
  const mockAsk = async (prompt: string) => {
    receivedPrompt = prompt;
    return JSON.stringify([{ cluster: 'All', skills: ['alpha', 'beta'] }]);
  };
  await atlas(['cluster', 'https://github.com/Test/repo'], { recording, ask: mockAsk });
  assert.match(receivedPrompt, /alpha — First skill\./);
  assert.match(receivedPrompt, /beta — Second skill\./);
});

test('cluster for a skill without a description shows just the name', async () => {
  const recording = repoRecording({
    '.claude/skills/bare/SKILL.md': '---\n---\n',
  });
  const mockAsk = async () => JSON.stringify([{ cluster: 'Misc', skills: ['bare'] }]);
  const result = await atlas(['cluster', 'https://github.com/Test/repo'], { recording, ask: mockAsk });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /\n  bare$/m);
});

// --- organization ---

function ownerRecording(login: string, repos: { id: string; skills: Record<string, string> }[]): Recording {
  const recording: Recording = {
    [`https://api.github.com/users/${login}`]: { status: 200, body: { login, type: 'Organization' } },
  };
  const items: [string, string][] = [];
  for (const repo of repos) {
    for (const path of Object.keys(repo.skills)) {
      items.push([repo.id, path]);
    }
  }
  recording[`https://api.github.com/search/code?q=filename:SKILL.md+org:${login}&per_page=100&page=1`] = {
    status: 200,
    body: { total_count: items.length, items: items.map(([full_name, path]) => ({ path, repository: { full_name } })) },
  };
  for (const repo of repos) {
    recording[`https://api.github.com/repos/${repo.id}`] = { status: 200, body: { full_name: repo.id, default_branch: 'main' } };
    recording[`https://api.github.com/repos/${repo.id}/commits/main`] = { status: 200, body: { sha: COMMIT } };
    for (const [path, content] of Object.entries(repo.skills)) {
      recording[`https://raw.githubusercontent.com/${repo.id}/${COMMIT}/${path}`] = { status: 200, body: content };
    }
  }
  return recording;
}

test('cluster for an organization clusters skills across all repositories', async () => {
  const recording = ownerRecording('Org', [
    { id: 'Org/alpha', skills: { '.claude/skills/a/SKILL.md': SKILL('a-skill', 'From alpha.') } },
    { id: 'Org/beta', skills: { '.claude/skills/b/SKILL.md': SKILL('b-skill', 'From beta.') } },
  ]);
  const mockAsk = async () => JSON.stringify([
    { cluster: 'Group', skills: ['a-skill', 'b-skill'] },
  ]);
  const result = await atlas(['cluster', 'https://github.com/Org'], { recording, ask: mockAsk });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(
    result.stdout,
    [
      'Org · 2 skills · 1 cluster',
      '',
      'Group',
      '  a-skill — From alpha.',
      '  b-skill — From beta.',
    ].join('\n'),
  );
});

test('cluster for an organization tells apart skills with the same name in different repositories', async () => {
  const recording = ownerRecording('Org', [
    { id: 'Org/a', skills: { '.claude/skills/deploy/SKILL.md': SKILL('deploy', 'Deploy service A.') } },
    { id: 'Org/b', skills: { '.claude/skills/deploy/SKILL.md': SKILL('deploy', 'Deploy service B.') } },
  ]);
  let receivedPrompt = '';
  const mockAsk = async (prompt: string) => {
    receivedPrompt = prompt;
    return JSON.stringify([
      { cluster: 'Release', skills: ['Org/a/deploy'] },
      { cluster: 'Operations', skills: ['Org/b/deploy'] },
    ]);
  };
  const result = await atlas(['cluster', 'https://github.com/Org'], { recording, ask: mockAsk });
  assert.equal(result.code, 0, result.stderr);
  assert.match(receivedPrompt, /- Org\/a\/deploy — Deploy service A\./);
  assert.match(receivedPrompt, /- Org\/b\/deploy — Deploy service B\./);
  assert.equal(
    result.stdout,
    [
      'Org · 2 skills · 2 clusters',
      '',
      'Release',
      '  Org/a/deploy — Deploy service A.',
      '',
      'Operations',
      '  Org/b/deploy — Deploy service B.',
    ].join('\n'),
  );
  assert.equal(result.stderr, '');
});

test('cluster for an organization with zero skills', async () => {
  const recording: Recording = {
    'https://api.github.com/users/Empty': { status: 200, body: { login: 'Empty', type: 'Organization' } },
    'https://api.github.com/search/code?q=filename:SKILL.md+org:Empty&per_page=100&page=1': { status: 200, body: { total_count: 0, items: [] } },
  };
  const mockAsk = async () => { throw new Error('should not be called'); };
  const result = await atlas(['cluster', 'https://github.com/Empty'], { recording, ask: mockAsk });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'Empty · 0 skills');
});

test('cluster shows the description first sentence only', async () => {
  const recording = repoRecording({
    '.claude/skills/verbose/SKILL.md': SKILL('verbose', 'First sentence. Second sentence with more detail.'),
  });
  const mockAsk = async () => JSON.stringify([{ cluster: 'All', skills: ['verbose'] }]);
  const result = await atlas(['cluster', 'https://github.com/Test/repo'], { recording, ask: mockAsk });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /verbose — First sentence\.$/m);
  assert.doesNotMatch(result.stdout, /Second sentence/);
});

// --- askClaude ---

test('askClaude returns what the command prints for the prompt on stdin', async () => {
  const answer = await askClaude('[{"cluster": "A", "skills": ["x"]}]', process.execPath, ['-e', 'process.stdin.pipe(process.stdout)']);
  assert.equal(answer, '[{"cluster": "A", "skills": ["x"]}]');
});

test('askClaude reports the exit code and stderr of a command that exits before reading the prompt', async () => {
  const prompt = 'x'.repeat(4 * 1024 * 1024); // far over the pipe buffer, like a large organization
  await assert.rejects(
    askClaude(prompt, process.execPath, ['-e', 'console.error("not logged in"); process.exit(3)']),
    (error: unknown) => error instanceof AtlasError && error.message === 'claude exited with code 3: not logged in',
  );
});

test('askClaude says claude is not installed when the command does not exist', async () => {
  await assert.rejects(
    askClaude('prompt', 'skill-atlas-no-such-command'),
    (error: unknown) => error instanceof AtlasError && /claude is not installed/.test(error.message),
  );
});
