# Day 4 — React Dashboard

## What was built
- `web/` — React 19 + TypeScript + Vite dashboard (dark UI, responsive).
- Stats header: sessions, processed, memories, secrets redacted.
- Sessions panel: list with status, "Load sample session" (import + extract in one click), per-session "Extract memories".
- Memories panel: all observations with type badges, confidence, tags; semantic search box + project filter; type filter.
- Context-pack panel: token-budget control, build + copy-to-clipboard, token estimate.
- Dev/preview proxy: UI calls `/api/*`, Vite forwards to the API on :4000 — no hard-coded host or CORS handling in UI code.
- API-down state explains how to start the API instead of showing a blank page.

## Run it
```bash
npm run dev          # API on :4000 (repo root)
npm run dev:web      # dashboard on :5173
```
First run: `cd web && npm install` once.

## Verified
- `npm run build` in `web/` passes (typecheck + Vite build).
- Served the built dashboard and drove the exact calls the UI makes through its proxy: import sample → process → 3 observations listed → context pack built (2 memories, ~142 tokens).
- Not yet visually reviewed in a real browser — layout check is pending on Awanish's screen.

## Checkpoint — explain in your own words
1. Why does the dashboard call `/api/*` through a Vite proxy instead of `localhost:4000` directly?
2. Where does dashboard state live, and what happens on reload? (Hint: the API is the source of truth.)
3. Why show confidence and the stub label on every memory?

## Next (Day 5)
MCP server + CLI (`engram save / search / context`) so coding agents can call Engram directly — the differentiator. Then eval set + deploy.
