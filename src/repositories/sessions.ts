import type { StoredSession } from "../domain/types.js";

/**
 * Repository interface: the API depends on this, not on a database.
 * Day 1 ships the in-memory implementation so the capture loop can be
 * tested with zero setup; the Prisma/Postgres implementation replaces
 * it next without touching the routes.
 */
export interface SessionRepository {
  save(session: StoredSession): Promise<StoredSession>;
  list(): Promise<StoredSession[]>;
  getById(id: string): Promise<StoredSession | undefined>;
}

export class InMemorySessionRepository implements SessionRepository {
  private readonly sessions = new Map<string, StoredSession>();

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
}
