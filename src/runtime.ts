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
import { EngramService } from "./service.js";

/**
 * Build the service from environment configuration — shared by the
 * HTTP server and the MCP server so both use identical providers.
 * Real providers when keys are set; labeled stubs otherwise.
 * Warnings go to stderr: MCP stdio uses stdout for the protocol.
 */
export function createServiceFromEnv(): EngramService {
  const extractor = process.env.GROQ_API_KEY
    ? new GroqExtractionProvider(process.env.GROQ_API_KEY)
    : new StubExtractionProvider();

  const embedder = process.env.COHERE_API_KEY
    ? new CohereEmbeddingProvider(process.env.COHERE_API_KEY)
    : new StubEmbeddingProvider();

  const repository = process.env.DATABASE_URL
    ? new PostgresSessionRepository(process.env.DATABASE_URL)
    : new InMemorySessionRepository();

  if (extractor.name === "stub") {
    console.error("GROQ_API_KEY not set — using stub extractor (offline demo).");
  }
  if (embedder.name === "stub") {
    console.error("COHERE_API_KEY not set — using stub embeddings (offline demo).");
  }
  if (repository instanceof InMemorySessionRepository) {
    console.error(
      "DATABASE_URL not set — using in-memory storage (data lost on restart).",
    );
  }

  return new EngramService(repository, extractor, embedder);
}
