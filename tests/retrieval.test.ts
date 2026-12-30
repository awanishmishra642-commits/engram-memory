import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import {
  buildContextPack,
  cosineSimilarity,
  rankObservations,
} from "../src/domain/retrieval.js";
import type { StoredObservation } from "../src/domain/observation.js";
import {
  CohereEmbeddingProvider,
  StubEmbeddingProvider,
} from "../src/embeddings/provider.js";
import { StubExtractionProvider } from "../src/extraction/provider.js";
import {
  parseVectorLiteral,
  toVectorLiteral,
} from "../src/repositories/postgres.js";
import { InMemorySessionRepository } from "../src/repositories/sessions.js";

function makeApp() {
  return createApp(
    new InMemorySessionRepository(),
    new StubExtractionProvider(),
    new StubEmbeddingProvider(),
  );
}

async function importAndProcess(
  app: ReturnType<typeof makeApp>,
  events: Array<{ kind: string; content: string; source?: string }>,
) {
  const created = await request(app)
    .post("/sessions/import")
    .send({ projectName: "stubly", source: "import", events });
  return request(app).post(`/sessions/${created.body.id}/process`);
}

describe("embeddings + retrieval loop", () => {
  it("finds the relevant memory for a new session query", async () => {
    const app = makeApp();
    await importAndProcess(app, [
      {
        kind: "decision",
        content:
          "Use a partial unique index to stop double booking of the same slot during concurrent checkout.",
      },
      {
        kind: "error",
        source: "stripe",
        content: "Stripe webhook signature verification failed because the raw body was parsed as JSON first.",
      },
    ]);

    const res = await request(app)
      .post("/memories/search")
      .send({ query: "how do we prevent double booking a slot?", projectName: "stubly" });

    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(0);
    expect(res.body[0].type).toBe("decision");
    expect(res.body[0].summary).toContain("partial unique index");
    expect(res.body[0].embedding).toBeUndefined();
  });

  it("builds a context pack within the token budget", async () => {
    const app = makeApp();
    await importAndProcess(app, [
      {
        kind: "decision",
        content:
          "Use a partial unique index to stop double booking of the same slot during concurrent checkout.",
      },
    ]);

    const res = await request(app)
      .post("/context")
      .send({
        query: "double booking slot checkout",
        projectName: "stubly",
        tokenBudget: 200,
      });

    expect(res.status).toBe(200);
    expect(res.body.context).toContain("Project memory: stubly");
    expect(res.body.context).toContain("partial unique index");
    expect(res.body.estimatedTokens).toBeLessThanOrEqual(200);
    expect(res.body.memoryIds).toHaveLength(1);
  });

  it("drops cross-session duplicates of the same memory", async () => {
    const app = makeApp();
    const events = [
      {
        kind: "decision",
        content:
          "Use a partial unique index to stop double booking of the same slot during concurrent checkout.",
      },
    ];
    const first = await importAndProcess(app, events);
    expect(first.body.observations).toHaveLength(1);

    const second = await importAndProcess(app, events);
    expect(second.body.crossSessionDuplicates).toBe(1);
    expect(second.body.observations).toHaveLength(0);

    const all = await request(app).get("/observations?project=stubly");
    expect(all.body).toHaveLength(1);
  });

  it("rejects an empty search query", async () => {
    const app = makeApp();
    const res = await request(app).post("/memories/search").send({ query: "  " });
    expect(res.status).toBe(400);
  });
});

describe("ranking", () => {
  const base: StoredObservation = {
    id: "1",
    sessionId: "s",
    projectName: "p",
    type: "fact",
    title: "t",
    summary: "summary text here",
    tags: [],
    confidence: 0.5,
    provider: "stub",
    createdAt: new Date().toISOString(),
  };

  it("cosine similarity is 1 for identical vectors, 0 for orthogonal", () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0);
  });

  it("recent high-confidence memory can outrank a stale similar one", () => {
    const stale = {
      ...base,
      id: "stale",
      confidence: 0.3,
      createdAt: new Date(Date.now() - 180 * 24 * 3600 * 1000).toISOString(),
    };
    const fresh = { ...base, id: "fresh", confidence: 0.95 };
    const ranked = rankObservations([
      { observation: stale, similarity: 0.8 },
      { observation: fresh, similarity: 0.78 },
    ]);
    expect(ranked[0].observation.id).toBe("fresh");
  });

  it("context pack skips memories that do not fit the budget", () => {
    const big = {
      ...base,
      id: "big",
      title: "Big memory",
      summary: "x".repeat(2000),
    };
    const pack = buildContextPack(
      [{ observation: big, similarity: 0.9, score: 0.9 }],
      "p",
      200,
    );
    expect(pack.memories).toHaveLength(0);
    expect(pack.text).toContain("No relevant memories");
  });
});

describe("CohereEmbeddingProvider", () => {
  it("uses search_document for documents and search_query for queries", async () => {
    const calls: Array<Record<string, unknown>> = [];
    const fetchFn = vi.fn(async (_url: string, init: { body: string }) => {
      calls.push(JSON.parse(init.body));
      return {
        ok: true,
        json: async () => ({
          embeddings: { float: [new Array(384).fill(0.1)] },
        }),
      };
    }) as unknown as typeof fetch;

    const provider = new CohereEmbeddingProvider("test-key", undefined, fetchFn);
    await provider.embedDocuments(["a memory"]);
    await provider.embedQuery("a question");

    expect(calls[0].input_type).toBe("search_document");
    expect(calls[1].input_type).toBe("search_query");
    expect(calls[0].model).toBe("embed-english-light-v3.0");
  });

  it("rejects vectors with the wrong dimension", async () => {
    const fetchFn = vi.fn(async () => ({
      ok: true,
      json: async () => ({ embeddings: { float: [[0.1, 0.2]] } }),
    })) as unknown as typeof fetch;
    const provider = new CohereEmbeddingProvider("test-key", undefined, fetchFn);
    await expect(provider.embedQuery("q")).rejects.toThrow(/dimension/);
  });
});

describe("pgvector literal formatting", () => {
  it("round-trips a vector", () => {
    const vector = [0.1, -0.2, 0.3];
    expect(parseVectorLiteral(toVectorLiteral(vector))).toEqual(vector);
    expect(parseVectorLiteral(null)).toBeUndefined();
  });
});
