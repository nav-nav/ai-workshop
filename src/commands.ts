// The skill-atlas commands. The same code serves the Node CLI and the browser
// terminal: everything that differs between them comes in through the context.
import { clusterPrompt, parseClusters, type Cluster } from './core/cluster.ts';
import { AtlasError } from './core/errors.ts';
import { skillLink, type Owner, type Repository, type Skill } from './core/model.ts';
import { scan, scanOwner, type OwnerSource, type ScanResult, type Source } from './core/scan.ts';

export type Context = {
  /** Opens what the user asked to scan: a repository, or an organization's or user's repositories. */
  open(input: string): Promise<Source | OwnerSource>;
  print(text: string): void;
  /** Errors and warnings. */
  error(text: string): void;
  /** Asks Claude to answer a prompt; required for the cluster command. */
  ask?(prompt: string): Promise<string>;
};

const usage = `Usage: skill-atlas <command>

  scan <GitHub URL | directory>      find every SKILL.md in a repository, or in every
                                     repository of a GitHub organization or user, and print it
  cluster <GitHub URL | directory>   scan, then group the skills into clusters with claude -p
  help                               show this help`;

/** Runs one command; returns its exit code. */
export async function run(args: string[], context: Context): Promise<number> {
  const [command = 'help', ...rest] = args;
  try {
    if (command === 'scan') await scanCommand(rest, context);
    else if (command === 'cluster') await clusterCommand(rest, context);
    else if (command === 'help') context.print(usage);
    else throw new AtlasError(`Unknown command: ${command}\n\n${usage}`);
    return 0;
  } catch (error) {
    if (!(error instanceof AtlasError)) throw error;
    context.error(error.message);
    return 1;
  }
}

async function scanCommand(args: string[], context: Context) {
  if (args.length !== 1) throw new AtlasError('Usage: skill-atlas scan <GitHub URL | directory>');
  const opened = await context.open(args[0]);
  if ('sources' in opened) return printOwner(await scanOwner(opened), context);
  const result = await scan(opened);
  printRepository(result.repository, result.skills, context);
  for (const warning of result.warnings) context.error(`warning: ${warning}`);
}

async function clusterCommand(args: string[], context: Context) {
  if (args.length !== 1) throw new AtlasError('Usage: skill-atlas cluster <GitHub URL | directory>');
  if (!context.ask) throw new AtlasError('claude is not available');
  const opened = await context.open(args[0]);
  if ('sources' in opened) {
    const result = await scanOwner(opened);
    const allSkills = result.repositories.flatMap((r) => r.skills.map((s) => ({ ...s, repository: r.repository.id })));
    if (allSkills.length === 0) {
      context.print(`${result.owner.login} · 0 skills`);
      return;
    }
    const clusters = await askClusters(allSkills, context.ask);
    const skillsByName = new Map(allSkills.map((s) => [s.name, s]));
    const total = allSkills.length;
    context.print(`${result.owner.login} · ${count(total, 'skill', 'skills')} · ${count(clusters.length, 'cluster', 'clusters')}`);
    printClusters(clusters, skillsByName, context);
    for (const warning of result.warnings) context.error(`warning: ${warning}`);
    for (const r of result.repositories) {
      for (const warning of r.warnings) context.error(`warning: ${r.repository.id}: ${warning}`);
    }
  } else {
    const result = await scan(opened);
    if (result.skills.length === 0) {
      context.print(`${result.repository.id} · 0 skills`);
      return;
    }
    const clusters = await askClusters(result.skills, context.ask);
    const skillsByName = new Map(result.skills.map((s) => [s.name, s]));
    context.print(`${result.repository.id} · ${count(result.skills.length, 'skill', 'skills')} · ${count(clusters.length, 'cluster', 'clusters')}`);
    printClusters(clusters, skillsByName, context);
    for (const warning of result.warnings) context.error(`warning: ${warning}`);
  }
}

async function askClusters(skills: { name: string; description: string }[], ask: (prompt: string) => Promise<string>): Promise<Cluster[]> {
  const prompt = clusterPrompt(skills);
  const response = await ask(prompt);
  return parseClusters(response);
}

function printClusters(clusters: Cluster[], skillsByName: Map<string, Skill>, context: Context) {
  for (const cluster of clusters) {
    context.print('');
    context.print(cluster.cluster);
    for (const name of cluster.skills) {
      const skill = skillsByName.get(name);
      if (skill) {
        context.print(skill.description ? `  ${skill.name} — ${firstSentence(skill.description)}` : `  ${skill.name}`);
      } else {
        context.print(`  ${name}`);
      }
    }
  }
}

/**
 * `<owner> · N repositories · M skills`, then each repository as a scan of it prints it, after a
 * blank line. Warnings about a repository start with its name.
 */
function printOwner({ owner, repositories, warnings }: { owner: Owner; repositories: ScanResult[]; warnings: string[] }, context: Context) {
  const skills = repositories.reduce((sum, result) => sum + result.skills.length, 0);
  context.print(`${owner.login} · ${count(repositories.length, 'repository', 'repositories')} · ${count(skills, 'skill', 'skills')}`);
  for (const result of repositories) {
    context.print('');
    printRepository(result.repository, result.skills, context);
  }
  for (const warning of warnings) context.error(`warning: ${warning}`);
  for (const result of repositories) {
    for (const warning of result.warnings) context.error(`warning: ${result.repository.id}: ${warning}`);
  }
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** `<owner>/<repo> · N skills`, then each skill's name, first sentence and link. */
function printRepository(repository: Repository, skills: Skill[], { print }: Context) {
  print(`${repository.id} · ${count(skills.length, 'skill', 'skills')}`);
  for (const skill of skills) {
    print(skill.description ? `${skill.name} — ${firstSentence(skill.description)}` : skill.name);
    print(`  ${skillLink(repository, skill)}`);
    if (skill.copies.length > 0) print(`  also in ${skill.copies.join(', ')}`);
  }
}

function firstSentence(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return /^.*?[.!?](?=\s|$)/.exec(line)?.[0] ?? line;
}
