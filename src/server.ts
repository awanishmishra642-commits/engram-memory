import "dotenv/config";
import { createApp } from "./app.js";
import { InMemorySessionRepository } from "./repositories/sessions.js";

const port = Number(process.env.PORT ?? 4000);

// Day 1: in-memory repository. Swapped for Prisma/Postgres in the
// persistence step — routes and domain code stay unchanged.
const app = createApp(new InMemorySessionRepository());

app.listen(port, () => {
  console.log(`engram-memory listening on http://localhost:${port}`);
});
