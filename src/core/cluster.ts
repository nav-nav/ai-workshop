import { AtlasError } from './errors.ts';

export type ClusterInput = { name: string; description: string; repository?: string; id?: string };
export type Cluster = { cluster: string; skills: string[] };
/** A cluster with the scanned skills it holds, after checking Claude's answer. */
export type ResolvedCluster<T> = { cluster: string; skills: T[] };

/** The cluster that takes every skill Claude left out. */
export const OTHER = 'Other';

/**
 * A unique key for each skill, the one the prompt lists and Claude answers with: its name; if
 * another skill has the same name (in an organization, the same skill in several repositories),
 * `<repository>/<name>`; if that is not unique either, its id `<repository>:<path>`.
 */
export function clusterKeys(skills: ClusterInput[]): string[] {
  const countOf = (keys: string[]) => {
    const counts = new Map<string, number>();
    for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
    return counts;
  };
  const names = countOf(skills.map((s) => s.name));
  const qualified = skills.map((s) => (s.repository ? `${s.repository}/${s.name}` : s.name));
  const qualifiedCounts = countOf(qualified);
  return skills.map((s, i) => {
    if (names.get(s.name) === 1) return s.name;
    if (qualifiedCounts.get(qualified[i]) === 1) return qualified[i];
    return s.id ?? qualified[i];
  });
}

/** Builds the prompt that asks Claude to cluster the skills, each listed by its key. */
export function clusterPrompt(skills: ClusterInput[], keys: string[] = clusterKeys(skills)): string {
  const list = skills.map((s, i) => `- ${keys[i]}${s.description ? ` — ${s.description}` : ''}`).join('\n');
  return `Group these skills into clusters by their domain or purpose. Each skill must appear in exactly one cluster. Refer to each skill exactly as it is written before the dash. Output a JSON array and nothing else — no markdown fences, no commentary.

Skills:
${list}

Output format: [{"cluster": "Group Name", "skills": ["skill-name-1", "skill-name-2"]}]`;
}

/** Parses Claude's response into clusters. */
export function parseClusters(response: string): Cluster[] {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(response)?.[1];
  const text = fenced ?? response;
  const match = /\[[\s\S]*\]/.exec(text);
  if (!match) throw new AtlasError('Could not parse the clustering response as JSON');
  let parsed: unknown;
  try {
    parsed = JSON.parse(match[0]);
  } catch {
    throw new AtlasError('Could not parse the clustering response as JSON');
  }
  if (!Array.isArray(parsed)) throw new AtlasError('The clustering response is not an array');
  return parsed.map((item: { cluster?: unknown; skills?: unknown }) => {
    if (typeof item?.cluster !== 'string' || !Array.isArray(item.skills) || !item.skills.every((s) => typeof s === 'string')) {
      throw new AtlasError('Each cluster must have a "cluster" string and a "skills" array of strings');
    }
    return { cluster: item.cluster, skills: item.skills };
  });
}

/**
 * Checks Claude's clusters against the scanned skills, so that each skill is in exactly one
 * cluster: a key that is not a scanned skill is dropped, a skill listed again is kept only in its
 * first cluster, and the skills left out go to the `Other` cluster. Each is a warning. Clusters
 * left empty are dropped.
 */
export function resolveClusters<T>(clusters: Cluster[], skills: T[], keys: string[]): { clusters: ResolvedCluster<T>[]; warnings: string[] } {
  const byKey = new Map(keys.map((key, i) => [key, skills[i]]));
  const placed = new Set<string>();
  const warnings: string[] = [];
  const resolved: ResolvedCluster<T>[] = [];
  for (const cluster of clusters) {
    const members: T[] = [];
    for (const key of cluster.skills) {
      const skill = byKey.get(key);
      if (skill === undefined) warnings.push(`claude returned a skill that was not scanned, ignored: ${key}`);
      else if (placed.has(key)) warnings.push(`claude put ${key} in more than one cluster; kept in the first`);
      else {
        placed.add(key);
        members.push(skill);
      }
    }
    if (members.length > 0) resolved.push({ cluster: cluster.cluster, skills: members });
  }
  const missing = keys.filter((key) => !placed.has(key));
  if (missing.length > 0) {
    warnings.push(`claude left out ${missing.join(', ')}; listed under ${OTHER}`);
    const other = resolved.find((c) => c.cluster === OTHER);
    const members = missing.map((key) => byKey.get(key) as T);
    if (other) other.skills.push(...members);
    else resolved.push({ cluster: OTHER, skills: members });
  }
  return { clusters: resolved, warnings };
}
