# Day 6 — Eval + Feedback + Supersede

## What was built
- **Eval harness** (`eval/dataset.json`, `eval/run.ts`, `npm run eval`): 12 fixed memories, 12 queries with expected results. Measures Recall@1/3/5, MRR, duplicate-skip rate, and secret redaction. Writes `eval/results.json`.
- **Feedback loop**: `POST /observations/:id/feedback`, MCP `mark_feedback` tool, Useful / Not useful buttons on the dashboard. Ranking nudge: useful +0.05 each (cap +0.15), not-useful −0.10 each (cap −0.30) — negative weighs more because a wrong memory actively misleads the next session.
- **Supersede**: `save_memory` / `POST /memories` accept `supersedesId`; the old memory is marked `supersededBy` and excluded from search, but kept for audit. This is the stale-memory handling from the original diagram ("old information can become misleading").

## Eval results (stub lexical baseline, 30 Dec 2026)
- Recall@1 **0.833**, Recall@3 **0.833**, Recall@5 **0.917**, MRR **0.854**
- Duplicate-skip rate **1.0** (re-saving all 12 memories skipped every one)
- Secret redaction **OK**
- Weak queries: "what embedding model and dimension do we use?" and "which LLM extracts memories from sessions?" — both need synonym understanding the lexical stub does not have. That is exactly what real Cohere embeddings are for; re-run with `EVAL_REAL=1` and keys set to compare. Do not quote the stub numbers as production quality.

## Checkpoint — explain in your own words
1. What do Recall@3 and MRR each tell you that the other does not?
2. Why does negative feedback weigh more than positive in ranking?
3. Why supersede a stale memory instead of deleting it?
4. Why is the stub eval a baseline, not a quality claim?

## Next (Day 7)
Deploy (API + dashboard + Postgres), README demo GIF/screenshots, real-provider eval run. Then checkpoint explain-backs for Days 1–6 before any resume/LinkedIn claim.
