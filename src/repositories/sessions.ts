import type { StoredObservation } from "../domain/observation.js";
import { cosineSimilarity } from "../domain/retrieval.js";
import type { StoredSession } from "../domain/types.js";

/**
 * Repository interface: the API depends on this, not on a database.
 * The in-memory implementation lets the full loop be tested with zero
 * setup; the Prisma/Postgres implementation replaces it without
 * touching the routes or domain code.
 */
export interface SessionRepository {
  save(session: StoredSession): Promise<StoredSession>;
  list(): Promise<StoredSession[]>;
  getById(id: string): Promise<StoredSession | undefined>;
  /** Flip a session to "processed" after extraction succeeds. */
  markProcessed(id: string): Promise<StoredSession | undefined>;
  saveObservations(
    observations: StoredObservation[],
  ): Promise<StoredObservation[]>;
  listObservations(filter?: {
    projectName?: string;
    sessionId?: string;
    type?: string;
  }): Promise<StoredObservation[]>;
  /**
   * Vector search: nearest observations to a query embedding.
   * Superseded memories are excluded. In Postgres this is one
   * pgvector cosine query; in memory it is a linear scan.
   */
  searchByEmbedding(
    queryEmbedding: number[],
    filter: { projectName?: string; type?: string },
    limit: number,
  ): Promise<Array<{ observation: StoredObservation; similarity: number }>>;
}

export class InMemorySessionRepository implements SessionRepository {
  private readonly sessions = new Map<string, StoredSession>();
  private readonly observations: StoredObservation[] = [];

  async save(session: StoredSession): Promise<StoredSession> {
    this.sessions.set(session.id, session);
    return session;
  }

  async list(): Promise<StoredSession[]> {
    return [...this.sessions.values()].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
  }

  async getById(id: string): Promise<StoredSession | undefined> {
    return this.sessions.get(id);
  }

  async markProcessed(id: string): Promise<StoredSession | undefined> {
    const session = this.sessions.get(id);
    if (!session) return undefined;
    const updated = { ...session, status: "processed" as const };
    this.sessions.set(id, updated);
    return updated;
  }

  async saveObservations(
    observations: StoredObservation[],
  ): Promise<StoredObservation[]> {
    this.observations.push(...observations);
    return observations;
  }

  async listObservations(filter?: {
    projectName?: string;
    sessionId?: string;
    type?: string;
  }): Promise<StoredObservation[]> {
    return this.observations.filter(
      (observation) =>
        (!filter?.projectName ||
          observation.projectName === filter.projectName) &&
        (!filter?.sessionId || observation.sessionId === filter.sessionId) &&
        (!filter?.type || observation.type === filter.type),
    );
  }

  async searchByEmbedding(
    queryEmbedding: number[],
    filter: { projectName?: string; type?: string },
    limit: number,
  ): Promise<Array<{ observation: StoredObservation; similarity: number }>> {
    return this.observations
      .filter(
        (observation) =>
          observation.embedding &&
          !observation.supersededBy &&
          (!filter.projectName ||
            observation.projectName === filter.projectName) &&
          (!filter.type || observation.type === filter.type),
      )
      .map((observation) => ({
        observation,
        similarity: cosineSimilarity(queryEmbedding, observation.embedding!),
      }))
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, limit);
  }
}
