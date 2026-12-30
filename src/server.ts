import "dotenv/config";
import { createApp } from "./app.js";
import {
  CohereEmbeddingProvider,
  StubEmbeddingProvider,
} from "./embeddings/provider.js";
import {
  GroqExtractionProvider,
  StubExtractionProvider,
} from "./extraction/provider.js";
import { PostgresSessionRepository } from "./repositories/postgres.js";
import { InMemorySessionRepository } from "./repositories/sessions.js";

const port = Number(process.env.PORT ?? 4000);

// Real providers when keys are configured; labeled stubs otherwise so
// the full loop runs offline. Stub output is marked provider="stub".
const extractor = process.env.GROQ_API_KEY
  ? new GroqExtractionProvider(process.env.GROQ_API_KEY)
  : new StubExtractionProvider();

const embedder = process.env.COHERE_API_KEY
  ? new CohereEmbeddingProvider(process.env.COHERE_API_KEY)
  : new StubEmbeddingProvider();

// Postgres + pgvector when DATABASE_URL is set (docker compose up -d,
// then apply prisma/migrations); in-memory otherwise.
const repository = process.env.DATABASE_URL
  ? new PostgresSessionRepository(process.env.DATABASE_URL)
  : new InMemorySessionRepository();

if (extractor.name === "stub") {
  console.warn("GROQ_API_KEY not set — using stub extractor (offline demo).");
}
if (embedder.name === "stub") {
  console.warn("COHERE_API_KEY not set — using stub embeddings (offline demo).");
}
if (repository instanceof InMemorySessionRepository) {
  console.warn("DATABASE_URL not set — using in-memory storage (data lost on restart).");
}

const app = createApp(repository, extractor, embedder);

app.listen(port, () => {
  console.log(`engram-memory listening on http://localhost:${port}`);
});
