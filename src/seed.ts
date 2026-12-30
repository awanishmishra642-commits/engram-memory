import type { EngramService } from "./service.js";

/**
 * Demo seed (SEED_DEMO=1): loads the sample session plus a handful of
 * memories so a freshly deployed URL shows a working product instead
 * of an empty dashboard. Safe to run repeatedly — dedupe skips
 * memories that already exist.
 */
export async function seedDemo(service: EngramService): Promise<void> {
  await service.captureAndProcess({
    projectName: "stubly",
    source: "demo-seed",
    events: [
      {
        kind: "conversation",
        content:
          "Checkout double-booked two users into the same slot during load testing.",
      },
      {
        kind: "decision",
        content:
          "Use a partial unique index so Postgres enforces one active booking per slot instead of application-level locking.",
      },
      {
        kind: "error",
        source: "prisma",
        content: "Unique constraint failed on slotId for concurrent checkout requests.",
      },
      {
        kind: "file_change",
        source: "prisma/schema.prisma",
        content: "Added @@unique([slotId]) guard for active bookings and a regression test.",
      },
    ],
  });

  const memories = [
    {
      type: "fact" as const,
      title: "Railway hosts Stubly production",
      summary:
        "Stubly runs on Railway with managed PostgreSQL; deploys happen from the main branch.",
      tags: ["railway", "deploy"],
    },
    {
      type: "decision" as const,
      title: "Session cookies instead of JWT",
      summary:
        "Authentication uses server-side sessions with HttpOnly cookies, not JWTs, so sessions can be revoked instantly.",
      tags: ["auth", "sessions"],
    },
    {
      type: "tool_learning" as const,
      title: "pgvector cosine operator",
      summary:
        "pgvector cosine distance uses the <=> operator; similarity equals one minus the distance, and an HNSW index speeds nearest-neighbour search.",
      tags: ["pgvector", "postgres"],
    },
  ];
  for (const memory of memories) {
    await service.saveMemory({
      projectName: "stubly",
      observation: { ...memory, confidence: 0.85 },
    });
  }
  console.error("Demo seed loaded (project: stubly).");
}
