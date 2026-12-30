import "dotenv/config";
import { createApp } from "./app.js";
import {
  GroqExtractionProvider,
  StubExtractionProvider,
} from "./extraction/provider.js";
import { InMemorySessionRepository } from "./repositories/sessions.js";

const port = Number(process.env.PORT ?? 4000);

// Real LLM extraction when a Groq key is configured; otherwise the
// deterministic stub keeps the loop runnable offline. The stub is
// labeled in every observation it produces (provider="stub").
const extractor = process.env.GROQ_API_KEY
  ? new GroqExtractionProvider(process.env.GROQ_API_KEY)
  : new StubExtractionProvider();

if (extractor.name === "stub") {
  console.warn(
    "GROQ_API_KEY not set — using stub extractor (offline demo mode).",
  );
}

const app = createApp(new InMemorySessionRepository(), extractor);

app.listen(port, () => {
  console.log(`engram-memory listening on http://localhost:${port}`);
});
