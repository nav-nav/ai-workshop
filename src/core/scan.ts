import { findSkills, type SkillFile } from './find.ts';
import { sortRepositories, sortSkills, type Organization, type Repository, type Skill } from './model.ts';
import { parseSkill } from './parse.ts';

/** A repository to scan: its files, and how to read them. */
export type Source = {
  repository: Repository;
  /** Every file path, relative to the repository root. */
  paths: string[];
  /** What listing the files had to leave out. */
  warnings: string[];
  /** The file's bytes, or undefined if it is not there. */
  read(path: string): Promise<Uint8Array | undefined>;
};

export type ScanResult = { repository: Repository; skills: Skill[]; warnings: string[] };

/** An organization to scan: its repositories that may have skills, each a source of its own. */
export type OrganizationSource = {
  organization: Organization;
  repositories: Source[];
  /** What listing the repositories had to leave out. */
  warnings: string[];
};

export type OrganizationScanResult = {
  organization: Organization;
  /** Sorted by id; only the repositories with at least one skill. */
  repositories: ScanResult[];
  /** Each repository's warnings start with its id. */
  warnings: string[];
};

/** fetch → find → parse. Nothing is stored: the result is all there is. */
export async function scan(source: Source): Promise<ScanResult> {
  const files = findSkills(source.paths, source.repository.name);
  // The files are read at the same time: on GitHub, each one is a request.
  const results = await Promise.all(files.map((file) => readSkill(source, file)));
  return {
    repository: source.repository,
    skills: sortSkills(results.flatMap((result) => (result.skill ? [result.skill] : []))),
    warnings: [...source.warnings, ...results.flatMap((result) => (result.warning ? [result.warning] : []))],
  };
}

async function readSkill(source: Source, file: SkillFile): Promise<{ skill?: Skill; warning?: string }> {
  const bytes = await source.read(file.path);
  if (!bytes) return { warning: `${file.path}: listed, but not found at the scanned commit; skipped` };
  const parsed = parseSkill(new TextDecoder().decode(bytes));
  const skill: Skill = {
    id: `${source.repository.id}:${file.path}`,
    repository: source.repository.id,
    path: file.path,
    name: parsed.name ?? file.name,
    description: parsed.description,
    commit: source.repository.commit,
    copies: file.copies,
    body: parsed.body,
  };
  return { skill, warning: parsed.warning && `${file.path}: ${parsed.warning}` };
}

/** Each repository, scanned at the same time as the others. */
export async function scanOrganization(source: OrganizationSource): Promise<OrganizationScanResult> {
  const results = sortRepositories(await Promise.all(source.repositories.map(scan)));
  return {
    organization: source.organization,
    repositories: results.filter((result) => result.skills.length > 0),
    warnings: [...source.warnings, ...results.flatMap((result) => result.warnings.map((warning) => `${result.repository.id}: ${warning}`))],
  };
}
