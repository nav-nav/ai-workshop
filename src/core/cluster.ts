import { AtlasError } from './errors.ts';

export type ClusterInput = { name: string; description: string; repository?: string };
export type Cluster = { cluster: string; skills: string[] };

/** Builds the prompt that asks Claude to cluster the skills. */
export function clusterPrompt(skills: ClusterInput[]): string {
  const list = skills.map((s) => `- ${s.name}${s.description ? ` — ${s.description}` : ''}`).join('\n');
  return `Group these skills into clusters by their domain or purpose. Each skill must appear in exactly one cluster. Output a JSON array and nothing else — no markdown fences, no commentary.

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
  const parsed: unknown = JSON.parse(match[0]);
  if (!Array.isArray(parsed)) throw new AtlasError('The clustering response is not an array');
  return parsed.map((item: { cluster?: string; skills?: string[] }) => {
    if (typeof item.cluster !== 'string' || !Array.isArray(item.skills)) {
      throw new AtlasError('Each cluster must have a "cluster" string and a "skills" array');
    }
    return { cluster: item.cluster, skills: item.skills };
  });
}
