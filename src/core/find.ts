/** A skill found in a repository: its SKILL.md, its name and its copies. */
export type SkillFile = { path: string; name: string; copies: string[] };

/** Where agents keep a repository's own skills. */
export const SKILL_ROOTS = ['.agents/skills', '.claude/skills', '.github/skills', 'agent/skills'];

/**
 * Every file named exactly SKILL.md, named after its directory (a SKILL.md at the
 * root after the repository). When the same name appears more than once, the copy
 * inside a known skill root wins and the others are listed as copies.
 */
export function findSkills(paths: string[], repositoryName: string): SkillFile[] {
  const skillPaths = [...new Set(paths.filter((path) => path.split('/').at(-1) === 'SKILL.md'))].sort();
  const groups = new Map<string, string[]>();
  for (const path of skillPaths) {
    const name = path.split('/').at(-2) ?? repositoryName;
    const existing = groups.get(name);
    if (existing) existing.push(path);
    else groups.set(name, [path]);
  }
  return [...groups.values()].map((group) => {
    // Prefer a path inside a known skill root as the primary.
    const primary = group.find((p) => SKILL_ROOTS.some((root) => p.startsWith(root + '/'))) ?? group[0];
    const copies = group.filter((p) => p !== primary);
    return { path: primary, name: primary.split('/').at(-2) ?? repositoryName, copies };
  });
}
