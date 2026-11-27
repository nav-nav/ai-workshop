import { AtlasError, Unreachable } from './errors.ts';
import { SKILL_ROOTS } from './find.ts';
import type { Owner } from './model.ts';
import { mapLimit } from './pool.ts';
import type { OwnerSource, Source } from './scan.ts';

/** The part of `fetch` the core uses, so tests and the browser can pass their own. */
export type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<Response>;

export type GitHubOptions = {
  fetch: Fetch;
  /** With a token, skills are found through code search; without it, through the tree. */
  token?: string;
  /** `fetch` adds a token itself (the web server does): search as with one, but send none. */
  authenticated?: boolean;
  /**
   * What to do when the rate limit is reached without a token, or an owner is scanned without
   * one; `set GITHUB_TOKEN` by default.
   */
  rateLimitAdvice?: string;
  /**
   * How long to wait, in milliseconds, before each new try of a request that GitHub did not
   * answer, or answered with 502, 503 or 504; `RETRY_DELAYS` by default.
   */
  retryDelays?: readonly number[];
};

const API = 'https://api.github.com';
const RAW = 'https://raw.githubusercontent.com';

/** `https://github.com/owner/repo`, with or without the scheme, a trailing slash or `.git`. */
export function parseGitHubUrl(input: string): { owner: string; repo: string } | undefined {
  const match = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(input.trim());
  return match ? { owner: match[1], repo: match[2] } : undefined;
}

/** `https://github.com/owner`: an organization or a user, with or without the scheme or a trailing slash. */
export function parseGitHubOwner(input: string): { owner: string } | undefined {
  const match = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w-]+)\/?$/i.exec(input.trim());
  return match ? { owner: match[1] } : undefined;
}

/** A repository URL or an organization's or user's: what `openGitHubUrl` opens. */
export function isGitHubUrl(input: string): boolean {
  return Boolean(parseGitHubUrl(input) || parseGitHubOwner(input));
}

/** One repository, or every repository of an organization or user. */
export function openGitHubUrl(input: string, options: GitHubOptions): Promise<Source | OwnerSource> {
  return parseGitHubOwner(input) ? openGitHubOwner(input, options) : openGitHub(input, options);
}

/** Resolves the default branch to a commit and lists the files that may be skills. */
export async function openGitHub(input: string, options: GitHubOptions): Promise<Source> {
  const name = parseGitHubUrl(input);
  if (!name) throw new AtlasError(`Not a GitHub repository URL: ${input}`);
  const github = client(options);
  const { id, sha } = await resolve(github, `${name.owner}/${name.repo}`);
  const warnings: string[] = [];
  const paths = options.token || options.authenticated ? await searchPaths(github, id) : await treePaths(github, id, sha, warnings);
  return source(github, id, sha, paths, warnings);
}

/** GitHub returns at most this many code search results: ten pages of 100. */
const SEARCH_CAP = 1000;

/** How many of an owner's repositories are resolved to a commit at the same time. */
const PARALLEL_REPOSITORIES = 8;

/**
 * Every repository of an organization or user that has a SKILL.md, through one code search
 * across the owner. Without a token there is no code search, and listing the trees of hundreds
 * of repositories is far beyond the anonymous rate limit, so it is refused before any request.
 */
export async function openGitHubOwner(input: string, options: GitHubOptions): Promise<OwnerSource> {
  const name = parseGitHubOwner(input);
  if (!name) throw new AtlasError(`Not a GitHub organization or user URL: ${input}`);
  const url = `https://github.com/${name.owner}`;
  if (!options.token && !options.authenticated) {
    throw new AtlasError(`Scanning every repository of ${url} needs GitHub code search, which needs a token; ${options.rateLimitAdvice ?? 'set GITHUB_TOKEN'}`);
  }
  const github = client(options);
  const info = await github.json<{ login: string; type: string }>(`${API}/users/${name.owner}`, `Organization or user not found: ${url}`);
  const owner: Owner = {
    login: info.login,
    type: info.type === 'Organization' ? 'Organization' : 'User',
    url: `https://github.com/${info.login}`,
  };
  const { items, total } = await search(github, `${owner.type === 'Organization' ? 'org' : 'user'}:${owner.login}`);
  const warnings: string[] = [];
  if (total > SEARCH_CAP) {
    warnings.push(`GitHub code search returns at most ${SEARCH_CAP} results and ${total} files named SKILL.md matched; some skills may be missing`);
  }

  // Only the repositories with a file named exactly SKILL.md need a commit.
  const byRepository = new Map<string, string[]>();
  for (const { path, repository } of items) {
    if (!repository || path.split('/').at(-1) !== 'SKILL.md') continue;
    const paths = byRepository.get(repository.full_name);
    if (paths) paths.push(path);
    else byRepository.set(repository.full_name, [path]);
  }
  const ids = [...byRepository.keys()].sort((a, b) => compare(a.toLowerCase(), b.toLowerCase()) || compare(a, b));
  const opened = await mapLimit(ids, PARALLEL_REPOSITORIES, async (id): Promise<Source | string> => {
    try {
      const { id: resolved, sha } = await resolve(github, id);
      return source(github, resolved, sha, byRepository.get(id)!, []);
    } catch (error) {
      // Code search can lag behind: a repository deleted since it was indexed. Or GitHub did not
      // answer for this one repository: the others are still worth scanning (issue #30).
      if (!(error instanceof NotFound || error instanceof Unreachable)) throw error;
      return `${id}: ${error.message}; skipped`;
    }
  });
  const sources = opened.filter((item) => typeof item !== 'string');
  warnings.push(...opened.filter((item) => typeof item === 'string'));
  return { owner, sources, warnings };
}

/** The repository's canonical `owner/name` and its default branch's commit. */
async function resolve(github: Client, name: string): Promise<{ id: string; sha: string }> {
  const info = await github.json<{ full_name: string; default_branch: string }>(
    `${API}/repos/${name}`,
    `Repository not found: https://github.com/${name}`,
  );
  const id = info.full_name;
  const { sha } = await github.json<{ sha: string }>(`${API}/repos/${id}/commits/${encodePath(info.default_branch)}`);
  return { id, sha };
}

function source(github: Client, id: string, sha: string, paths: string[], warnings: string[]): Source {
  const [organization, repo] = id.split('/');
  return {
    repository: { id, organization, name: repo, url: `https://github.com/${id}`, commit: sha },
    paths,
    warnings,
    read: (path) => github.raw(`${RAW}/${id}/${sha}/${encodePath(path)}`),
  };
}

/** Code search looks at the whole default branch, 100 results a page. */
async function searchPaths(github: Client, id: string): Promise<string[]> {
  const { items } = await search(github, `repo:${id}`);
  return [...new Set(items.map((item) => item.path))]; // pages can repeat a result
}

type SearchItem = { path: string; repository?: { full_name: string } };

/** Every file named SKILL.md (in any case) in `scope`, such as `repo:o/r` or `org:o`, up to the cap. */
async function search(github: Client, scope: string): Promise<{ items: SearchItem[]; total: number }> {
  const items = new Map<string, SearchItem>(); // pages can repeat a result
  let total = 0;
  for (let page = 1; page <= SEARCH_CAP / 100; page++) {
    const result = await github.json<{ total_count: number; items: SearchItem[] }>(
      `${API}/search/code?q=filename:SKILL.md+${scope}&per_page=100&page=${page}`,
    );
    total = result.total_count;
    for (const item of result.items) items.set(`${item.repository?.full_name ?? ''}:${item.path}`, item);
    if (result.items.length < 100 || page * 100 >= result.total_count) break;
  }
  return { items: [...items.values()], total };
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

type Tree = { truncated: boolean; tree: { path: string; mode: string; type: string; sha: string }[] };

/** The whole tree at once, or only the skill roots when it is too large for one answer. */
async function treePaths(github: Client, id: string, sha: string, warnings: string[]): Promise<string[]> {
  const tree = await github.json<Tree>(`${API}/repos/${id}/git/trees/${sha}?recursive=1`);
  if (!tree.truncated) return files(tree);
  warnings.push(`the tree is too large to list at once; looked only in ${SKILL_ROOTS.join(', ')} (GITHUB_TOKEN searches everywhere)`);
  const paths: string[] = [];
  for (const root of SKILL_ROOTS) {
    const rootSha = await directory(github, id, sha, root);
    if (!rootSha) continue;
    const subtree = await github.json<Tree>(`${API}/repos/${id}/git/trees/${rootSha}?recursive=1`);
    paths.push(...files(subtree).map((path) => `${root}/${path}`));
  }
  return paths;
}

/** Walks down one level at a time; the directory's tree, or undefined if it does not exist. */
async function directory(github: Client, id: string, sha: string, path: string): Promise<string | undefined> {
  let current = sha;
  for (const segment of path.split('/')) {
    const tree = await github.json<Tree>(`${API}/repos/${id}/git/trees/${current}`);
    const entry = tree.tree.find((item) => item.path === segment && item.type === 'tree');
    if (!entry) return undefined;
    current = entry.sha;
  }
  return current;
}

/** Regular files only: a symbolic link's content is its target, not a SKILL.md. */
function files(tree: Tree): string[] {
  return tree.tree.filter((item) => item.type === 'blob' && item.mode !== '120000').map((item) => item.path);
}

type Client = ReturnType<typeof client>;

/** A response whose body has been read in full. */
type Answer = { status: number; ok: boolean; body: Uint8Array };

function parseJson(body: Uint8Array): unknown {
  return JSON.parse(new TextDecoder().decode(body));
}

/** A 404: what `notFound` explained. */
class NotFound extends AtlasError {}

/**
 * Two more tries, after 0.25 s and 1 s: a connection reset or a busy server, which a large owner's
 * hundreds of requests are likely to meet once, is usually gone by then (issue #30).
 */
const RETRY_DELAYS = [250, 1000];
const RETRIED_STATUSES = new Set([502, 503, 504]);

function client({ fetch, token, authenticated, rateLimitAdvice = 'set GITHUB_TOKEN', retryDelays = RETRY_DELAYS }: GitHubOptions) {
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const answers = new Map<string, Promise<unknown>>(); // the root tree is asked for once per skill root

  /**
   * GitHub's answer, its body read in full, tried again after a network error or a 502, 503 or
   * 504. The body is read here too: the connection can drop after the headers, and Node then
   * throws `terminated` while the body is read, which is as much a network error as a thrown fetch.
   */
  async function get(url: string, init?: { headers: Record<string, string> }): Promise<Answer> {
    for (let attempt = 0; ; attempt++) {
      const last = attempt === retryDelays.length;
      try {
        const response = await fetch(url, init);
        if (last || !RETRIED_STATUSES.has(response.status)) {
          return { status: response.status, ok: response.ok, body: new Uint8Array(await response.arrayBuffer()) };
        }
        await response.body?.cancel();
      } catch (error) {
        if (last) throw new Unreachable(`Cannot reach GitHub: ${describe(error)}`);
      }
      await new Promise((done) => setTimeout(done, retryDelays[attempt]));
    }
  }

  /** Any other status than the ones `request` and `raw` explain. */
  function failed(status: number, url: string, text = ''): AtlasError {
    const message = `GitHub answered ${status} for ${url}${text && `: ${text}`}`;
    return status >= 500 ? new Unreachable(message) : new AtlasError(message);
  }

  async function request(url: string, notFound: string): Promise<unknown> {
    const response = await get(url, { headers });
    if (response.ok) return parseJson(response.body);
    let body: unknown;
    try {
      body = parseJson(response.body);
    } catch {
      // an error page, not GitHub's JSON: only the status is known
    }
    const message = (body as { message?: unknown } | undefined)?.message;
    const text = typeof message === 'string' ? message : '';
    if (response.status === 404) throw new NotFound(notFound);
    if ((response.status === 403 || response.status === 429) && /rate limit/i.test(text)) {
      throw new AtlasError(`GitHub rate limit reached; ${token || authenticated ? 'try again in a minute' : rateLimitAdvice}`);
    }
    if (response.status === 401) throw new AtlasError('GitHub rejected the token in GITHUB_TOKEN');
    throw failed(response.status, url, text);
  }

  return {
    /** A GitHub API answer; `notFound` explains a 404. */
    json<T>(url: string, notFound = `Not found on GitHub: ${url}`): Promise<T> {
      if (!answers.has(url)) answers.set(url, request(url, notFound));
      return answers.get(url) as Promise<T>;
    },
    /** A file's bytes at the scanned commit, or undefined if it is not there. */
    async raw(url: string): Promise<Uint8Array | undefined> {
      const response = await get(url);
      if (response.status === 404) return undefined;
      if (!response.ok) throw failed(response.status, url);
      return response.body;
    },
  };
}

function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

/** An error's message, with its cause's: `fetch failed` alone does not say what failed. */
export function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error ? `${error.message} (${error.cause.message})` : error.message;
}
