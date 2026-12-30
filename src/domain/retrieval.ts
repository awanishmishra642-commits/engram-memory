import type { StoredObservation } from "./observation.js";

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export interface ScoredObservation {
  observation: StoredObservation;
  /** Raw cosine similarity between query and memory embeddings. */
  similarity: number;
  /** Final ranking score after confidence + recency weighting. */
  score: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Ranking: semantic similarity dominates, but a high-confidence recent
 * memory should beat a slightly-more-similar stale one.
 *   score = 0.75 * similarity + 0.15 * confidence + 0.10 * recency
 * Recency decays with a 30-day half-life. Weights are explicit and
 * tunable — the eval step will measure whether they help.
 */
export function rankObservations(
  candidates: Array<{ observation: StoredObservation; similarity: number }>,
  now: Date = new Date(),
  feedback: Map<string, { useful: number; notUseful: number }> = new Map(),
): ScoredObservation[] {
  return candidates
    .map(({ observation, similarity }) => {
      const ageDays = Math.max(
        0,
        (now.getTime() - new Date(observation.createdAt).getTime()) / DAY_MS,
      );
      const recency = Math.pow(0.5, ageDays / 30);
      // Feedback nudges ranking: each "useful" +0.05 (cap +0.15),
      // each "not useful" -0.10 (cap -0.30). Negative feedback weighs
      // more because a wrong memory actively misleads the next session.
      const counts = feedback.get(observation.id) ?? { useful: 0, notUseful: 0 };
      const feedbackBoost =
        Math.min(counts.useful * 0.05, 0.15) -
        Math.min(counts.notUseful * 0.1, 0.3);
      const score =
        0.75 * similarity +
        0.15 * observation.confidence +
        0.1 * recency +
        feedbackBoost;
      return { observation, similarity, score };
    })
    .sort((a, b) => b.score - a.score);
}

/** Rough token estimate: ~4 characters per token for English text. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export interface ContextPack {
  text: string;
  memories: ScoredObservation[];
  estimatedTokens: number;
  tokenBudget: number;
}

/**
 * Build the context pack injected into a new session: ranked memories
 * rendered as compact markdown, trimmed to a token budget so memory
 * never crowds out the actual task. Highest-ranked memories are kept
 * first; a memory that does not fit is skipped, not truncated
 * mid-sentence.
 */
export function buildContextPack(
  ranked: ScoredObservation[],
  projectName: string,
  tokenBudget = 800,
): ContextPack {
  const header = `## Project memory: ${projectName}\nRelevant memories from previous coding sessions. Treat them as prior context; verify against the current code before acting on them.\n`;
  let text = header;
  const included: ScoredObservation[] = [];

  for (const entry of ranked) {
    const { observation } = entry;
    const block = `\n- [${observation.type}] **${observation.title}** — ${observation.summary}${
      observation.tags.length ? ` (tags: ${observation.tags.join(", ")})` : ""
    }`;
    if (estimateTokens(text + block) > tokenBudget) continue;
    text += block;
    included.push(entry);
  }

  if (included.length === 0) {
    text += "\nNo relevant memories found.";
  }

  return {
    text,
    memories: included,
    estimatedTokens: estimateTokens(text),
    tokenBudget,
  };
}
