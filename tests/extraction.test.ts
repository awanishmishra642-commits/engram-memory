import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { dedupeObservations } from "../src/domain/observation.js";
import {
  ExtractionError,
  GroqExtractionProvider,
  StubExtractionProvider,
  type ExtractionProvider,
} from "../src/extraction/provider.js";
import { InMemorySessionRepository } from "../src/repositories/sessions.js";

const sample = {
  projectName: "stubly",
  source: "import",
  events: [
    { kind: "error", source: "prisma", content: "Unique constraint failed on bookings_slot_id_key" },
    { kind: "decision", content: "Use a partial unique index for one active booking per slot instead of app-level locking." },
    { kind: "conversation", content: "Thanks, that makes sense." },
  ],
};

describe("POST /sessions/:id/process (stub extractor)", () => {
  it("extracts observations and flips the session to processed", async () => {
    const app = createApp(
      new InMemorySessionRepository(),
      new StubExtractionProvider(),
    );
    const created = await request(app).post("/sessions/import").send(sample);

    const res = await request(app).post(`/sessions/${created.body.id}/process`);

    expect(res.status).toBe(200);
    expect(res.body.session.status).toBe("processed");
    expect(res.body.provider).toBe("stub");
    const types = res.body.observations.map((o: { type: string }) => o.type);
    expect(types).toContain("decision");
    expect(types).toContain("debugging_note");
    // Conversation small talk produces no observation.
    expect(res.body.observations).toHaveLength(2);
  });

  it("is idempotent: re-processing returns existing observations", async () => {
    const app = createApp(
      new InMemorySessionRepository(),
      new StubExtractionProvider(),
    );
    const created = await request(app).post("/sessions/import").send(sample);
    await request(app).post(`/sessions/${created.body.id}/process`);

    const again = await request(app).post(`/sessions/${created.body.id}/process`);

    expect(again.status).toBe(200);
    expect(again.body.alreadyProcessed).toBe(true);
    expect(again.body.observations).toHaveLength(2);

    const all = await request(app).get("/observations?project=stubly");
    expect(all.body).toHaveLength(2);
  });

  it("keeps the session captured when extraction fails, so it can retry", async () => {
    const failing: ExtractionProvider = {
      name: "failing",
      extract: async () => {
        throw new ExtractionError("Groq extraction failed with HTTP 429");
      },
    };
    const app = createApp(new InMemorySessionRepository(), failing);
    const created = await request(app).post("/sessions/import").send(sample);

    const res = await request(app).post(`/sessions/${created.body.id}/process`);

    expect(res.status).toBe(502);
    const session = await request(app).get(`/sessions/${created.body.id}`);
    expect(session.body.status).toBe("captured");
  });
});

describe("GroqExtractionProvider", () => {
  it("parses and schema-validates the model's JSON", async () => {
    const fetchFn = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                observations: [
                  {
                    type: "decision",
                    title: "Partial unique index for bookings",
                    summary:
                      "One active booking per slot is enforced with a partial unique index instead of application-level locking.",
                    tags: ["prisma", "bookings"],
                    confidence: 0.9,
                  },
                ],
              }),
            },
          },
        ],
      }),
    })) as unknown as typeof fetch;

    const provider = new GroqExtractionProvider("test-key", "test-model", fetchFn);
    const observations = await provider.extract({
      projectName: "stubly",
      transcript: "[decision] Use a partial unique index",
      events: [],
    });

    expect(observations).toHaveLength(1);
    expect(observations[0].type).toBe("decision");
    // The transcript is sent as data inside delimiters, key only in header.
    const [, init] = (fetchFn as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(init.headers.authorization).toBe("Bearer test-key");
    expect(init.body).not.toContain("test-key");
  });

  it("rejects model output that fails the schema", async () => {
    const fetchFn = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        choices: [
          { message: { content: JSON.stringify({ observations: [{ type: "nope" }] }) } },
        ],
      }),
    })) as unknown as typeof fetch;

    const provider = new GroqExtractionProvider("test-key", "test-model", fetchFn);
    await expect(
      provider.extract({ projectName: "x", transcript: "y", events: [] }),
    ).rejects.toBeInstanceOf(ExtractionError);
  });
});

describe("dedupeObservations", () => {
  it("drops near-identical restatements of the same type", () => {
    const { kept, dropped } = dedupeObservations([
      {
        type: "decision",
        title: "Use partial unique index for active bookings",
        summary: "Enforce one active booking per slot with a partial unique index in Postgres.",
        tags: [],
        confidence: 0.9,
      },
      {
        type: "decision",
        title: "Use partial unique index for active bookings",
        summary: "Enforce one active booking per slot with a partial unique index in Postgres database.",
        tags: [],
        confidence: 0.8,
      },
      {
        type: "fact",
        title: "Bookings table has slot_id column",
        summary: "The bookings table references slots through the slot_id foreign key.",
        tags: [],
        confidence: 0.7,
      },
    ]);

    expect(kept).toHaveLength(2);
    expect(dropped).toBe(1);
  });
});
