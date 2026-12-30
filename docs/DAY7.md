# Day 7 — Deploy-Ready

## What was built
- **Single-process production shape**: Express serves the built React dashboard and the API from one port; routes answer at both `/...` and `/api/...` (dashboard calls `/api/*` in dev via Vite proxy and in prod same-origin).
- **Demo seed** (`SEED_DEMO=1`): loads the sample Stubly session + 3 memories on boot, dedupe-safe, so a deployed URL opens on a working product.
- **Dockerfile** (multi-stage: build API + dashboard, slim runtime, healthcheck) + `railway.toml` + `.dockerignore`.
- **Deploy guide** (`docs/DEPLOY.md`): Railway from GitHub in ~5 minutes, env vars, optional pgvector persistence.

## Verified
- Production simulation: `npm run build` + web build, run with `SEED_DEMO=1` — dashboard at `/`, `/api/health` 200, seeded search returns the double-booking decision, 6 memories loaded.
- 31 tests + typecheck pass.
- Not verified: actual Docker image build (no Docker in dev VM) and the live Railway deploy — that needs Awanish's Railway account, steps in `docs/DEPLOY.md`.

## Checkpoint — explain in your own words
1. Why serve dashboard + API from one process for the demo?
2. What does `SEED_DEMO=1` do, and why is it safe to run on every boot?
3. What breaks if the deployed demo has no `DATABASE_URL`, and when is that acceptable?
4. Where do API keys live in deployment, and where must they never go?

## Next
Deploy on Railway, add the live link to README, run the real-provider eval with keys, then checkpoint explain-backs for Days 1–7 before any resume/LinkedIn claim.
