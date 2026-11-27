// Runs the commands the way the CLI does, with GitHub answering from EXAMPLE below.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { run } from '../src/commands.ts';
import { isGitHubUrl, openGitHubUrl, type Fetch } from '../src/core/github.ts';
import { replay, type Recording } from '../src/core/replay.ts';
import { openDirectory } from '../src/local.ts';

export const FIXTURE = fileURLToPath(new URL('../fixture', import.meta.url));
export const CLI = fileURLToPath(new URL('../src/cli.ts', import.meta.url));

/** The commit GitHub answers for JetBrains/example. */
export const EXAMPLE_COMMIT = '5ab6270ab772d113e8ad52ebfcaa0109c522ae00';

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

/** The real repositories whose GitHub answers are recorded in tests/recordings/. */
export const RECORDED = ['JetBrains/MPS', 'JetBrains/android', 'JetBrains/koog'];

/** The real organizations and users whose GitHub answers are recorded, with GITHUB_TOKEN only. */
export const RECORDED_OWNERS = ['Kotlin'];

/** What GitHub answered for `owner/repo`, or for an owner, recorded by tests/record.ts. */
export function recorded(id: string): Recording {
  return JSON.parse(readFileSync(new URL(`./recordings/${id.replace('/', '-')}.json`, import.meta.url), 'utf8'));
}

/** The token `atlas` scans with, as GITHUB_TOKEN. */
export const TEST_TOKEN = 'test';

/**
 * GitHub with `repositories` (`owner/repo`, or `owner` for all of its) private, as `token` can see
 * them: their raw files are a 404 without `Authorization: Bearer <token>`, as
 * raw.githubusercontent.com answers (issue #33). The API answers are not checked here; the token
 * reaches them already.
 */
export function privately(github: Fetch, repositories: string[], token = TEST_TOKEN): Fetch {
  const raw = repositories.map((id) => `https://raw.githubusercontent.com/${id}/`);
  return (url, init) => {
    if (raw.some((prefix) => url.startsWith(prefix)) && init?.headers?.Authorization !== `Bearer ${token}`) {
      return Promise.resolve(new Response('404: Not Found', { status: 404 }));
    }
    return github(url, init);
  };
}

/**
 * `skill-atlas <args>`, as the CLI runs it, with GitHub answering from a recording (EXAMPLE by
 * default), through `through` if given. With GITHUB_TOKEN (`search`, the default), skills are
 * found through code search; without it, through the tree.
 */
export async function atlas(args: string[], { recording = EXAMPLE, search = true, through = (github: Fetch) => github } = {}) {
  const github = through(replay(recording));
  const token = search ? TEST_TOKEN : undefined;
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await run(args, {
    open: (input) => (isGitHubUrl(input) ? openGitHubUrl(input, { fetch: github, token }) : openDirectory(input)),
    print: (text) => stdout.push(text),
    error: (text) => stderr.push(text),
  });
  return { code, stdout: stdout.join('\n'), stderr: stderr.join('\n') };
}
