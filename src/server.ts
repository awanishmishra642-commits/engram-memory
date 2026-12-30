import "dotenv/config";
import { createApp } from "./app.js";
import { createServiceFromEnv } from "./runtime.js";

const port = Number(process.env.PORT ?? 4000);
const service = createServiceFromEnv();
const app = createApp(service.repository, service.extractor, service.embedder);

app.listen(port, () => {
  console.log(`engram-memory listening on http://localhost:${port}`);
});
