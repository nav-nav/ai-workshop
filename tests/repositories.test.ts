// End to end on real repositories: `skill-atlas scan` on JetBrains/MPS, JetBrains/android and
// JetBrains/koog, with GitHub answering what it answered when tests/record.ts recorded them
// (`npm run record` records them again). Each is scanned both ways: with GITHUB_TOKEN, through
// code search, and without it, through the tree. And the Kotlin organization, with GITHUB_TOKEN
// only: one code search across it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { atlas, recorded } from './helpers.ts';

const TRUNCATED =
  'warning: the tree is too large to list at once; looked only in .agents/skills, .claude/skills, .github/skills, agent/skills (GITHUB_TOKEN searches everywhere)';

/** `scan https://github.com/<id>`, answered from its recording. */
function scan(id: string, search: boolean) {
  return atlas(['scan', `https://github.com/${id}`], { recording: recorded(id), search });
}

type Entry = { line: string; name: string; link: string; copies: string[] };

/** The header, then each skill: its line, its link and the paths in `also in`. */
function entries(stdout: string): { header: string; skills: Entry[] } {
  const [header, ...lines] = stdout.split('\n');
  const skills: Entry[] = [];
  for (const line of lines) {
    if (line.startsWith('  also in ')) skills.at(-1)!.copies = line.slice('  also in '.length).split(', ');
    else if (line.startsWith('  ')) skills.at(-1)!.link = line.trim();
    else skills.push({ line, name: line.split(' — ')[0], link: '', copies: [] });
  }
  return { header, skills };
}

// JetBrains/MPS keeps 43 skills in .agents/skills, the same in .claude/skills, and 34 of them a
// third time in the MCP plugin's resources.
const MPS_COMMIT = '1cbf7f783dbc5c74c8e5231d31f61b02829143de';
const MPS_PLUGIN_SKILLS = 'plugins/mcp-tools/resources/jetbrains/mps/agents/mcp/skills';
const MPS_GENERAL = ['actions', 'bugfix-workflow', 'code-style', 'commits', 'debugging', 'registry', 'skill-optimization-study', 'ssr', 'study-run-cleanup', 'teamcity-cli'];
const mpsSearch = await scan('JetBrains/MPS', true);
const mpsTree = await scan('JetBrains/MPS', false);

for (const [mode, result] of [['code search', mpsSearch], ['the tree', mpsTree]] as const) {
  test(`JetBrains/MPS through ${mode}: 43 skills, sorted by name, each linked at the scanned commit in .agents/skills`, () => {
    assert.equal(result.code, 0, result.stderr);
    const { header, skills } = entries(result.stdout);
    assert.equal(header, 'JetBrains/MPS · 43 skills');
    assert.equal(skills.length, 43);
    const names = skills.map((skill) => skill.name);
    assert.deepEqual(names, [...names].sort(), 'sorted by name');
    assert.equal(new Set(names).size, 43, 'a skill and its copies are listed once');
    for (const skill of skills) {
      // .agents/skills, a known skill root, is the primary; .claude/skills holds the copy.
      assert.equal(skill.link, `https://github.com/JetBrains/MPS/blob/${MPS_COMMIT}/.agents/skills/${skill.name}/SKILL.md`);
      assert.equal(skill.copies[0], `.claude/skills/${skill.name}/SKILL.md`);
    }
  });
}

test('JetBrains/MPS: the description is cut at its first sentence', () => {
  const lines = mpsSearch.stdout.split('\n');
  assert.ok(lines.includes('actions — Guidelines for implementing IntelliJ actions (AnAction).'));
  assert.ok(
    lines.includes(
      'mps-aspect-editor-menus-and-keymaps — Use when authoring the **non-layout** parts of the MPS editor aspect — what happens when the user types, presses a key, triggers completion, pastes, or invokes a context action.',
    ),
  );
});

test('JetBrains/MPS through code search: copies anywhere in the repository are listed as `also in`', () => {
  assert.equal(mpsSearch.stderr, '');
  for (const skill of entries(mpsSearch.stdout).skills) {
    const expected = [`.claude/skills/${skill.name}/SKILL.md`];
    if (!MPS_GENERAL.includes(skill.name)) expected.push(`${MPS_PLUGIN_SKILLS}/${skill.name}/SKILL.md`);
    assert.deepEqual(skill.copies, expected, skill.name);
  }
});

test('JetBrains/MPS through the tree: too large to list at once, so a warning and only the skill roots', () => {
  assert.equal(mpsTree.stderr, TRUNCATED);
  for (const skill of entries(mpsTree.stdout).skills) {
    assert.deepEqual(skill.copies, [`.claude/skills/${skill.name}/SKILL.md`], `${skill.name}: the plugin's copy is outside the skill roots`);
  }
});

// JetBrains/android has no SKILL.md: code search's one hit is a lowercase skill.md.
test('JetBrains/android through code search: no skills; skill.md is not SKILL.md', async () => {
  const search = recorded('JetBrains/android')['https://api.github.com/search/code?q=filename:SKILL.md+repo:JetBrains/android&per_page=100&page=1'];
  assert.deepEqual(search.body, { total_count: 1, items: [{ path: 'automation/sponge-scripts/skill.md' }] });
  const result = await scan('JetBrains/android', true);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'JetBrains/android · 0 skills');
  assert.equal(result.stderr, '');
});

test('JetBrains/android through the tree: no skills in the skill roots, and the warning', async () => {
  const result = await scan('JetBrains/android', false);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'JetBrains/android · 0 skills');
  assert.equal(result.stderr, TRUNCATED);
});

// JetBrains/koog: two skills in .claude/skills and two test resources elsewhere, on `develop`.
const KOOG_COMMIT = '709079e4a34d6c9234583352550e6a2b88a0bb85';
const KOOG = [
  'JetBrains/koog · 4 skills',
  'add-java-code-snippets-in-docs — Use when the user asks to add Java tabs/examples to mkdocs docs that already have Kotlin examples (files under docs/docs/**.md using === "Kotlin" / Knit INCLUDE+SUFFIX blocks).',
  `  https://github.com/JetBrains/koog/blob/${KOOG_COMMIT}/.claude/skills/add-java-code-snippets-in-docs/SKILL.md`,
  'arithmetic-evaluator — Evaluate arithmetic expressions and return numeric results.',
  `  https://github.com/JetBrains/koog/blob/${KOOG_COMMIT}/integration-tests/src/jvmTest/resources/skills/arithmetic-evaluator/SKILL.md`,
  'split-jvm-nonjvm — Splits a class or several classes in the common source set commonMain into JVM and non-JVM parts into jvmCommonMain and nonJvmCommonMain.',
  `  https://github.com/JetBrains/koog/blob/${KOOG_COMMIT}/.claude/skills/split-jvm-nonjvm/SKILL.md`,
  'weather-retrieval — Retrieve current weather information for a specific location.',
  `  https://github.com/JetBrains/koog/blob/${KOOG_COMMIT}/integration-tests/src/jvmTest/resources/skills/weather-retrieval/SKILL.md`,
].join('\n');

for (const [mode, search] of [['code search', true], ['the tree', false]] as const) {
  test(`JetBrains/koog through ${mode}: every skill, in and outside the skill roots, pinned to develop's commit`, async () => {
    const result = await scan('JetBrains/koog', search);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout, KOOG);
    assert.equal(result.stderr, '');
  });
}

// The Kotlin organization (issue #17): one code search across the organization finds SKILL.md in
// four repositories, each on its own default branch, and a lowercase skill.md in a fifth.
const KOTLIN_COMMITS: Record<string, string> = {
  'Kotlin/dataframe': '78fab8878940e914195a4c0ebc70202b321e0fa1',
  'Kotlin/kotlin-agent-skills': '087f5689c1934135ed58718cdf524525e452b7e9',
  'Kotlin/kotlinx-rpc': '557e5113cd453acadc13e1f8da66c536fdaa58a1',
  'Kotlin/multik': '3ad5efe5628a9c3767569f5da8e0ed711341182d',
};
const KOTLIN_SEARCH = 'https://api.github.com/search/code?q=filename:SKILL.md+org:Kotlin&per_page=100&page=1';

/** Each `<owner>/<repo> · N skills` group of an owner's scan, after its blank line. */
function groups(stdout: string): { header: string; skills: Entry[] }[] {
  return stdout.split('\n\n').slice(1).map(entries);
}

test('the Kotlin organization through code search: every repository with skills, sorted by name, then its skills', async () => {
  const result = await atlas(['scan', 'https://github.com/Kotlin'], { recording: recorded('Kotlin') });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout.split('\n')[0], 'Kotlin · 4 repositories · 30 skills');
  const found = groups(result.stdout);
  assert.deepEqual(found.map((group) => group.header), [
    'Kotlin/dataframe · 1 skill',
    'Kotlin/kotlin-agent-skills · 10 skills',
    'Kotlin/kotlinx-rpc · 17 skills',
    'Kotlin/multik · 2 skills',
  ]);
  for (const { header, skills } of found) {
    const id = header.split(' · ')[0];
    const names = skills.map((skill) => skill.name);
    assert.deepEqual(names, [...names].sort(), `${id}: sorted by name`);
    for (const skill of skills) {
      assert.match(skill.link, new RegExp(`^https://github\\.com/${id}/blob/${KOTLIN_COMMITS[id]}/.+/SKILL\\.md$`), `${id}: pinned to its own commit`);
    }
  }
  assert.ok(result.stdout.includes('multik-kdoc — Write, update, and audit KDoc documentation for the Multik library.'));
});

test('the Kotlin organization: a repository whose only match is a lowercase skill.md is not resolved, nor listed', async () => {
  const recording = recorded('Kotlin');
  const items = (recording[KOTLIN_SEARCH].body as { items: { path: string; repository: { full_name: string } }[] }).items;
  assert.deepEqual(items.filter((item) => item.repository.full_name === 'Kotlin/KmpTestData').map((item) => item.path.split('/').at(-1)), ['skill.md']);
  assert.ok(!Object.keys(recording).some((url) => url.includes('KmpTestData')), 'no request for Kotlin/KmpTestData');
  const result = await atlas(['scan', 'https://github.com/Kotlin'], { recording });
  assert.doesNotMatch(result.stdout, /KmpTestData/);
});

test('the Kotlin organization: one code search for the whole organization, no tree is listed', () => {
  const urls = Object.keys(recorded('Kotlin'));
  assert.deepEqual(urls.filter((url) => url.includes('/search/code')), [KOTLIN_SEARCH]);
  assert.ok(!urls.some((url) => url.includes('/git/trees/')));
});

test('the Kotlin organization: the URL with a trailing slash, or without the scheme, is the same scan', async () => {
  const expected = await atlas(['scan', 'https://github.com/Kotlin'], { recording: recorded('Kotlin') });
  for (const url of ['https://github.com/Kotlin/', 'github.com/Kotlin']) {
    assert.deepEqual(await atlas(['scan', url], { recording: recorded('Kotlin') }), expected, url);
  }
});
