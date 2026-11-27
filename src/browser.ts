// The browser entry: the same commands, printed into the page. GitHub is reached through the
// server that served the page, which adds its GITHUB_TOKEN (src/serve.ts); without that server,
// directly and without a token. No Node APIs here.
import { run } from './commands.ts';
import { openGitHubUrl, type Fetch, type GitHubOptions } from './core/github.ts';
import { skillLink, type Owner, type Repository } from './core/model.ts';
import { scan, scanOwner, type ScanResult } from './core/scan.ts';

export type BrowserOptions = {
  /** The page's own fetch by default: the server that served the page, and live GitHub. */
  fetch?: Fetch;
};

/** What the web server answers the page; src/serve.ts implements it. */
export const SERVER = {
  /** `{ token: boolean }`: whether the server has a GITHUB_TOKEN. Never the token. */
  config: '/api/config',
  /** `?url=<GitHub URL>`: GitHub's answer, with the server's token for api.github.com. */
  github: '/api/github',
  /** Required on `github`, so that another site cannot make the request from a browser. */
  header: 'X-Skill-Atlas',
} as const;

/** The page cannot read environment variables; the server that serves it can, from `.env` too. */
const RATE_LIMIT_ADVICE = 'set GITHUB_TOKEN in .env at the project root, then restart npm run serve';

export type WebSkill = {
  name: string;
  description: string;
  link: string;
  path: string;
  copies: string[];
  body: string;
};

export type WebScanResult = {
  repository: Repository;
  skills: WebSkill[];
  warnings: string[];
};

/** An organization's or user's repositories that have skills, each as one repository's scan. */
export type WebOwnerResult = {
  owner: Owner;
  repositories: WebScanResult[];
  /** About the owner's scan as a whole; each repository has its own. */
  warnings: string[];
};

export function createBrowserBackend(options: BrowserOptions = {}) {
  const live = options.fetch ?? ((url, init) => fetch(url, init));
  // Asked on every scan, so a server restarted with a token is used without reloading the page.
  const open = async (input: string) => openGitHubUrl(input, await connect(live));

  return {
    /** Runs a typed command line, such as `skill-atlas scan <URL>`, and returns what it printed. */
    async run(commandLine: string): Promise<string> {
      const output: string[] = [];
      const write = (text: string) => output.push(text);
      try {
        await run(words(commandLine), { open, print: write, error: write });
      } catch (error) {
        write(`Unexpected error: ${error instanceof Error ? error.message : String(error)}`);
      }
      return output.join('\n');
    },

    /**
     * Scans a GitHub repository URL, or an organization's or user's, and returns structured
     * results with SKILL.md bodies.
     */
    async scan(url: string): Promise<WebScanResult | WebOwnerResult> {
      const opened = await open(url);
      if (!('sources' in opened)) return webResult(await scan(opened));
      const result = await scanOwner(opened);
      return { owner: result.owner, repositories: result.repositories.map(webResult), warnings: result.warnings };
    },
  };
}

function webResult(result: ScanResult): WebScanResult {
  const skills: WebSkill[] = result.skills.map((skill) => ({
    name: skill.name,
    description: skill.description,
    link: skillLink(result.repository, skill),
    path: skill.path,
    copies: skill.copies,
    body: skill.body ?? '',
  }));
  return { repository: result.repository, skills, warnings: result.warnings };
}

/** Through the server that served the page, if there is one; otherwise straight to GitHub. */
async function connect(live: Fetch): Promise<GitHubOptions> {
  let token: boolean;
  try {
    const response = await live(SERVER.config);
    if (!response.ok) throw new Error(`${SERVER.config} answered ${response.status}`);
    token = ((await response.json()) as { token?: unknown }).token === true;
  } catch {
    return { fetch: live, rateLimitAdvice: RATE_LIMIT_ADVICE };
  }
  return {
    fetch: (url, init) => live(`${SERVER.github}?url=${encodeURIComponent(url)}`, {
      headers: { ...init?.headers, [SERVER.header]: '1' },
    }),
    authenticated: token,
    rateLimitAdvice: RATE_LIMIT_ADVICE,
  };
}

/** The words of a command line; the leading `$` and `skill-atlas` are optional. */
function words(commandLine: string): string[] {
  const words = commandLine.trim().split(/\s+/).filter(Boolean);
  if (words[0] === '$') words.shift();
  if (words[0] === 'skill-atlas') words.shift();
  return words;
}
