# Deploying Engram

One Docker image serves the API and the dashboard on a single port, so
any container host works. Railway steps below (Stubly already lives
there); Render/Fly work the same way with the Dockerfile.

## Railway (recruiter demo, ~5 minutes)
1. Railway dashboard → **New Project → Deploy from GitHub repo** →
   `awanishmishra642-commits/engram-memory`. Railway reads
   `railway.toml` + `Dockerfile` and builds automatically.
2. Service → **Variables** → add `SEED_DEMO=1` so the demo URL opens
   with sample memories instead of an empty dashboard.
3. Service → **Settings → Networking → Generate Domain**. That URL is
   the live demo link for the resume/LinkedIn.
4. Optional, for real providers (keys go in Railway variables only,
   never in git or chat): `GROQ_API_KEY`, `COHERE_API_KEY`.
5. Optional, for persistence across restarts: add a Postgres database
   with the **pgvector** extension, set `DATABASE_URL`, and run the
   migration once:
   `psql "$DATABASE_URL" -f prisma/migrations/20261230000000_init/migration.sql`
   (Verify `CREATE EXTENSION vector;` succeeds on that database —
   not every hosted Postgres allows it.)

Without `DATABASE_URL` the demo runs in-memory: fine for a recruiter
clicking around, but memories reset on restart (the seed reloads).

## Local Docker
```bash
docker build -t engram-memory .
docker run -p 4000:4000 -e SEED_DEMO=1 engram-memory
# open http://localhost:4000
```

## Production shape (no Docker)
```bash
npm ci && npm run build
cd web && npm ci && npm run build && cd ..
SEED_DEMO=1 npm start   # serves dashboard + API on $PORT (default 4000)
```

## Verified before shipping this guide
- Production simulation locally: built API + dashboard, ran with
  `SEED_DEMO=1`, `/` served the dashboard, `/api/health` OK, search
  returned the seeded double-booking decision, 6 seeded memories.
- The Dockerfile itself was not built in the dev VM (no Docker
  there); its steps mirror the verified local build commands.
