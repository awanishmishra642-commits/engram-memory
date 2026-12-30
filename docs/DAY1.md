# Day 1 — Scaffold + Capture Loop

## What was built
- Repo structure: `src/domain` (types, redaction, session capture), `src/repositories` (storage interface + in-memory implementation), `src/app.ts` (Express routes), `prisma/schema.prisma` (full data model), `examples/`, `tests/`.
- `POST /sessions/import`: validates typed events with Zod, redacts secrets, renders a transcript, stores the session as `captured`.
- `GET /sessions`, `GET /sessions/:id`, `GET /health`.
- Docker Compose for PostgreSQL 16 + pgvector (used from the persistence step).

## Why this order
Capture + redaction first, because everything downstream (LLM extraction, embeddings, retrieval) consumes the transcript. If secrets or untyped blobs enter here, every later stage inherits the problem.

## Checkpoint — explain in your own words before Day 2
1. Why are events typed (`error`, `decision`, `command`...) instead of one big text field?
2. Why does redaction run before storage *and* before the LLM call — what breaks if it ran at the end?
3. What does the repository interface buy us when we swap in-memory storage for Prisma?
4. Why is the embedding dimension (1024) pinned in the schema? What would changing the embedding model require?

## Next (Day 2)
LLM extraction: redacted transcript → structured observations (Groq, JSON schema validated with Zod), session flips `captured → processed`, observations stored via Prisma.
