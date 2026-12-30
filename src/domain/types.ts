import { z } from "zod";

/**
 * A coding session is captured as a list of typed events, not one blob of
 * text. Typing the events now is what lets the extraction step (Day 2)
 * tell a decision apart from an error or a tool call.
 */
export const sessionEventSchema = z.object({
  kind: z.enum([
    "conversation",
    "command",
    "tool_use",
    "file_change",
    "error",
    "decision",
  ]),
  content: z.string().min(1).max(20_000),
  // Optional provenance: which file, command, or tool this came from.
  source: z.string().max(500).optional(),
  at: z.string().datetime().optional(),
});

export const sessionImportSchema = z.object({
  projectName: z.string().min(1).max(120),
  source: z.enum(["import", "cli", "mcp", "git", "demo-seed"]).default("import"),
  events: z.array(sessionEventSchema).min(1).max(500),
});

export type SessionEvent = z.infer<typeof sessionEventSchema>;
export type SessionImport = z.infer<typeof sessionImportSchema>;

/** The kinds of long-term memory Engram extracts from a session. */
export const observationTypes = [
  "fact",
  "decision",
  "debugging_note",
  "tool_learning",
  "project_context",
] as const;

export type ObservationType = (typeof observationTypes)[number];

export interface StoredSession {
  id: string;
  projectName: string;
  source: SessionImport["source"];
  events: SessionEvent[];
  /** Events rendered as plain text for the LLM extraction step. */
  transcript: string;
  /** How many secrets were stripped before storage. */
  redactionCount: number;
  status: "captured" | "processed";
  createdAt: string;
}
