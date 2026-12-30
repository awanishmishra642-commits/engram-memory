import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { StubEmbeddingProvider } from "../src/embeddings/provider.js";
import { StubExtractionProvider } from "../src/extraction/provider.js";
import { InMemorySessionRepository } from "../src/repositories/sessions.js";
import { EngramService } from "../src/service.js";

function makeService() {
  return new EngramService(
    new InMemorySessionRepository(),
    new StubExtractionProvider(),
    new StubEmbeddingProvider(),
  );
}

const memory = (title: string, summary: string) => ({
  projectName: "stubly",
  observation: {
    type: "decision" as const,
    title,
    summary,
    tags: [],
    confidence: 0.8,
  },
});

describe("feedback + supersede", () => {
  it("not-useful feedback pushes a memory down the ranking", async () => {
    const service = makeService();
    const a = await service.saveMemory(
      memory(
        "Booking slot locking approach",
        "Booking slots use a partial unique index to prevent double booking during checkout.",
      ),
    );
    await service.saveMemory(
      memory(
        "Booking slot queue approach",
        "Booking slots could use a queue to prevent double booking during checkout.",
      ),
    );

    const before = await service.search({
      query: "prevent double booking slot checkout",
      projectName: "stubly",
    });
    expect(before.length).toBeGreaterThanOrEqual(2);

    // Mark whichever ranked first as not useful, twice.
    const topId = before[0].observation.id;
    await service.feedback(topId, false);
    await service.feedback(topId, false);

    const after = await service.search({
      query: "prevent double booking slot checkout",
      projectName: "stubly",
    });
    const topAfter = after.find((r) => r.observation.id === topId);
    const topBefore = before.find((r) => r.observation.id === topId);
    expect(topAfter!.score).toBeLessThan(topBefore!.score);
    expect(a.saved).toBe(true);
  });

  it("superseded memories disappear from search, replacement remains", async () => {
    const service = makeService();
    const old = await service.saveMemory(
      memory(
        "Deploy on Render",
        "The app is deployed on Render with a free tier web service.",
      ),
    );
    const replacement = await service.saveMemory({
      ...memory(
        "Deploy on Railway",
        "The app moved to Railway for deployment with managed PostgreSQL.",
      ),
      supersedesId: old.observation!.id,
    });
    expect(replacement.saved).toBe(true);

    const results = await service.search({
      query: "where is the app deployed?",
      projectName: "stubly",
    });
    const titles = results.map((r) => r.observation.title);
    expect(titles).toContain("Deploy on Railway");
    expect(titles).not.toContain("Deploy on Render");
  });

  it("feedback endpoint validates input and 404s unknown memories", async () => {
    const app = createApp(
      new InMemorySessionRepository(),
      new StubExtractionProvider(),
      new StubEmbeddingProvider(),
    );
    const bad = await request(app)
      .post("/observations/whatever/feedback")
      .send({ useful: "yes" });
    expect(bad.status).toBe(400);

    const missing = await request(app)
      .post("/observations/does-not-exist/feedback")
      .send({ useful: true });
    expect(missing.status).toBe(404);
  });
});
