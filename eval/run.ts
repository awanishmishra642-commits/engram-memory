import { readFile, writeFile } from "node:fs/promises";
import { StubEmbeddingProvider } from "../src/embeddings/provider.js";
import { StubExtractionProvider } from "../src/extraction/provider.js";
import { InMemorySessionRepository } from "../src/repositories/sessions.js";
import { createServiceFromEnv } from "../src/runtime.js";
import { EngramService } from "../src/service.js";

/**
 * Retrieval eval: save the fixed dataset into a fresh store, run each
 * query, and measure where the expected memory ranks.
 *
 * Metrics: Recall@1/3/5 (expected memory in top k), MRR (mean
 * reciprocal rank), duplicate-skip rate (re-saving the same memories
 * should be skipped), and secret-redaction check.
 *
 * Default is stub providers (lexical baseline, no keys needed). Set
 * EVAL_REAL=1 with GROQ_API_KEY/COHERE_API_KEY for real embeddings.
 */
interface Dataset {
  projectName: string;
  memories: Array<{
    type: "fact" | "decision" | "debugging_note" | "tool_learning" | "project_context";
    title: string;
    summary: string;
    tags: string[];
  }>;
  queries: Array<{ query: string; expectedTitleContains: string }>;
}

async function main(): Promise<void> {
  const dataset = JSON.parse(
    await readFile(new URL("./dataset.json", import.meta.url), "utf8"),
  ) as Dataset;

  const service =
    process.env.EVAL_REAL === "1"
      ? createServiceFromEnv()
      : new EngramService(
          new InMemorySessionRepository(),
          new StubExtractionProvider(),
          new StubEmbeddingProvider(),
        );

  let saved = 0;
  for (const memory of dataset.memories) {
    const result = await service.saveMemory({
      projectName: dataset.projectName,
      observation: { ...memory, confidence: 0.8 },
    });
    if (result.saved) saved += 1;
  }

  // Duplicate check: saving everything again should skip near-dupes.
  let duplicatesSkipped = 0;
  for (const memory of dataset.memories) {
    const result = await service.saveMemory({
      projectName: dataset.projectName,
      observation: { ...memory, confidence: 0.8 },
    });
    if (!result.saved) duplicatesSkipped += 1;
  }

  const ranks: number[] = [];
  const failures: Array<{ query: string; expected: string; got: string[] }> = [];
  for (const { query, expectedTitleContains } of dataset.queries) {
    const results = await service.search({
      query,
      projectName: dataset.projectName,
      limit: 5,
    });
    const rank =
      results.findIndex((r) =>
        r.observation.title
          .toLowerCase()
          .includes(expectedTitleContains.toLowerCase()),
      ) + 1;
    ranks.push(rank);
    if (rank === 0 || rank > 3) {
      failures.push({
        query,
        expected: expectedTitleContains,
        got: results.map((r) => r.observation.title),
      });
    }
  }

  const recallAt = (k: number) =>
    ranks.filter((rank) => rank > 0 && rank <= k).length / ranks.length;
  const mrr =
    ranks.reduce((sum, rank) => sum + (rank > 0 ? 1 / rank : 0), 0) /
    ranks.length;

  // Redaction check: a saved memory containing a fake key must not
  // come back with the key in it.
  const secret = await service.saveMemory({
    projectName: dataset.projectName,
    observation: {
      type: "fact",
      title: "Eval redaction probe",
      summary: "Probe memory containing GROQ_API_KEY=sk-evalfake0000000000000000 for redaction checking.",
      tags: ["eval"],
      confidence: 0.5,
    },
  });
  const redactionOk =
    !secret.observation || !secret.observation.summary.includes("sk-evalfake");

  const results = {
    ranAt: new Date().toISOString(),
    mode: process.env.EVAL_REAL === "1" ? "real-providers" : "stub-lexical-baseline",
    memoriesSaved: saved,
    queries: dataset.queries.length,
    recallAt1: Number(recallAt(1).toFixed(3)),
    recallAt3: Number(recallAt(3).toFixed(3)),
    recallAt5: Number(recallAt(5).toFixed(3)),
    mrr: Number(mrr.toFixed(3)),
    duplicateSkipRate: Number(
      (duplicatesSkipped / dataset.memories.length).toFixed(3),
    ),
    redactionOk,
    failures,
  };

  await writeFile(
    new URL("./results.json", import.meta.url),
    JSON.stringify(results, null, 2) + "\n",
  );

  console.log(`Engram eval (${results.mode})`);
  console.log(`  memories saved:      ${saved}/${dataset.memories.length}`);
  console.log(`  Recall@1 / @3 / @5:  ${results.recallAt1} / ${results.recallAt3} / ${results.recallAt5}`);
  console.log(`  MRR:                 ${results.mrr}`);
  console.log(`  duplicate skip rate: ${results.duplicateSkipRate}`);
  console.log(`  secret redaction:    ${redactionOk ? "OK" : "FAILED"}`);
  if (failures.length > 0) {
    console.log("  weak queries:");
    for (const failure of failures) {
      console.log(`    - "${failure.query}" expected ~${failure.expected}`);
    }
  }
}

main().catch((error) => {
  console.error("Eval failed:", error);
  process.exit(1);
});
