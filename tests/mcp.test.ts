import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { StubEmbeddingProvider } from "../src/embeddings/provider.js";
import { StubExtractionProvider } from "../src/extraction/provider.js";
import { createMcpServer } from "../src/mcp.js";
import { InMemorySessionRepository } from "../src/repositories/sessions.js";
import { EngramService } from "../src/service.js";

async function connectClient() {
  const service = new EngramService(
    new InMemorySessionRepository(),
    new StubExtractionProvider(),
    new StubEmbeddingProvider(),
  );
  const server = createMcpServer(service);
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.1" });
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);
  return client;
}

function textOf(result: unknown): string {
  const content = (result as { content: Array<{ text: string }> }).content;
  return content.map((part) => part.text).join("\n");
}

describe("MCP server", () => {
  it("exposes the five memory tools", async () => {
    const client = await connectClient();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "capture_session",
      "get_context",
      "mark_feedback",
      "save_memory",
      "search_memory",
    ]);
  });

  it("save_memory -> get_context round-trip", async () => {
    const client = await connectClient();

    const saved = await client.callTool({
      name: "save_memory",
      arguments: {
        projectName: "stubly",
        type: "decision",
        title: "Partial unique index stops double booking",
        summary:
          "One active booking per slot is enforced with a partial unique index instead of application-level locking.",
        tags: ["prisma", "bookings"],
      },
    });
    expect(textOf(saved)).toContain('"saved": true');

    const context = await client.callTool({
      name: "get_context",
      arguments: {
        query: "how do we prevent double booking a slot?",
        projectName: "stubly",
      },
    });
    expect(textOf(context)).toContain("partial unique index");
  });

  it("capture_session extracts memories and redacts secrets", async () => {
    const client = await connectClient();
    const result = await client.callTool({
      name: "capture_session",
      arguments: {
        projectName: "stubly",
        events: [
          {
            kind: "decision",
            content:
              "Use a partial unique index to stop double booking of the same slot.",
          },
          {
            kind: "command",
            source: "shell",
            content: "GROQ_API_KEY=sk-examplefake0000000000000000 npm test",
          },
        ],
      },
    });
    const parsed = JSON.parse(textOf(result)) as {
      status: string;
      secretsRedacted: number;
      memories: unknown[];
    };
    expect(parsed.status).toBe("processed");
    expect(parsed.secretsRedacted).toBeGreaterThanOrEqual(1);
    expect(parsed.memories.length).toBeGreaterThan(0);
    expect(textOf(result)).not.toContain("sk-examplefake");
  });
});
