// The browser entry: the same commands, printed into the page, over live GitHub without a
// token. No Node APIs here.
import { run } from './commands.ts';
import { openGitHub, type Fetch } from './core/github.ts';
import { skillLink, type Repository, type Skill } from './core/model.ts';
import { parseSkill } from './core/parse.ts';
import { scan, type ScanResult } from './core/scan.ts';

export type BrowserOptions = {
  /** Live GitHub; the page's own fetch by default. */
  fetch?: Fetch;
};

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

export function createBrowserBackend(options: BrowserOptions = {}) {
  const live = options.fetch ?? ((url, init) => fetch(url, init));
  const open = (input: string) => openGitHub(input, { fetch: live });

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

    /** Scans a GitHub URL and returns structured results with SKILL.md bodies. */
    async scan(url: string): Promise<WebScanResult> {
      const source = await open(url);
      const result = await scan(source);
      const skills: WebSkill[] = await Promise.all(
        result.skills.map(async (skill) => {
          const bytes = await source.read(skill.path);
          const parsed = bytes ? parseSkill(new TextDecoder().decode(bytes)) : { body: '', description: '' };
          return {
            name: skill.name,
            description: skill.description,
            link: skillLink(result.repository, skill),
            path: skill.path,
            copies: skill.copies,
            body: parsed.body,
          };
        }),
      );
      return { repository: result.repository, skills, warnings: result.warnings };
    },
  };
}

/** The words of a command line; the leading `$` and `skill-atlas` are optional. */
function words(commandLine: string): string[] {
  const words = commandLine.trim().split(/\s+/).filter(Boolean);
  if (words[0] === '$') words.shift();
  if (words[0] === 'skill-atlas') words.shift();
  return words;
}
