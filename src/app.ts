import cors from "cors";
import { existsSync } from "node:fs";
import path from "node:path";
import express, { Router, type Express } from "express";
import { z } from "zod";
import { extractedObservationSchema } from "./domain/observation.js";
import { sessionImportSchema } from "./domain/types.js";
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
import { EngramService, stripEmbedding } from "./service.js";

export function createApp(
  sessions: SessionRepository,
  extractor: ExtractionProvider = new StubExtractionProvider(),
  embedder: EmbeddingProvider = new StubEmbeddingProvider(),
): Express {
  const service = new EngramService(sessions, extractor, embedder);
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "2mb" }));
  // Routes live on a router mounted at / and /api: the dashboard calls
  // /api/* (Vite proxy in dev, same origin in production).
  const api = Router();

  api.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "engram-memory" });
  });

  /**
   * Capture a coding session: validation + secret redaction + storage.
   * The session lands as "captured"; extraction is a separate step so
   * a slow or failing LLM never blocks capture.
   */
  api.post("/sessions/import", async (req, res) => {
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
    const session = await service.capture(parsed.data);
    res.status(201).json(session);
  });

  /**
   * Extract observations from a captured session. Idempotent; on
   * extraction failure the session stays "captured" for retry.
   */
  api.post("/sessions/:id/process", async (req, res) => {
    try {
      const result = await service.processSession(req.params.id);
      if ("error" in result) {
        res.status(404).json({ error: result.error });
        return;
      }
      res.json({
        session: result.session,
        observations: result.observations.map(stripEmbedding),
        alreadyProcessed: result.alreadyProcessed,
        duplicatesDropped: result.duplicatesDropped,
        crossSessionDuplicates: result.crossSessionDuplicates,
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

  api.get("/sessions", async (_req, res) => {
    const all = await sessions.list();
    res.json(
      all.map(({ transcript: _transcript, events, ...summary }) => ({
        ...summary,
        eventCount: events.length,
      })),
    );
  });

  api.get("/sessions/:id", async (req, res) => {
    const session = await sessions.getById(req.params.id);
    if (!session) {
      res.status(404).json({ error: "session_not_found" });
      return;
    }
    res.json(session);
  });

  api.get("/observations", async (req, res) => {
    const { project, type } = req.query;
    const observations = await sessions.listObservations({
      projectName: typeof project === "string" ? project : undefined,
      type: typeof type === "string" ? type : undefined,
    });
    res.json(observations.map(stripEmbedding));
  });

  /** Save one memory directly (used by the CLI; MCP calls the service). */
  const saveMemorySchema = z.object({
    projectName: z.string().min(1).max(120),
    observation: extractedObservationSchema,
    supersedesId: z.string().optional(),
  });
  api.post("/memories", async (req, res) => {
    const parsed = saveMemorySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "invalid_memory" });
      return;
    }
    try {
      const result = await service.saveMemory(parsed.data);
      res.status(result.saved ? 201 : 200).json({
        saved: result.saved,
        observation: result.observation
          ? stripEmbedding(result.observation)
          : undefined,
        duplicateOf: result.duplicateOf,
      });
    } catch (error) {
      if (error instanceof EmbeddingError) {
        res.status(502).json({ error: "embedding_failed", message: error.message });
        return;
      }
      throw error;
    }
  });

  /** Useful/not-useful feedback — nudges future ranking. */
  api.post("/observations/:id/feedback", async (req, res) => {
    const useful = (req.body as { useful?: unknown })?.useful;
    if (typeof useful !== "boolean") {
      res.status(400).json({ error: "useful_boolean_required" });
      return;
    }
    const result = await service.feedback(req.params.id, useful);
    if (!result.ok) {
      res.status(404).json({ error: "observation_not_found" });
      return;
    }
    res.json({ ok: true });
  });

  const searchBodySchema = z.object({
    query: z.string().min(1),
    projectName: z.string().optional(),
    type: z.string().optional(),
    limit: z.number().optional(),
    tokenBudget: z.number().optional(),
  });

  /** Semantic search over stored memories. */
  api.post("/memories/search", async (req, res) => {
    const parsed = searchBodySchema.safeParse(req.body);
    if (!parsed.success || !parsed.data.query.trim()) {
      res.status(400).json({ error: "query_required" });
      return;
    }
    try {
      const ranked = await service.search(parsed.data);
      res.json(
        ranked.map(({ observation, similarity, score }) => ({
          ...stripEmbedding(observation),
          similarity,
          score,
        })),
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
   * Context pack for a new session: ranked memories as compact
   * markdown within a token budget, ready to inject into a prompt.
   */
  api.post("/context", async (req, res) => {
    const parsed = searchBodySchema.safeParse(req.body);
    if (!parsed.success || !parsed.data.query.trim()) {
      res.status(400).json({ error: "query_required" });
      return;
    }
    try {
      const pack = await service.contextPack(parsed.data);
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

  app.use("/api", api);
  app.use("/", api);

  // Production: serve the built dashboard from the same process, so a
  // single deployed URL gives recruiters the UI and the API.
  const webDist = path.resolve(process.cwd(), "web/dist");
  if (existsSync(path.join(webDist, "index.html"))) {
    app.use(express.static(webDist));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api/")) {
        next();
        return;
      }
      res.sendFile(path.join(webDist, "index.html"));
    });
  }

  return app;
}
