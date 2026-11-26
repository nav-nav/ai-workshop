// Runs the commands the way the CLI does, with GitHub answering from EXAMPLE below.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { run } from '../src/commands.ts';
import { openGitHub, openGitHubOrganization, parseGitHubOrganizationUrl, parseGitHubUrl } from '../src/core/github.ts';
import { replay, type Recording } from '../src/core/replay.ts';
import { openDirectory } from '../src/local.ts';

export const FIXTURE = fileURLToPath(new URL('../fixture', import.meta.url));
export const CLI = fileURLToPath(new URL('../src/cli.ts', import.meta.url));

/** The commit GitHub answers for JetBrains/example. */
export const EXAMPLE_COMMIT = '5ab6270ab772d113e8ad52ebfcaa0109c522ae00';

/** The commit GitHub answers for JetBrains/notes, in ORGANIZATION. */
export const NOTES_COMMIT = '0123456789abcdef0123456789abcdef01234567';

/** What GitHub answers for a small repository, JetBrains/example, with one skill. */
const EXAMPLE: Recording = {
  'https://api.github.com/repos/JetBrains/example': { status: 200, body: { full_name: 'JetBrains/example', default_branch: 'main' } },
  'https://api.github.com/repos/JetBrains/example/commits/main': { status: 200, body: { sha: EXAMPLE_COMMIT } },
  'https://api.github.com/search/code?q=filename:SKILL.md+repo:JetBrains/example&per_page=100&page=1': {
    status: 200,
    body: { total_count: 1, items: [{ path: '.claude/skills/commits/SKILL.md' }] },
  },
  [`https://raw.githubusercontent.com/JetBrains/example/${EXAMPLE_COMMIT}/.claude/skills/commits/SKILL.md`]: {
    status: 200,
    body: '---\nname: commits\ndescription: Write commit messages the way this repository does. Use for every commit.\n---\n# Commits\n',
  },
};

/**
 * What GitHub answers for a small organization, JetBrains, through code search: JetBrains/example
 * as above, JetBrains/notes with a SKILL.md without front matter, and JetBrains/android with only
 * a lowercase skill.md, which is not a skill (it is never opened: its answers are not here).
 */
export const ORGANIZATION: Recording = {
  ...EXAMPLE,
  'https://api.github.com/users/JetBrains': { status: 200, body: { login: 'JetBrains' } },
  'https://api.github.com/search/code?q=filename:SKILL.md+user:JetBrains&per_page=100&page=1': {
    status: 200,
    body: {
      total_count: 3,
      incomplete_results: false,
      items: [
        { path: 'notes/SKILL.md', repository: { full_name: 'JetBrains/notes' } },
        { path: 'automation/skill.md', repository: { full_name: 'JetBrains/android' } },
        { path: '.claude/skills/commits/SKILL.md', repository: { full_name: 'JetBrains/example' } },
      ],
    },
  },
  'https://api.github.com/repos/JetBrains/notes': { status: 200, body: { full_name: 'JetBrains/notes', default_branch: 'develop' } },
  'https://api.github.com/repos/JetBrains/notes/commits/develop': { status: 200, body: { sha: NOTES_COMMIT } },
  [`https://raw.githubusercontent.com/JetBrains/notes/${NOTES_COMMIT}/notes/SKILL.md`]: { status: 200, body: '# Notes\n' },
};

/** The real repositories whose GitHub answers are recorded in tests/recordings/. */
export const RECORDED = ['JetBrains/MPS', 'JetBrains/android', 'JetBrains/koog'];

/** The real organizations whose GitHub answers are recorded there too: through code search only. */
export const RECORDED_ORGANIZATIONS = ['Kotlin'];

/** What GitHub answered for `owner/repo` or an organization's `owner`, recorded by tests/record.ts. */
export function recorded(id: string): Recording {
  return JSON.parse(readFileSync(new URL(`./recordings/${id.replace('/', '-')}.json`, import.meta.url), 'utf8'));
}

/**
 * `skill-atlas <args>`, as the CLI runs it, with GitHub answering from a recording (EXAMPLE by
 * default). With GITHUB_TOKEN (`search`, the default), skills are found through code search;
 * without it, through the tree.
 */
export async function atlas(args: string[], { recording = EXAMPLE, search = true } = {}) {
  const github = replay(recording);
  const token = search ? 'test' : undefined;
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await run(args, {
    open: (input) => {
      if (parseGitHubUrl(input)) return openGitHub(input, { fetch: github, token });
      if (parseGitHubOrganizationUrl(input)) return openGitHubOrganization(input, { fetch: github, token });
      return openDirectory(input);
    },
    print: (text) => stdout.push(text),
    error: (text) => stderr.push(text),
  });
  return { code, stdout: stdout.join('\n'), stderr: stderr.join('\n') };
}
