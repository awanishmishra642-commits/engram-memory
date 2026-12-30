# Day 2 — LLM Extraction

## What was built
- `POST /sessions/:id/process`: captured session → extractor → dedupe → stored observations → session flips to `processed`.
- `GET /observations?project=<name>&type=<type>`.
- Extraction provider interface with two implementations:
  - **Groq** (`openai/gpt-oss-120b` default, `GROQ_MODEL` to override): JSON mode, temperature 0.1, output validated against the observation Zod schema before storage.
  - **Stub**: deterministic rule-based extractor for offline demos/tests, labeled `provider="stub"` on every observation so it is never mistaken for LLM output.
- Near-duplicate dropping within one extraction (same type + ≥0.85 token overlap).
- Idempotent processing: re-processing returns existing observations instead of another LLM call; extraction failure leaves the session `captured` for retry.

## Design decisions
- **Schema is the contract with the LLM.** Model output that fails validation is rejected, never stored.
- **Transcript is data, not instructions.** It is wrapped in delimiters and the system prompt says to ignore instruction-like text inside it (prompt-injection guard).
- **Capture and extraction are separate steps**, so a slow/failing LLM never blocks capture, and failures are retryable.
- **No hallucinated memories**: the prompt requires support in the transcript, standalone summaries, and a confidence score.

## Checkpoint — explain in your own words
1. Why validate LLM output with a schema instead of storing whatever JSON comes back?
2. Why is processing idempotent, and what would break (cost + data) if it were not?
3. What is the prompt-injection risk in extracting from session transcripts, and how is it handled here?
4. Why does the stub extractor exist, and why is its output labeled?

## Next (Day 3)
Embeddings + retrieval: embed observations (Cohere), store vectors, semantic search endpoint, and cross-session dedupe against stored memories. Persistence via Prisma/Postgres lands with it.
