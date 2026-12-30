import { randomUUID } from "node:crypto";
import { z } from "zod";
import { observationTypes, type ObservationType } from "./types.js";

/**
 * One long-term memory extracted from a session. This schema is the
 * contract with the LLM: whatever the model returns is validated
 * against it before anything is stored, so a malformed or hallucinated
 * shape can never enter the memory store.
 */
export const extractedObservationSchema = z.object({
  type: z.enum(observationTypes),
  title: z.string().min(3).max(120),
  summary: z.string().min(10).max(1_000),
  tags: z.array(z.string().min(1).max(40)).max(8).default([]),
  confidence: z.number().min(0).max(1).default(0.5),
});

export const extractionResultSchema = z.object({
  observations: z.array(extractedObservationSchema).max(50),
});

export type ExtractedObservation = z.infer<typeof extractedObservationSchema>;

export interface StoredObservation extends ExtractedObservation {
  id: string;
  sessionId: string;
  projectName: string;
  /** Which extractor produced this: "groq" or "stub" (offline demo). */
  provider: string;
  /** 384-dim embedding of title + summary + tags (Day 3). */
  embedding?: number[];
  /** Set when a newer memory replaces this one (stale-memory handling). */
  supersededBy?: string;
  createdAt: string;
}

export function toStoredObservations(
  extracted: ExtractedObservation[],
  sessionId: string,
  projectName: string,
  provider: string,
): StoredObservation[] {
  const now = new Date().toISOString();
  return extracted.map((observation) => ({
    ...observation,
    id: randomUUID(),
    sessionId,
    projectName,
    provider,
    createdAt: now,
  }));
}

function tokenSet(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((word) => word.length > 2),
  );
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) if (b.has(token)) intersection += 1;
  return intersection / (a.size + b.size - intersection);
}

/**
 * Drop near-duplicate observations from a single extraction.
 * LLMs often restate the same decision two ways; storing both would
 * pollute retrieval later. Same type + >=0.85 token overlap = duplicate.
 * (Cross-session dedupe against stored memories comes with embeddings.)
 */
export function dedupeObservations(
  observations: ExtractedObservation[],
): { kept: ExtractedObservation[]; dropped: number } {
  const kept: ExtractedObservation[] = [];
  const keptTokens: Array<{ type: ObservationType; tokens: Set<string> }> = [];
  let dropped = 0;

  for (const observation of observations) {
    const tokens = tokenSet(`${observation.title} ${observation.summary}`);
    const isDuplicate = keptTokens.some(
      (entry) =>
        entry.type === observation.type && jaccard(entry.tokens, tokens) >= 0.85,
    );
    if (isDuplicate) {
      dropped += 1;
    } else {
      kept.push(observation);
      keptTokens.push({ type: observation.type, tokens });
    }
  }
  return { kept, dropped };
}
