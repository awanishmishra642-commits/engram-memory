import cors from "cors";
import express, { type Express } from "express";
import {
  dedupeObservations,
  toStoredObservations,
} from "./domain/observation.js";
import { captureSession } from "./domain/session.js";
import { sessionImportSchema } from "./domain/types.js";
import {
  buildContextPack,
  rankObservations,
} from "./domain/retrieval.js";
import {
  EmbeddingError,
  StubEmbeddingProvider,
  type EmbeddingProvider,
} from "./embeddings/provider.js";
import {
  ExtractionError,
  StubExtractionProvider,
  type ExtractionProvider,
} from "./extraction/provider.js";
import type { SessionRepository } from "./repositories/sessions.js";

export function createApp(
  sessions: SessionRepository,
  extractor: ExtractionProvider = new StubExtractionProvider(),
  embedder: EmbeddingProvider = new StubEmbeddingProvider(),
): Express {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "2mb" }));

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "engram-memory" });
  });

  /**
   * Capture a coding session: validation + secret redaction + storage.
   * The session lands as "captured"; extraction is a separate step so
   * a slow or failing LLM never blocks capture.
   */
  app.post("/sessions/import", async (req, res) => {
    const parsed = sessionImportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "invalid_session_import",
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      });
      return;
    }

    const session = await sessions.save(captureSession(parsed.data));
    res.status(201).json(session);
  });

  /**
   * Extract observations from a captured session.
   * Idempotent: processing an already-processed session returns the
   * existing observations instead of paying for another LLM call or
   * storing duplicates. On extraction failure the session stays
   * "captured" so it can be retried.
   */
  app.post("/sessions/:id/process", async (req, res) => {
    const session = await sessions.getById(req.params.id);
    if (!session) {
      res.status(404).json({ error: "session_not_found" });
      return;
    }

    if (session.status === "processed") {
      const observations = await sessions.listObservations({
        sessionId: session.id,
      });
      res.json({
        session,
        observations: observations.map(({ embedding: _e, ...rest }) => rest),
        alreadyProcessed: true,
      });
      return;
    }

    try {
      const extracted = await extractor.extract({
        projectName: session.projectName,
        transcript: session.transcript,
        events: session.events,
      });
      const { kept, dropped } = dedupeObservations(extracted);
      const stored = toStoredObservations(
        kept,
        session.id,
        session.projectName,
        extractor.name,
      );
      // Embed each observation so it can be retrieved semantically.
      const vectors = await embedder.embedDocuments(
        stored.map(
          (o) => `${o.title}. ${o.summary} ${o.tags.join(" ")}`,
        ),
      );
      stored.forEach((observation, i) => {
        observation.embedding = vectors[i];
      });
      // Cross-session dedupe: if a near-identical memory already
      // exists for this project, keep the original and skip the copy.
      const fresh = [];
      let crossSessionDuplicates = 0;
      for (const observation of stored) {
        const [nearest] = await sessions.searchByEmbedding(
          observation.embedding!,
          { projectName: session.projectName, type: observation.type },
          1,
        );
        if (nearest && nearest.similarity >= 0.92) {
          crossSessionDuplicates += 1;
        } else {
          fresh.push(observation);
        }
      }
      const observations = await sessions.saveObservations(fresh);
      const updated = await sessions.markProcessed(session.id);
      res.json({
        session: updated,
        observations: observations.map(({ embedding: _e, ...rest }) => rest),
        duplicatesDropped: dropped,
        crossSessionDuplicates,
        provider: extractor.name,
        embeddingProvider: embedder.name,
      });
    } catch (error) {
      if (error instanceof ExtractionError) {
        res.status(502).json({ error: "extraction_failed", message: error.message });
        return;
      }
      if (error instanceof EmbeddingError) {
        res.status(502).json({ error: "embedding_failed", message: error.message });
        return;
      }
      throw error;
    }
  });

  app.get("/sessions", async (_req, res) => {
    const all = await sessions.list();
    res.json(
      all.map(({ transcript: _transcript, events, ...summary }) => ({
        ...summary,
        eventCount: events.length,
      })),
    );
  });

  app.get("/sessions/:id", async (req, res) => {
    const session = await sessions.getById(req.params.id);
    if (!session) {
      res.status(404).json({ error: "session_not_found" });
      return;
    }
    res.json(session);
  });

  app.get("/observations", async (req, res) => {
    const { project, type } = req.query;
    const observations = await sessions.listObservations({
      projectName: typeof project === "string" ? project : undefined,
      type: typeof type === "string" ? type : undefined,
    });
    res.json(observations.map(({ embedding: _e, ...rest }) => rest));
  });

  const searchSchema = {
    parse(body: unknown) {
      const b = (body ?? {}) as Record<string, unknown>;
      return {
        query: typeof b.query === "string" ? b.query : "",
        projectName:
          typeof b.projectName === "string" ? b.projectName : undefined,
        type: typeof b.type === "string" ? b.type : undefined,
        limit:
          typeof b.limit === "number"
            ? Math.min(Math.max(Math.trunc(b.limit), 1), 50)
            : 10,
        tokenBudget:
          typeof b.tokenBudget === "number"
            ? Math.min(Math.max(Math.trunc(b.tokenBudget), 100), 8000)
            : 800,
      };
    },
  };

  async function retrieve(body: unknown) {
    const { query, projectName, type, limit, tokenBudget } =
      searchSchema.parse(body);
    if (!query.trim()) return { error: "query_required" as const };
    const queryEmbedding = await embedder.embedQuery(query);
    // Fetch extra candidates, then re-rank with confidence + recency.
    const candidates = await sessions.searchByEmbedding(
      queryEmbedding,
      { projectName, type },
      limit * 3,
    );
    const ranked = rankObservations(candidates)
      .filter((entry) => entry.similarity > 0.05)
      .slice(0, limit);
    return { ranked, projectName, tokenBudget };
  }

  /** Semantic search over stored memories. */
  app.post("/memories/search", async (req, res) => {
    try {
      const result = await retrieve(req.body);
      if ("error" in result) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json(
        result.ranked.map(({ observation, similarity, score }) => {
          const { embedding: _e, ...rest } = observation;
          return { ...rest, similarity, score };
        }),
      );
    } catch (error) {
      if (error instanceof EmbeddingError) {
        res.status(502).json({ error: "embedding_failed", message: error.message });
        return;
      }
      throw error;
    }
  });

  /**
   * Context pack for a new session: the ranked memories rendered as
   * compact markdown within a token budget, ready to inject into an
   * agent's prompt.
   */
  app.post("/context", async (req, res) => {
    try {
      const result = await retrieve(req.body);
      if ("error" in result) {
        res.status(400).json({ error: result.error });
        return;
      }
      const pack = buildContextPack(
        result.ranked,
        result.projectName ?? "all projects",
        result.tokenBudget,
      );
      res.json({
        context: pack.text,
        estimatedTokens: pack.estimatedTokens,
        tokenBudget: pack.tokenBudget,
        memoryIds: pack.memories.map((m) => m.observation.id),
      });
    } catch (error) {
      if (error instanceof EmbeddingError) {
        res.status(502).json({ error: "embedding_failed", message: error.message });
        return;
      }
      throw error;
    }
  });

  return app;
}
