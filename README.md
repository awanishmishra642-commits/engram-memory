# Engram — Persistent Memory for Coding Agents

> **Live demo:** https://engram-memory-production-a1e346cb.up.railway.app (seeded demo data, stub providers)

Status: **work in progress (Day 7, deployed).** Capture, LLM extraction, embeddings, semantic retrieval, context-pack injection, a React dashboard, an MCP server, a CLI, feedback ranking, stale-memory superseding, and a retrieval eval run and are tested; deployed on Railway from the Docker image with demo seed, built in the open branch by branch.

Coding agents lose context between sessions. Decisions get re-explained, debugging discoveries disappear, and stale information misleads the next session. Engram captures what happened in a coding session, extracts the parts worth remembering, and injects the relevant memories into the next session.

## Pipeline

1. **Capture** — a session arrives as typed events: conversation, commands, tool uses, file changes, errors, decisions.
2. **Redact** — secrets (API keys, tokens, passwords, connection-URL passwords) are stripped before anything is stored or sent to an LLM.
3. **Extract** — an LLM (Groq, JSON mode, schema-validated output) turns the redacted transcript into structured observations: `fact`, `decision`, `debugging_note`, `tool_learning`, `project_context`. Near-duplicates are dropped; processing is idempotent and retryable. Without a Groq key, a labeled stub extractor keeps the loop runnable offline.
4. **Store** — PostgreSQL + pgvector (HNSW cosine index): metadata and embeddings in one database, so retrieval filters by project/type/recency and ranks by similarity in a single query. Cross-session duplicates (cosine ≥ 0.92) are dropped; stale memories are superseded, not deleted.
5. **Retrieve + inject** — semantic search (`POST /memories/search`) ranked by similarity + confidence + recency, and a context pack (`POST /context`) trimmed to a token budget, ready to inject into a new session.
6. **Improve** — useful/not-useful feedback nudges ranking (negative weighs more), and stale memories are superseded by newer ones instead of deleted.
7. **Integrate** — MCP server (stdio) so coding agents call `get_context`, `search_memory`, `save_memory`, and `capture_session` as tools, plus an `engram` CLI (`save / search / context / import / list`).

## Stack

TypeScript · Node.js · Express · React + Vite · PostgreSQL + pgvector · Prisma · Zod · Vitest
LLM extraction via Groq and embeddings via Cohere (behind provider interfaces, keys via `.env` only — see `.env.example`).

## Run it

```bash
npm install
npm test          # full test suite
npm run dev       # API on http://localhost:4000
cd web && npm install && cd ..
npm run dev:web   # dashboard on http://localhost:5173

# capture the sample session (note the fake key — it gets redacted)
curl -X POST localhost:4000/sessions/import \
  -H 'content-type: application/json' \
  -d @examples/sample-session.json

curl localhost:4000/sessions

# extract observations from a captured session (use the id from import)
curl -X POST localhost:4000/sessions/<id>/process
curl "localhost:4000/observations?project=stubly"

# semantic search + context pack for a new session
curl -X POST localhost:4000/memories/search -H 'content-type: application/json' \
  -d '{"query":"how do we prevent double booking?","projectName":"stubly"}'
curl -X POST localhost:4000/context -H 'content-type: application/json' \
  -d '{"query":"double booking checkout","projectName":"stubly","tokenBudget":800}' 
```

Database: `docker compose up -d` starts PostgreSQL 16 with pgvector; apply `prisma/migrations/` and set `DATABASE_URL` to use it (schema in `prisma/schema.prisma`). Without it, the server runs on in-memory storage with stub providers — the full loop still works offline.

## API (Day 5)

| Route | What it does |
| --- | --- |
| `GET /health` | Service check |
| `POST /sessions/import` | Validate + redact + store a session (`status: captured`) |
| `GET /sessions` | Session summaries (no transcripts) |
| `GET /sessions/:id` | One session with its redacted transcript |
| `POST /sessions/:id/process` | Extract observations (idempotent; failure leaves session `captured`) |
| `GET /observations?project=&type=` | Stored observations, optionally filtered |
| `POST /memories/search` | Semantic search ranked by similarity + confidence + recency |
| `POST /context` | Context pack (markdown) for a new session, within a token budget |
| `POST /memories` | Save one memory directly (redacted, embedded, deduped) |

## Design decisions so far

- **Redaction is step zero**, not cleanup: a memory store that keeps secrets verbatim would leak them into every future context pack.
- **Typed events, not one text blob**: extraction needs to tell a decision from an error.
- **Repository interface**: Day 1 uses an in-memory store so the capture loop is testable with zero setup; Prisma/Postgres replaces it without touching routes or domain code.
- **Embedding dimension pinned in the schema** (384, Cohere embed-english-light-v3.0): switching embedding models means re-embedding everything, so it is treated as a migration. Documents and queries use different Cohere input types (`search_document` vs `search_query`).
- **Schema-validated LLM output**: extraction results that fail the observation schema are rejected, never stored. The transcript is treated as data, not instructions (prompt-injection guard).

## MCP server

```bash
npm run build
npm run mcp   # stdio MCP server: get_context, search_memory, save_memory, capture_session
```

Point any MCP client (Claude Code, Cursor, …) at `node dist/mcp.js` with
`DATABASE_URL` / `GROQ_API_KEY` / `COHERE_API_KEY` in its env. Full config
example in `docs/DAY5.md`. CLI: `npm run cli -- search --project stubly "double booking"`.

## Eval

```bash
npm run eval   # stub lexical baseline; EVAL_REAL=1 with keys for real embeddings
```

Fixed set: 12 memories, 12 queries. Stub baseline (30 Dec 2026): Recall@1 0.833,
Recall@5 0.917, MRR 0.854, duplicate-skip rate 1.0, secret redaction OK.
Weak queries need synonym understanding the lexical stub lacks — see `docs/DAY6.md`.

## Architecture

```mermaid
flowchart LR
  A[Coding session<br/>typed events] --> B[Redact secrets]
  B --> C[LLM extraction<br/>Groq, schema-validated]
  C --> D[(PostgreSQL + pgvector<br/>embeddings + metadata)]
  D --> E[Semantic retrieval<br/>similarity + confidence<br/>+ recency + feedback]
  E --> F[Context pack<br/>token-budgeted]
  F --> G[New session / MCP tools<br/>get_context, search_memory]
  G -->|save_memory, mark_feedback| D
```

## Deploy

One Docker image serves dashboard + API; `SEED_DEMO=1` loads sample
memories so the URL opens on a working demo. Railway steps and env
vars in [`docs/DEPLOY.md`](docs/DEPLOY.md).
