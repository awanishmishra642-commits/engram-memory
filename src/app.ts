import cors from "cors";
import express, { type Express } from "express";
import { captureSession } from "./domain/session.js";
import { sessionImportSchema } from "./domain/types.js";
import type { SessionRepository } from "./repositories/sessions.js";

export function createApp(sessions: SessionRepository): Express {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "2mb" }));

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "engram-memory" });
  });

  /**
   * Capture a coding session.
   * Day 1 stops at "captured": validation + secret redaction + storage.
   * LLM extraction into observations is the next step and will flip
   * the session status to "processed".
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

  return app;
}
