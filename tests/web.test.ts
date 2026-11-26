import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBrowserBackend } from '../src/browser.ts';
import { replay, type Recording } from '../src/core/replay.ts';
import { recorded, EXAMPLE_COMMIT } from './helpers.ts';

function backend(recording: Recording) {
  return createBrowserBackend({ fetch: replay(recording) });
}

const SKILL_CONTENT = '---\nname: commits\ndescription: Write commit messages the way this repository does. Use for every commit.\n---\n# Commits\nBody here.';
const TREE_SHA = 'aaaa';
const EXAMPLE: Recording = {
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
    body: SKILL_CONTENT,
  },
};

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

test('scan returns empty skills for a repository with no SKILL.md', async () => {
  const result = await backend(recorded('JetBrains/android')).scan('https://github.com/JetBrains/android');
  assert.equal(result.repository.id, 'JetBrains/android');
  assert.equal(result.skills.length, 0);
});

test('scan returns all skills for JetBrains/koog', async () => {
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

test('scan propagates errors for invalid URLs', async () => {
  const b = backend({});
  await assert.rejects(b.scan('not-a-url'), /Not a GitHub repository URL/);
});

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
