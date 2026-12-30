import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { InMemorySessionRepository } from "../src/repositories/sessions.js";

const sample = {
  projectName: "stubly",
  source: "import",
  events: [
    { kind: "error", source: "prisma", content: "Unique constraint failed" },
    {
      kind: "command",
      source: "shell",
      content: "GROQ_API_KEY=sk-examplefake0000000000000000 npm test",
    },
    {
      kind: "decision",
      content: "Use a partial unique index for one active booking per slot.",
    },
  ],
};

describe("POST /sessions/import", () => {
  it("captures a session, redacting secrets before storage", async () => {
    const app = createApp(new InMemorySessionRepository());

    const res = await request(app).post("/sessions/import").send(sample);

    expect(res.status).toBe(201);
    expect(res.body.status).toBe("captured");
    expect(res.body.projectName).toBe("stubly");
    expect(res.body.redactionCount).toBeGreaterThanOrEqual(1);
    expect(res.body.transcript).not.toContain("sk-examplefake");
    expect(res.body.transcript).toContain("[decision]");
  });

  it("rejects an import with no events", async () => {
    const app = createApp(new InMemorySessionRepository());

    const res = await request(app)
      .post("/sessions/import")
      .send({ projectName: "stubly", events: [] });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("invalid_session_import");
  });

  it("lists captured sessions without transcripts, then fetches one", async () => {
    const app = createApp(new InMemorySessionRepository());
    const created = await request(app).post("/sessions/import").send(sample);

    const list = await request(app).get("/sessions");
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].eventCount).toBe(3);
    expect(list.body[0].transcript).toBeUndefined();

    const one = await request(app).get(`/sessions/${created.body.id}`);
    expect(one.status).toBe(200);
    expect(one.body.transcript).toContain("partial unique index");
  });

  it("404s for an unknown session id", async () => {
    const app = createApp(new InMemorySessionRepository());
    const res = await request(app).get("/sessions/does-not-exist");
    expect(res.status).toBe(404);
  });
});
