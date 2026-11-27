import { Unreachable } from './errors.ts';
import { findSkills, type SkillFile } from './find.ts';
import { sortSkills, type Owner, type Repository, type Skill } from './model.ts';
import { parseSkill } from './parse.ts';
import { mapLimit } from './pool.ts';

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

/** An organization's or user's repositories that have skills, sorted by name. */
export type OwnerSource = {
  owner: Owner;
  sources: Source[];
  /** What finding the repositories had to leave out. */
  warnings: string[];
};

export type ScanResult = { repository: Repository; skills: Skill[]; warnings: string[] };

export type OwnerScanResult = { owner: Owner; repositories: ScanResult[]; warnings: string[] };

/** How many repositories are read at the same time; each reads its skills at the same time. */
const PARALLEL_REPOSITORIES = 4;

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

/**
 * Every repository of the owner, scanned as one repository is, in the sources' order. A repository
 * whose files GitHub cannot be reached for is skipped with a warning, and the others are kept.
 */
export async function scanOwner(source: OwnerSource): Promise<OwnerScanResult> {
  const scanned = await mapLimit(source.sources, PARALLEL_REPOSITORIES, async (repository): Promise<ScanResult | string> => {
    try {
      return await scan(repository);
    } catch (error) {
      if (!(error instanceof Unreachable)) throw error;
      return `${repository.repository.id}: ${error.message}; skipped`;
    }
  });
  return {
    owner: source.owner,
    repositories: scanned.filter((item) => typeof item !== 'string'),
    warnings: [...source.warnings, ...scanned.filter((item) => typeof item === 'string')],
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
