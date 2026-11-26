// Records what GitHub answers when the CLI scans a repository, for the end-to-end tests in
// tests/repositories.test.ts. Both ways of listing are recorded: code search (with a token)
// and the tree (without one).
//
//   GITHUB_TOKEN=... node tests/record.ts [owner/repo | owner...]
//
// By default, RECORDED and RECORDED_ORGANIZATIONS in helpers.ts. An organization (`owner`, no
// repository) is recorded through code search only: without a token it is not scanned.
//
// Then `npm run results` stores what the CLI prints for the new answers in tests/results/.
//
// The tree is listed with the token too, so recording is not held up by the anonymous rate
// limit; the token is never written to the recording.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openGitHub, openGitHubOrganization, type Fetch } from '../src/core/github.ts';
import type { Recording } from '../src/core/replay.ts';
import { scan, scanOrganization } from '../src/core/scan.ts';
import { RECORDED, RECORDED_ORGANIZATIONS } from './helpers.ts';

const RECORDINGS = fileURLToPath(new URL('./recordings/', import.meta.url));

const token = process.env.GITHUB_TOKEN;
if (!token) throw new Error('set GITHUB_TOKEN: code search needs one');
const ids = process.argv.length > 2 ? process.argv.slice(2) : [...RECORDED, ...RECORDED_ORGANIZATIONS];

mkdirSync(RECORDINGS, { recursive: true });
for (const id of ids) {
  const recording: Recording = {};
  const recorder: Fetch = async (url, init) => {
    const headers = { ...init?.headers, Authorization: `Bearer ${token}` };
    const response = await fetch(url, { headers });
    const text = await response.clone().text();
    const json = url.startsWith('https://api.github.com/');
    recording[url] = { status: response.status, body: json ? trim(url, JSON.parse(text)) : text };
    return response;
  };
  if (!id.includes('/')) await scanOrganization(await openGitHubOrganization(`https://github.com/${id}`, { fetch: recorder, token }));
  else for (const mode of [{ token }, {}]) await scan(await openGitHub(`https://github.com/${id}`, { fetch: recorder, ...mode }));
  const file = `${RECORDINGS}${id.replace('/', '-')}.json`;
  writeFileSync(file, serialize(recording));
  console.log(`${file}: ${Object.keys(recording).length} answers`);
}

/**
 * Only the fields the scan reads, so the recordings stay small. A truncated tree keeps no
 * entries: the scan does not use them, it walks down to the skill roots instead.
 */
function trim(url: string, body: any): unknown {
  if (Array.isArray(body?.items)) {
    // A search over an organization groups the files by their repository.
    const all = url.includes('+user:');
    if (!all) return { total_count: body.total_count, items: body.items.map(({ path }: any) => ({ path })) };
    const item = ({ path, repository }: any) => ({ path, repository: { full_name: repository.full_name } });
    return { total_count: body.total_count, incomplete_results: body.incomplete_results, items: body.items.map(item) };
  }
  if (Array.isArray(body?.tree)) {
    // A directory's sha is how the scan walks into it; a file's is never read.
    const entry = ({ path, mode, type, sha }: any) => (type === 'tree' ? { path, mode, type, sha } : { path, mode, type });
    const tree = body.truncated ? [] : body.tree.map(entry);
    return { sha: body.sha, truncated: body.truncated, tree };
  }
  if (url.startsWith('https://api.github.com/users/') && body?.login) return { login: body.login };
  if (body?.full_name) return { full_name: body.full_name, default_branch: body.default_branch };
  if (typeof body?.sha === 'string' && body.commit) return { sha: body.sha };
  return body;
}

/** One answer a line, by URL, so a new recording reads as a diff of answers. */
function serialize(recording: Recording): string {
  const lines = Object.entries(recording)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([url, answer]) => `${JSON.stringify(url)}: ${JSON.stringify(answer)}`);
  return `{\n${lines.join(',\n')}\n}\n`;
}
