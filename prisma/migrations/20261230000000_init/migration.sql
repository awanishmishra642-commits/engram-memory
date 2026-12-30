-- Engram initial schema: PostgreSQL + pgvector.
-- Mirrors prisma/schema.prisma. Apply with `npx prisma migrate deploy`
-- (or psql) after `docker compose up -d`.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TYPE "ObservationType" AS ENUM (
  'fact', 'decision', 'debugging_note', 'tool_learning', 'project_context'
);

CREATE TYPE "SessionStatus" AS ENUM ('captured', 'processed');

CREATE TABLE "projects" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "name" TEXT NOT NULL,
  "repo_path" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "projects_name_key" ON "projects"("name");

CREATE TABLE "sessions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "project_id" UUID NOT NULL,
  "source" TEXT NOT NULL DEFAULT 'import',
  "status" "SessionStatus" NOT NULL DEFAULT 'captured',
  "events" JSONB NOT NULL DEFAULT '[]',
  "transcript" TEXT NOT NULL,
  "redaction_count" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "sessions_project_id_created_at_idx"
  ON "sessions"("project_id", "created_at");
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_project_id_fkey"
  FOREIGN KEY ("project_id") REFERENCES "projects"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "observations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "project_id" UUID NOT NULL,
  "session_id" UUID NOT NULL,
  "type" "ObservationType" NOT NULL,
  "title" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
  "provider" TEXT NOT NULL DEFAULT 'stub',
  -- 384 = Cohere embed-english-light-v3.0. Pinned deliberately:
  -- a different embedding model means re-embedding every row.
  "embedding" vector(384),
  "superseded_by" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "observations_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "observations_project_id_type_created_at_idx"
  ON "observations"("project_id", "type", "created_at");
-- Approximate nearest-neighbour index for cosine search. HNSW builds
-- incrementally and needs no training data, unlike IVFFlat.
CREATE INDEX "observations_embedding_hnsw_idx"
  ON "observations" USING hnsw ("embedding" vector_cosine_ops);
ALTER TABLE "observations" ADD CONSTRAINT "observations_project_id_fkey"
  FOREIGN KEY ("project_id") REFERENCES "projects"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "observations" ADD CONSTRAINT "observations_session_id_fkey"
  FOREIGN KEY ("session_id") REFERENCES "sessions"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "feedback" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "observation_id" UUID NOT NULL,
  "useful" BOOLEAN NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "feedback_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_observation_id_fkey"
  FOREIGN KEY ("observation_id") REFERENCES "observations"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
