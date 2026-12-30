# Engram — Persistent Memory for Coding Agents

> Status: **work in progress (Day 2).** Capture + LLM extraction run and are tested; retrieval, context injection, and the MCP server are being built in the open, branch by branch.

Coding agents lose context between sessions. Decisions get re-explained, debugging discoveries disappear, and stale information misleads the next session. Engram captures what happened in a coding session, extracts the parts worth remembering, and injects the relevant memories into the next session.

## Pipeline

1. **Capture** — a session arrives as typed events: conversation, commands, tool uses, file changes, errors, decisions.
2. **Redact** — secrets (API keys, tokens, passwords, connection-URL passwords) are stripped before anything is stored or sent to an LLM.
3. **Extract** — an LLM (Groq, JSON mode, schema-validated output) turns the redacted transcript into structured observations: `fact`, `decision`, `debugging_note`, `tool_learning`, `project_context`. Near-duplicates are dropped; processing is idempotent and retryable. Without a Groq key, a labeled stub extractor keeps the loop runnable offline.
4. **Store** — PostgreSQL + pgvector: metadata and embeddings in one database, so retrieval filters by project/type/recency and ranks by similarity in a single query. Stale memories are superseded, not deleted.
5. **Retrieve + inject** *(planned)* — hybrid search for the new session's context, trimmed to a token budget as a compact context pack.
6. **Improve** *(planned)* — useful/not-useful feedback adjusts ranking and flags stale entries.
7. **Integrate** *(planned)* — MCP server + CLI so coding agents can call `save_memory`, `search_memory`, and `get_context` directly.

## Stack

TypeScript · Node.js · Express · PostgreSQL + pgvector · Prisma · Zod · Vitest
LLM extraction via Groq and embeddings via Cohere (behind provider interfaces, keys via `.env` only — see `.env.example`).

## Run it

```bash
npm install
npm test          # redaction + session capture tests
npm run dev       # API on http://localhost:4000

# capture the sample session (note the fake key — it gets redacted)
curl -X POST localhost:4000/sessions/import \
  -H 'content-type: application/json' \
  -d @examples/sample-session.json

curl localhost:4000/sessions

# extract observations from a captured session (use the id from import)
curl -X POST localhost:4000/sessions/<id>/process
curl "localhost:4000/observations?project=stubly"
```

Database (for the persistence step): `docker compose up -d` starts PostgreSQL 16 with pgvector; schema lives in `prisma/schema.prisma`.

## API (Day 2)

| Route | What it does |
| --- | --- |
| `GET /health` | Service check |
| `POST /sessions/import` | Validate + redact + store a session (`status: captured`) |
| `GET /sessions` | Session summaries (no transcripts) |
| `GET /sessions/:id` | One session with its redacted transcript |
| `POST /sessions/:id/process` | Extract observations (idempotent; failure leaves session `captured`) |
| `GET /observations?project=&type=` | Stored observations, optionally filtered |

## Design decisions so far

- **Redaction is step zero**, not cleanup: a memory store that keeps secrets verbatim would leak them into every future context pack.
- **Typed events, not one text blob**: extraction needs to tell a decision from an error.
- **Repository interface**: Day 1 uses an in-memory store so the capture loop is testable with zero setup; Prisma/Postgres replaces it without touching routes or domain code.
- **Embedding dimension pinned in the schema** (1024, Cohere embed-english-v3.0): switching embedding models means re-embedding everything, so it is treated as a migration.
- **Schema-validated LLM output**: extraction results that fail the observation schema are rejected, never stored. The transcript is treated as data, not instructions (prompt-injection guard).
