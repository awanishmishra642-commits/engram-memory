import cors from "cors";
import express, { type Express } from "express";
import {
  dedupeObservations,
  toStoredObservations,
} from "./domain/observation.js";
import { captureSession } from "./domain/session.js";
import { sessionImportSchema } from "./domain/types.js";
import {
  ExtractionError,
  StubExtractionProvider,
  type ExtractionProvider,
} from "./extraction/provider.js";
import type { SessionRepository } from "./repositories/sessions.js";

export function createApp(
  sessions: SessionRepository,
  extractor: ExtractionProvider = new StubExtractionProvider(),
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
      res.json({ session, observations, alreadyProcessed: true });
      return;
    }

    try {
      const extracted = await extractor.extract({
        projectName: session.projectName,
        transcript: session.transcript,
        events: session.events,
      });
      const { kept, dropped } = dedupeObservations(extracted);
      const observations = await sessions.saveObservations(
        toStoredObservations(
          kept,
          session.id,
          session.projectName,
          extractor.name,
        ),
      );
      const updated = await sessions.markProcessed(session.id);
      res.json({
        session: updated,
        observations,
        duplicatesDropped: dropped,
        provider: extractor.name,
      });
    } catch (error) {
      if (error instanceof ExtractionError) {
        res.status(502).json({ error: "extraction_failed", message: error.message });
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
    res.json(observations);
  });

  return app;
}
