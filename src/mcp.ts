import "dotenv/config";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { observationTypes } from "./domain/types.js";
import { createServiceFromEnv } from "./runtime.js";
import { stripEmbedding, type EngramService } from "./service.js";

/**
 * Engram MCP server (stdio). Coding agents that speak MCP — Claude
 * Code, Cursor, and others — get persistent memory as four tools:
 *
 *   get_context     start of session: relevant memories as a pack
 *   search_memory   mid-session: look something up
 *   save_memory     record a decision/fact worth keeping
 *   capture_session end of session: store + extract the whole session
 *   mark_feedback   tell Engram a memory helped or misled
 *
 * stdout is the MCP protocol channel — all logging goes to stderr.
 */
export function createMcpServer(service: EngramService): McpServer {
  const server = new McpServer({
    name: "engram-memory",
    version: "0.1.0",
  });

  const text = (value: unknown) => ({
    content: [
      {
        type: "text" as const,
        text: typeof value === "string" ? value : JSON.stringify(value, null, 2),
      },
    ],
  });

  server.registerTool(
    "get_context",
    {
      title: "Get project context",
      description:
        "Call at the start of a coding session. Returns a compact context pack of relevant memories (past decisions, debugging notes, project facts) from previous sessions, trimmed to a token budget.",
      inputSchema: {
        query: z.string().describe("What this session is about, in plain words"),
        projectName: z.string().describe("Project the memories belong to"),
        tokenBudget: z.number().optional().describe("Max tokens for the pack (default 800)"),
      },
    },
    async ({ query, projectName, tokenBudget }) => {
      const pack = await service.contextPack({ query, projectName, tokenBudget });
      return text(pack.text);
    },
  );

  server.registerTool(
    "search_memory",
    {
      title: "Search memories",
      description:
        "Semantic search over stored memories. Use when you need a past decision, error fix, or project fact mid-session.",
      inputSchema: {
        query: z.string(),
        projectName: z.string().optional(),
        type: z.enum(observationTypes).optional(),
        limit: z.number().optional(),
      },
    },
    async ({ query, projectName, type, limit }) => {
      const ranked = await service.search({ query, projectName, type, limit });
      return text(
        ranked.map(({ observation, similarity, score }) => ({
          ...stripEmbedding(observation),
          similarity: Number(similarity.toFixed(3)),
          score: Number(score.toFixed(3)),
        })),
      );
    },
  );

  server.registerTool(
    "save_memory",
    {
      title: "Save a memory",
      description:
        "Record one thing worth remembering across sessions: a decision and its reason, a debugging discovery, a tool behavior, or a project fact. Near-duplicates are skipped automatically. Never include secrets or API keys.",
      inputSchema: {
        projectName: z.string(),
        type: z.enum(observationTypes),
        title: z.string().min(3).max(120),
        summary: z
          .string()
          .min(10)
          .max(1000)
          .describe("Standalone summary a future session can act on without this conversation"),
        tags: z.array(z.string()).max(8).optional(),
        confidence: z.number().min(0).max(1).optional(),
        supersedesId: z
          .string()
          .optional()
          .describe("Id of an older memory this one replaces (stale-memory handling)"),
      },
    },
    async ({ projectName, type, title, summary, tags, confidence, supersedesId }) => {
      const result = await service.saveMemory({
        projectName,
        supersedesId,
        observation: {
          type,
          title,
          summary,
          tags: tags ?? [],
          confidence: confidence ?? 0.8,
        },
      });
      return text(
        result.saved
          ? { saved: true, id: result.observation?.id }
          : { saved: false, reason: "near-duplicate of an existing memory", duplicateOf: result.duplicateOf },
      );
    },
  );

  server.registerTool(
    "capture_session",
    {
      title: "Capture a coding session",
      description:
        "Store a finished coding session as typed events and extract its long-term memories. Secrets are redacted before storage or LLM extraction.",
      inputSchema: {
        projectName: z.string(),
        events: z
          .array(
            z.object({
              kind: z.enum([
                "conversation",
                "command",
                "tool_use",
                "file_change",
                "error",
                "decision",
              ]),
              content: z.string().min(1).max(20000),
              source: z.string().max(500).optional(),
            }),
          )
          .min(1)
          .max(500),
      },
    },
    async ({ projectName, events }) => {
      const result = await service.captureAndProcess({
        projectName,
        source: "mcp",
        events,
      });
      if ("error" in result) return text({ error: result.error });
      return text({
        sessionId: result.session.id,
        status: result.session.status,
        secretsRedacted: result.session.redactionCount,
        memories: result.observations.map((o) => ({
          type: o.type,
          title: o.title,
        })),
        duplicatesDropped: result.duplicatesDropped,
        crossSessionDuplicates: result.crossSessionDuplicates,
      });
    },
  );

  server.registerTool(
    "mark_feedback",
    {
      title: "Mark a memory useful or not",
      description:
        "After using a retrieved memory, report whether it helped. Useful memories rank higher later; misleading ones rank lower.",
      inputSchema: {
        observationId: z.string(),
        useful: z.boolean(),
      },
    },
    async ({ observationId, useful }) => {
      const result = await service.feedback(observationId, useful);
      return text(result.ok ? { ok: true } : { ok: false, error: "observation_not_found" });
    },
  );

  return server;
}

async function main(): Promise<void> {
  const service = createServiceFromEnv();
  const server = createMcpServer(service);
  await server.connect(new StdioServerTransport());
  console.error("engram-memory MCP server running on stdio");
}

// Only start when run directly (tests import createMcpServer).
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop()!)) {
  main().catch((error) => {
    console.error("MCP server failed:", error);
    process.exit(1);
  });
}
