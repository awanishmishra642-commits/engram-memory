# Engram — Persistent Memory for Coding Agents

Working name: **Engram** (not "Claude-Mem clone" on the resume — same idea, original build and name).

## Problem
Coding agents lose context between sessions. Decisions get re-explained, debugging discoveries disappear, and stale information can mislead the next session.

## What it does
1. **Capture** a coding session: conversation, commands/tool uses, file/code changes (git diff), errors, decisions.
2. **Redact secrets first** (API keys, tokens, passwords) before anything reaches an LLM or the database.
3. **Process with an LLM**: extract structured observations — fact, decision, debugging note, tool learning, project context — each with title, summary, tags, confidence, and source session.
4. **Store** observations in PostgreSQL + pgvector (embedding + metadata in one place), with dedupe by similarity and superseding for stale memories (`superseded_by`, `valid_from`).
5. **Retrieve** for a new session: hybrid search — semantic similarity + filters (project, type, recency) — then rank and trim to a token budget.
6. **Inject** a compact context pack (relevant memories, past decisions, useful patterns, project context) into the new session.
7. **Improve**: mark memories useful/not-useful; feedback adjusts ranking and flags stale entries.

## Stack (built on what Awanish already knows)
- TypeScript, Node.js, Express — API + memory engine
- PostgreSQL + pgvector + Prisma — one database for metadata and vectors (no separate vector DB to operate)
- React + TypeScript — dashboard: sessions timeline, memory search, context-pack preview
- Groq (LLM extraction, already used in Ask Your PDFs) + Cohere embeddings (already used) — provider behind an interface so it can be swapped
- MCP server + small CLI (`engram save / search / context`) — so Claude Code / Cursor-style agents can actually call it; this is the differentiator

## Scope control (the diagram is "Hard" — build in layers)
- **MVP (days 1–4):** import a session (JSON/markdown/git diff) → redact → LLM extraction → store with embeddings → semantic search API → context-pack endpoint → simple dashboard.
- **Layer 2 (days 5–7):** MCP server tools (`save_memory`, `search_memory`, `get_context`), CLI, git-commit capture.
- **Layer 3 (days 8–10):** dedupe + supersede stale memories, feedback loop, eval set (recall on fixed queries, duplicate rate), README with architecture diagram + demo video/GIF, deploy.

Explicitly NOT in v1: VS Code extension, multi-user auth, real-time streaming capture. Add only after the core loop works end to end.

## Data model (first cut)
- `projects` — id, name, repo path
- `sessions` — id, project_id, source (import/cli/mcp), raw transcript reference, started_at
- `observations` — id, session_id, project_id, type, title, summary, tags, embedding, confidence, superseded_by, created_at
- `feedback` — observation_id, useful (bool), created_at

## Interview story (only after it is built and understood)
- Why pgvector over a separate vector DB; how dedupe threshold was chosen; how stale memories are superseded instead of deleted; how the token budget trims the context pack; secret redaction before LLM calls; eval numbers (recall, duplicate rate) from the test set.
- Connects his existing work: RAG retrieval (Ask Your PDFs), IDE/agent tooling (Nerve IDE, Frostee) — one coherent GenAI story instead of scattered projects.

## Rules
- No resume/LinkedIn claim until the MVP loop runs end to end and Awanish can explain each stage in his own words.
- No real API keys in the repo, ever; `.env.example` only.
- Applications/hiring continue in parallel — this does not pause the January drive.
