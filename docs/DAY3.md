# Day 3 — Embeddings + Retrieval + Context Pack

## What was built
- Embedding provider interface: **Cohere** `embed-english-light-v3.0` (384-dim, `search_document` for memories vs `search_query` for questions) + labeled stub (hashed bag-of-words, lexical only) for offline demos/tests.
- Processing now embeds every observation and drops cross-session duplicates (cosine ≥ 0.92 against stored memories of the same project/type).
- `POST /memories/search` — semantic search with project/type filters.
- `POST /context` — ranked memories rendered as a compact markdown context pack within a token budget, ready to inject into a new agent session.
- Ranking: `0.75·similarity + 0.15·confidence + 0.10·recency` (30-day half-life), so a fresh high-confidence memory can outrank a stale slightly-more-similar one.
- PostgreSQL + pgvector repository (`src/repositories/postgres.ts`) + initial SQL migration with an HNSW cosine index. Server uses Postgres when `DATABASE_URL` is set, in-memory otherwise.
- Schema correction: embedding dimension pinned at **384** (embed-english-light-v3.0, the model already used in Ask Your PDFs), not 1024.

## Honest status
- Live Cohere embeddings not yet run (no API key in the build environment) — provider covered by mocked-fetch tests, including the dimension guard.
- Postgres repository not yet integration-tested against a live database (no Docker/Postgres in the build environment) — SQL covered by unit tests for vector formatting/row mapping. First live check: `docker compose up -d`, apply `prisma/migrations`, set `DATABASE_URL`, run the sample flow.

## Checkpoint — explain in your own words
1. Why are documents and queries embedded with different input types?
2. Why does ranking mix similarity, confidence, and recency instead of similarity alone?
3. Why is the context pack trimmed to a token budget, and why skip (not truncate) a memory that does not fit?
4. What does the HNSW index buy over scanning every embedding, and when does it start to matter?

## Next (Day 4)
React dashboard: sessions timeline, memory search UI, context-pack preview. Then MCP server + CLI so agents can call Engram directly.
