# Day 5 — MCP Server + CLI

## What was built
- **Service layer** (`src/service.ts`): capture, process, save-memory, search, and context-pack operations in one place, shared by the HTTP API and the MCP server so every surface gets identical redaction/dedupe/ranking.
- **MCP server** (`src/mcp.ts`, stdio, official `@modelcontextprotocol/sdk`) with four tools for coding agents:
  - `get_context` — start of session: relevant memories as a token-budgeted pack
  - `search_memory` — mid-session semantic lookup
  - `save_memory` — record a decision/fact (redacted, embedded, deduped)
  - `capture_session` — end of session: typed events → extracted memories
- **CLI** (`src/cli.ts`): `engram save / search / context / import [--process] / list`, talking to a running API (`ENGRAM_API_URL`).
- `POST /memories` endpoint for direct memory saves.
- Build fix: `tsconfig.build.json` so `dist/` mirrors `src/` (cli/mcp/server entry points at the top level).

## Connect an MCP client
Build once (`npm run build`), then point the client at the stdio server. Example (Claude Code style `.mcp.json`):

```json
{
  "mcpServers": {
    "engram": {
      "command": "node",
      "args": ["/absolute/path/to/engram-memory/dist/mcp.js"],
      "env": {
        "DATABASE_URL": "postgresql://engram:engram@localhost:5432/engram",
        "GROQ_API_KEY": "...",
        "COHERE_API_KEY": "..."
      }
    }
  }
}
```

Without keys/database it still runs on labeled stubs + in-memory storage — fine for a demo, not for real memory (data dies with the process).

## Verified
- 28 tests passing, including MCP tests over an in-memory transport: tool list, save→context round-trip, capture with secret redaction.
- Raw JSON-RPC smoke over stdio: initialize + tools/list returns the four tools.
- CLI smoke against a live API: import sample (2 secrets redacted) → save memory → search finds the double-booking decision.
- Not yet connected to a real MCP client (Claude Code/Cursor) on Awanish's machine.

## Checkpoint — explain in your own words
1. What is MCP, and why expose memory as tools instead of only a REST API?
2. Why must the MCP server log to stderr, never stdout?
3. Why does the CLI talk to the HTTP API while the MCP server uses the service directly?
4. What happens to memories if the MCP server runs without `DATABASE_URL`?

## Next (Day 6)
Eval set (recall@k on fixed queries, duplicate rate), feedback endpoint, stale-memory superseding, then deploy + README demo GIF. Checkpoint explain-backs for Days 1–5 are owed before any resume claim.
