import pg from "pg";
import type { StoredObservation } from "../domain/observation.js";
import type { StoredSession } from "../domain/types.js";
import type { SessionRepository } from "./sessions.js";

/**
 * PostgreSQL + pgvector repository. The Prisma schema in
 * prisma/schema.prisma is the data-model source of truth and the SQL
 * migration in prisma/migrations creates these tables; this repository
 * uses parameterized SQL directly because vector search
 * (embedding <=> query) is a pgvector operator Prisma cannot express
 * in its query API.
 *
 * NOTE: not yet integration-tested against a live database in the
 * build environment (no Docker/Postgres there). The SQL is covered by
 * unit tests for vector formatting and row mapping; live verification
 * happens on first `docker compose up` + migration run.
 */
export function toVectorLiteral(embedding: number[]): string {
  return `[${embedding.join(",")}]`;
}

export function parseVectorLiteral(value: string | null): number[] | undefined {
  if (!value) return undefined;
  return value
    .replace(/^\[|\]$/g, "")
    .split(",")
    .filter((part) => part.length > 0)
    .map(Number);
}

interface SessionRow {
  id: string;
  project_name: string;
  source: StoredSession["source"];
  status: StoredSession["status"];
  events: StoredSession["events"];
  transcript: string;
  redaction_count: number;
  created_at: Date;
}

interface ObservationRow {
  id: string;
  session_id: string;
  project_name: string;
  type: StoredObservation["type"];
  title: string;
  summary: string;
  tags: string[];
  confidence: number;
  provider: string;
  embedding: string | null;
  superseded_by: string | null;
  created_at: Date;
  similarity?: number;
}

export function mapSessionRow(row: SessionRow): StoredSession {
  return {
    id: row.id,
    projectName: row.project_name,
    source: row.source,
    status: row.status,
    events: row.events,
    transcript: row.transcript,
    redactionCount: row.redaction_count,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export function mapObservationRow(row: ObservationRow): StoredObservation {
  return {
    id: row.id,
    sessionId: row.session_id,
    projectName: row.project_name,
    type: row.type,
    title: row.title,
    summary: row.summary,
    tags: row.tags,
    confidence: row.confidence,
    provider: row.provider,
    embedding: parseVectorLiteral(row.embedding),
    supersededBy: row.superseded_by ?? undefined,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

const SESSION_SELECT = `
  SELECT s.id, p.name AS project_name, s.source, s.status, s.events,
         s.transcript, s.redaction_count, s.created_at
  FROM sessions s JOIN projects p ON p.id = s.project_id`;

const OBSERVATION_SELECT = `
  SELECT o.id, o.session_id, p.name AS project_name, o.type, o.title,
         o.summary, o.tags, o.confidence, o.provider,
         o.embedding::text AS embedding, o.superseded_by, o.created_at
  FROM observations o JOIN projects p ON p.id = o.project_id`;

export class PostgresSessionRepository implements SessionRepository {
  private readonly pool: pg.Pool;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString });
  }

  private async projectId(name: string): Promise<string> {
    const { rows } = await this.pool.query(
      `INSERT INTO projects (name) VALUES ($1)
       ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [name],
    );
    return rows[0].id;
  }

  async save(session: StoredSession): Promise<StoredSession> {
    const projectId = await this.projectId(session.projectName);
    await this.pool.query(
      `INSERT INTO sessions (id, project_id, source, status, events, transcript, redaction_count, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        session.id,
        projectId,
        session.source,
        session.status,
        JSON.stringify(session.events),
        session.transcript,
        session.redactionCount,
        session.createdAt,
      ],
    );
    return session;
  }

  async list(): Promise<StoredSession[]> {
    const { rows } = await this.pool.query(
      `${SESSION_SELECT} ORDER BY s.created_at DESC`,
    );
    return rows.map(mapSessionRow);
  }

  async getById(id: string): Promise<StoredSession | undefined> {
    const { rows } = await this.pool.query(`${SESSION_SELECT} WHERE s.id = $1`, [
      id,
    ]);
    return rows[0] ? mapSessionRow(rows[0]) : undefined;
  }

  async markProcessed(id: string): Promise<StoredSession | undefined> {
    await this.pool.query(`UPDATE sessions SET status = 'processed' WHERE id = $1`, [
      id,
    ]);
    return this.getById(id);
  }

  async saveObservations(
    observations: StoredObservation[],
  ): Promise<StoredObservation[]> {
    for (const observation of observations) {
      const projectId = await this.projectId(observation.projectName);
      await this.pool.query(
        `INSERT INTO observations
           (id, project_id, session_id, type, title, summary, tags, confidence, provider, embedding, superseded_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::vector, $11, $12)`,
        [
          observation.id,
          projectId,
          observation.sessionId,
          observation.type,
          observation.title,
          observation.summary,
          observation.tags,
          observation.confidence,
          observation.provider,
          observation.embedding
            ? toVectorLiteral(observation.embedding)
            : null,
          observation.supersededBy ?? null,
          observation.createdAt,
        ],
      );
    }
    return observations;
  }

  async listObservations(filter?: {
    projectName?: string;
    sessionId?: string;
    type?: string;
  }): Promise<StoredObservation[]> {
    const { rows } = await this.pool.query(
      `${OBSERVATION_SELECT}
       WHERE ($1::text IS NULL OR p.name = $1)
         AND ($2::uuid IS NULL OR o.session_id = $2)
         AND ($3::text IS NULL OR o.type::text = $3)
       ORDER BY o.created_at DESC`,
      [filter?.projectName ?? null, filter?.sessionId ?? null, filter?.type ?? null],
    );
    return rows.map(mapObservationRow);
  }

  async searchByEmbedding(
    queryEmbedding: number[],
    filter: { projectName?: string; type?: string },
    limit: number,
  ): Promise<Array<{ observation: StoredObservation; similarity: number }>> {
    // pgvector cosine distance: similarity = 1 - (embedding <=> query).
    const { rows } = await this.pool.query(
      `${OBSERVATION_SELECT.replace(
        "o.created_at",
        "o.created_at, 1 - (o.embedding <=> $1::vector) AS similarity",
      )}
       WHERE o.embedding IS NOT NULL
         AND o.superseded_by IS NULL
         AND ($2::text IS NULL OR p.name = $2)
         AND ($3::text IS NULL OR o.type::text = $3)
       ORDER BY o.embedding <=> $1::vector
       LIMIT $4`,
      [
        toVectorLiteral(queryEmbedding),
        filter.projectName ?? null,
        filter.type ?? null,
        limit,
      ],
    );
    return rows.map((row: ObservationRow) => ({
      observation: mapObservationRow(row),
      similarity: row.similarity ?? 0,
    }));
  }
  async getObservation(id: string): Promise<StoredObservation | undefined> {
    const { rows } = await this.pool.query(
      `${OBSERVATION_SELECT} WHERE o.id = $1`,
      [id],
    );
    return rows[0] ? mapObservationRow(rows[0]) : undefined;
  }

  async markSuperseded(id: string, supersededBy: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `UPDATE observations SET superseded_by = $2 WHERE id = $1`,
      [id, supersededBy],
    );
    return (rowCount ?? 0) > 0;
  }

  async saveFeedback(observationId: string, useful: boolean): Promise<boolean> {
    const exists = await this.getObservation(observationId);
    if (!exists) return false;
    await this.pool.query(
      `INSERT INTO feedback (observation_id, useful) VALUES ($1, $2)`,
      [observationId, useful],
    );
    return true;
  }

  async feedbackCounts(): Promise<
    Map<string, { useful: number; notUseful: number }>
  > {
    const { rows } = await this.pool.query(
      `SELECT observation_id,
              COUNT(*) FILTER (WHERE useful) AS useful,
              COUNT(*) FILTER (WHERE NOT useful) AS not_useful
       FROM feedback GROUP BY observation_id`,
    );
    const counts = new Map<string, { useful: number; notUseful: number }>();
    for (const row of rows) {
      counts.set(row.observation_id, {
        useful: Number(row.useful),
        notUseful: Number(row.not_useful),
      });
    }
    return counts;
  }
}
