import {
  dedupeObservations,
  toStoredObservations,
  type ExtractedObservation,
  type StoredObservation,
} from "./domain/observation.js";
import {
  buildContextPack,
  rankObservations,
  type ContextPack,
  type ScoredObservation,
} from "./domain/retrieval.js";
import { captureSession } from "./domain/session.js";
import type { SessionImport, StoredSession } from "./domain/types.js";
import type { EmbeddingProvider } from "./embeddings/provider.js";
import type { ExtractionProvider } from "./extraction/provider.js";
import type { SessionRepository } from "./repositories/sessions.js";

/**
 * Core Engram operations, shared by the HTTP API, the MCP server, and
 * (through the API) the CLI. One implementation of the pipeline means
 * every surface gets the same redaction, dedupe, and ranking rules.
 */
export class EngramService {
  constructor(
    readonly repository: SessionRepository,
    readonly extractor: ExtractionProvider,
    readonly embedder: EmbeddingProvider,
  ) {}

  async capture(input: SessionImport): Promise<StoredSession> {
    return this.repository.save(captureSession(input));
  }

  async processSession(sessionId: string): Promise<
    | { error: "session_not_found" }
    | {
        session: StoredSession;
        observations: StoredObservation[];
        alreadyProcessed?: boolean;
        duplicatesDropped?: number;
        crossSessionDuplicates?: number;
      }
  > {
    const session = await this.repository.getById(sessionId);
    if (!session) return { error: "session_not_found" };

    if (session.status === "processed") {
      const observations = await this.repository.listObservations({
        sessionId: session.id,
      });
      return { session, observations, alreadyProcessed: true };
    }

    const extracted = await this.extractor.extract({
      projectName: session.projectName,
      transcript: session.transcript,
      events: session.events,
    });
    const { kept, dropped } = dedupeObservations(extracted);
    const stored = await this.embedAndDedupe(
      toStoredObservations(kept, session.id, session.projectName, this.extractor.name),
      session.projectName,
    );
    const observations = await this.repository.saveObservations(stored.fresh);
    const updated = (await this.repository.markProcessed(session.id)) ?? session;
    return {
      session: updated,
      observations,
      duplicatesDropped: dropped,
      crossSessionDuplicates: stored.duplicates,
    };
  }

  /** Capture a session and immediately extract its memories. */
  async captureAndProcess(input: SessionImport) {
    const session = await this.capture(input);
    return this.processSession(session.id);
  }

  /**
   * Save one memory directly (agent calls save_memory mid-session).
   * The text is redacted like any captured content, embedded, and
   * skipped if a near-identical memory already exists.
   */
  async saveMemory(input: {
    projectName: string;
    observation: ExtractedObservation;
    /** When set, the named older memory is marked superseded by this one. */
    supersedesId?: string;
  }): Promise<{ saved: boolean; observation?: StoredObservation; duplicateOf?: string }> {
    const { redactSecrets } = await import("./domain/redact.js");
    const observation: ExtractedObservation = {
      ...input.observation,
      title: redactSecrets(input.observation.title).text,
      summary: redactSecrets(input.observation.summary).text,
    };
    // Direct saves attach to a synthetic session so provenance is kept.
    const session = await this.capture({
      projectName: input.projectName,
      source: "mcp",
      events: [{ kind: "decision", content: observation.summary }],
    });
    const stored = await this.embedAndDedupe(
      toStoredObservations([observation], session.id, input.projectName, "manual"),
      input.projectName,
    );
    if (stored.fresh.length === 0) {
      return { saved: false, duplicateOf: stored.duplicateIds[0] };
    }
    const [saved] = await this.repository.saveObservations(stored.fresh);
    await this.repository.markProcessed(session.id);
    if (input.supersedesId) {
      await this.repository.markSuperseded(input.supersedesId, saved.id);
    }
    return { saved: true, observation: saved };
  }

  private async embedAndDedupe(
    stored: StoredObservation[],
    projectName: string,
  ): Promise<{ fresh: StoredObservation[]; duplicates: number; duplicateIds: string[] }> {
    if (stored.length === 0) return { fresh: [], duplicates: 0, duplicateIds: [] };
    const vectors = await this.embedder.embedDocuments(
      stored.map((o) => `${o.title}. ${o.summary} ${o.tags.join(" ")}`),
    );
    stored.forEach((observation, i) => {
      observation.embedding = vectors[i];
    });

    const fresh: StoredObservation[] = [];
    const duplicateIds: string[] = [];
    for (const observation of stored) {
      const [nearest] = await this.repository.searchByEmbedding(
        observation.embedding!,
        { projectName, type: observation.type },
        1,
      );
      if (nearest && nearest.similarity >= 0.92) {
        duplicateIds.push(nearest.observation.id);
      } else {
        fresh.push(observation);
      }
    }
    return { fresh, duplicates: duplicateIds.length, duplicateIds };
  }

  async search(input: {
    query: string;
    projectName?: string;
    type?: string;
    limit?: number;
  }): Promise<ScoredObservation[]> {
    const limit = Math.min(Math.max(input.limit ?? 10, 1), 50);
    const queryEmbedding = await this.embedder.embedQuery(input.query);
    const candidates = await this.repository.searchByEmbedding(
      queryEmbedding,
      { projectName: input.projectName, type: input.type },
      limit * 3,
    );
    const feedback = await this.repository.feedbackCounts();
    return rankObservations(candidates, new Date(), feedback)
      .filter((entry) => entry.similarity > 0.05)
      .slice(0, limit);
  }

  /** Record useful/not-useful feedback; it nudges future ranking. */
  async feedback(
    observationId: string,
    useful: boolean,
  ): Promise<{ ok: boolean }> {
    return { ok: await this.repository.saveFeedback(observationId, useful) };
  }

  async contextPack(input: {
    query: string;
    projectName?: string;
    tokenBudget?: number;
    limit?: number;
  }): Promise<ContextPack> {
    const ranked = await this.search(input);
    return buildContextPack(
      ranked,
      input.projectName ?? "all projects",
      Math.min(Math.max(input.tokenBudget ?? 800, 100), 8000),
    );
  }
}

export function stripEmbedding<T extends { embedding?: number[] }>(
  observation: T,
): Omit<T, "embedding"> {
  const { embedding: _embedding, ...rest } = observation;
  return rest;
}
