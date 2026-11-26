import { AtlasError } from './errors.ts';
import { SKILL_ROOTS } from './find.ts';
import type { OrganizationSource, Source } from './scan.ts';

/** The part of `fetch` the core uses, so tests and the browser can pass their own. */
export type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<Response>;

export type GitHubOptions = {
  fetch: Fetch;
  /** With a token, skills are found through code search; without it, through the tree. */
  token?: string;
  /** `fetch` adds a token itself (the web server does): search as with one, but send none. */
  authenticated?: boolean;
  /**
   * What to do without a token, when the rate limit is reached or to scan an organization;
   * `set GITHUB_TOKEN` by default.
   */
  rateLimitAdvice?: string;
  /**
   * Waits before a request is sent again, when GitHub asks to (`Retry-After`, or a search limit
   * that resets within a minute or two); a timer by default. The CLI also says it is waiting.
   */
  wait?: (seconds: number) => Promise<void>;
};

const API = 'https://api.github.com';
const RAW = 'https://raw.githubusercontent.com';

const TOKEN_ADVICE = 'set GITHUB_TOKEN';

/** `https://github.com/owner/repo`, with or without the scheme, a trailing slash or `.git`. */
export function parseGitHubUrl(input: string): { owner: string; repo: string } | undefined {
  const match = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(input.trim());
  return match ? { owner: match[1], repo: match[2] } : undefined;
}

/** `https://github.com/owner`: an organization or a user, with or without the scheme or a trailing slash. */
export function parseGitHubOrganizationUrl(input: string): { owner: string } | undefined {
  const match = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/?$/i.exec(input.trim());
  return match ? { owner: match[1] } : undefined;
}

/** Resolves the default branch to a commit and lists the files that may be skills. */
export async function openGitHub(input: string, options: GitHubOptions): Promise<Source> {
  const name = parseGitHubUrl(input);
  if (!name) throw new AtlasError(`Not a GitHub repository URL: ${input}`);
  const github = client(options);
  return openRepository(github, `${name.owner}/${name.repo}`, (id, sha, warnings) =>
    options.token || options.authenticated ? searchPaths(github, id) : treePaths(github, id, sha, warnings),
  );
}

/**
 * Every repository of an organization (or a user) that has a SKILL.md, found with one code search
 * over all of them; each repository is then opened at its own default branch's commit. Listing
 * every repository's tree instead would take thousands of requests for a large organization, far
 * more than the anonymous rate limit allows, so this needs a token.
 */
export async function openGitHubOrganization(input: string, options: GitHubOptions): Promise<OrganizationSource> {
  const name = parseGitHubOrganizationUrl(input);
  if (!name) throw new AtlasError(`Not a GitHub organization URL: ${input}`);
  if (!options.token && !options.authenticated) {
    throw new AtlasError(`Scanning an organization needs GitHub code search; ${options.rateLimitAdvice ?? TOKEN_ADVICE}`);
  }
  const github = client(options);
  const { login } = await github.json<{ login: string }>(
    `${API}/users/${name.owner}`,
    `Organization or user not found: https://github.com/${name.owner}`,
  );
  const search = await searchCode(github, `user:${login}`);
  const warnings: string[] = [];
  if (search.total > SEARCH_LIMIT) {
    warnings.push(`code search lists at most ${SEARCH_LIMIT} files and found ${search.total}; some skills may be missing`);
  }
  if (search.incomplete) warnings.push('code search timed out before it looked everywhere; some skills may be missing');
  const byRepository = new Map<string, string[]>();
  for (const { path, repository } of search.items) {
    // Code search matches the file name in any case; only a SKILL.md makes a repository worth opening.
    if (path.split('/').at(-1) !== 'SKILL.md' || !repository) continue;
    byRepository.set(repository.full_name, [...(byRepository.get(repository.full_name) ?? []), path]);
  }
  const repositories = await Promise.all([...byRepository].map(([id, paths]) => openRepository(github, id, async () => paths)));
  return { organization: { id: login, url: `https://github.com/${login}` }, repositories, warnings };
}

/** The repository at its default branch's commit, with the paths `list` finds in it. */
async function openRepository(
  github: Client,
  name: string,
  list: (id: string, sha: string, warnings: string[]) => Promise<string[]>,
): Promise<Source> {
  const info = await github.json<{ full_name: string; default_branch: string }>(
    `${API}/repos/${name}`,
    `Repository not found: https://github.com/${name}`,
  );
  const id = info.full_name;
  const { sha } = await github.json<{ sha: string }>(`${API}/repos/${id}/commits/${encodePath(info.default_branch)}`);
  const warnings: string[] = [];
  const paths = await list(id, sha, warnings);
  const [organization, repo] = id.split('/');
  return {
    repository: { id, organization, name: repo, url: `https://github.com/${id}`, commit: sha },
    paths,
    warnings,
    read: (path) => github.raw(`${RAW}/${id}/${sha}/${encodePath(path)}`),
  };
}

/** Code search looks at the whole default branch. */
async function searchPaths(github: Client, id: string): Promise<string[]> {
  return [...new Set((await searchCode(github, `repo:${id}`)).items.map((item) => item.path))];
}

/** GitHub returns at most 1000 results for a search: ten pages. */
const SEARCH_LIMIT = 1000;

type SearchItem = { path: string; repository?: { full_name: string } };

/** Every file named SKILL.md (in any case) where `qualifier` says, 100 results a page. */
async function searchCode(github: Client, qualifier: string) {
  const items = new Map<string, SearchItem>(); // pages can repeat a result
  let total = 0;
  let incomplete = false;
  for (let page = 1; page <= SEARCH_LIMIT / 100; page++) {
    const result = await github.json<{ total_count: number; incomplete_results?: boolean; items: SearchItem[] }>(
      `${API}/search/code?q=filename:SKILL.md+${qualifier}&per_page=100&page=${page}`,
    );
    total = result.total_count;
    incomplete ||= result.incomplete_results === true;
    for (const item of result.items) items.set(`${item.repository?.full_name ?? ''}:${item.path}`, item);
    if (result.items.length < 100 || page * 100 >= result.total_count) break;
  }
  return { items: [...items.values()], total, incomplete };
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

/** The longest wait GitHub may ask for before the scan gives up, and how many times in a row. */
const MAX_WAIT_SECONDS = 120;
const MAX_RETRIES = 10;

const sleep = (seconds: number) => new Promise<void>((resolve) => setTimeout(resolve, seconds * 1000));

/**
 * How long GitHub asks to wait before the request is sent again, if it does: a secondary rate
 * limit answers `Retry-After`; a used-up primary limit, the time it resets at. Code search allows
 * only a few requests a minute, so an organization's pages of results soon run into both.
 */
export function retryDelay(response: Response, now = Date.now()): number | undefined {
  if (response.status !== 403 && response.status !== 429) return undefined;
  const after = Number(response.headers.get('retry-after'));
  if (after > 0) return after;
  const reset = Number(response.headers.get('x-ratelimit-reset'));
  if (response.headers.get('x-ratelimit-remaining') === '0' && reset > 0) return Math.max(1, Math.ceil(reset - now / 1000));
  return undefined;
}

function client({ fetch, token, authenticated, rateLimitAdvice = TOKEN_ADVICE, wait = sleep }: GitHubOptions) {
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const answers = new Map<string, Promise<unknown>>(); // the root tree is asked for once per skill root

  async function get(url: string, init?: { headers: Record<string, string> }): Promise<Response> {
    try {
      return await fetch(url, init);
    } catch (error) {
      throw new AtlasError(`Cannot reach GitHub: ${describe(error)}`);
    }
  }

  async function request(url: string, notFound: string): Promise<unknown> {
    let response = await get(url, { headers });
    for (let retry = 0; retry < MAX_RETRIES; retry++) {
      const delay = retryDelay(response);
      if (delay === undefined || delay > MAX_WAIT_SECONDS) break;
      await response.body?.cancel();
      await wait(delay);
      response = await get(url, { headers });
    }
    if (response.ok) return response.json();
    const body: unknown = await response.json().catch(() => undefined);
    const message = (body as { message?: unknown } | undefined)?.message;
    const text = typeof message === 'string' ? message : '';
    if (response.status === 404) throw new AtlasError(notFound);
    // 429 is always a rate limit; its message may only say "try again in 24s".
    if (response.status === 429 || (response.status === 403 && /rate limit/i.test(text))) {
      throw new AtlasError(`GitHub rate limit reached; ${token || authenticated ? 'try again in a minute' : rateLimitAdvice}`);
    }
    if (response.status === 401) throw new AtlasError('GitHub rejected the token in GITHUB_TOKEN');
    throw new AtlasError(`GitHub answered ${response.status} for ${url}${text && `: ${text}`}`);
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
      if (!response.ok) throw new AtlasError(`GitHub answered ${response.status} for ${url}`);
      return new Uint8Array(await response.arrayBuffer());
    },
  };
}

function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error ? `${error.message} (${error.cause.message})` : error.message;
}
