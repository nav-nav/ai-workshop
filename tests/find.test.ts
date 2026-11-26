import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findSkills } from '../src/core/find.ts';

test('finds SKILL.md files and names them after their parent directory', () => {
  const result = findSkills(['.claude/skills/commits/SKILL.md', 'README.md'], 'repo');
  assert.deepEqual(result, [{ path: '.claude/skills/commits/SKILL.md', name: 'commits', copies: [] }]);
});

test('SKILL.md at the repository root is named after the repository', () => {
  const result = findSkills(['SKILL.md'], 'my-repo');
  assert.deepEqual(result, [{ path: 'SKILL.md', name: 'my-repo', copies: [] }]);
});

test('deduplicates skills with the same name, listing extras as copies', () => {
  const paths = [
    '.claude/skills/commits/SKILL.md',
    '.agents/skills/commits/SKILL.md',
  ];
  const result = findSkills(paths, 'repo');
  assert.equal(result.length, 1);
  assert.equal(result[0].name, 'commits');
  assert.equal(result[0].copies.length, 1);
});

test('prefers a known skill root as the primary when deduplicating', () => {
  const paths = [
    'custom/location/commits/SKILL.md',
    '.claude/skills/commits/SKILL.md',
  ];
  const result = findSkills(paths, 'repo');
  assert.equal(result[0].path, '.claude/skills/commits/SKILL.md');
  assert.deepEqual(result[0].copies, ['custom/location/commits/SKILL.md']);
});

test('non-custom skill locations are found and returned', () => {
  const paths = [
    'docs/skills/my-skill/SKILL.md',
    'tools/another/SKILL.md',
  ];
  const result = findSkills(paths, 'repo');
  assert.equal(result.length, 2);
  const names = result.map((s) => s.name).sort();
  assert.deepEqual(names, ['another', 'my-skill']);
});

test('ignores files not named SKILL.md', () => {
  const paths = ['README.md', 'src/SKILL.md.bak', 'docs/skill.md'];
  const result = findSkills(paths, 'repo');
  assert.deepEqual(result, []);
});

test('duplicate paths produce a single entry, not duplicates', () => {
  const paths = ['.claude/skills/x/SKILL.md', '.claude/skills/x/SKILL.md'];
  const result = findSkills(paths, 'repo');
  assert.equal(result.length, 1);
  assert.equal(result[0].copies.length, 0, 'identical paths should not create copies');
});

test('multiple distinct skills are all returned', () => {
  const paths = [
    '.claude/skills/a/SKILL.md',
    '.github/skills/b/SKILL.md',
    '.agents/skills/c/SKILL.md',
  ];
  const result = findSkills(paths, 'repo');
  assert.equal(result.length, 3);
  const names = result.map((s) => s.name).sort();
  assert.deepEqual(names, ['a', 'b', 'c']);
});

test('empty paths array returns no skills', () => {
  assert.deepEqual(findSkills([], 'repo'), []);
});

test('three copies of the same skill: one primary, two copies', () => {
  const paths = [
    'random/place/commits/SKILL.md',
    '.claude/skills/commits/SKILL.md',
    'another/commits/SKILL.md',
  ];
  const result = findSkills(paths, 'repo');
  assert.equal(result.length, 1);
  assert.equal(result[0].path, '.claude/skills/commits/SKILL.md');
  assert.equal(result[0].copies.length, 2);
});
