export interface SessionSummary {
  id: string;
  projectName: string;
  source: string;
  status: "captured" | "processed";
  eventCount: number;
  redactionCount: number;
  createdAt: string;
}

export interface Observation {
  id: string;
  sessionId: string;
  projectName: string;
  type: "fact" | "decision" | "debugging_note" | "tool_learning" | "project_context";
  title: string;
  summary: string;
  tags: string[];
  confidence: number;
  provider: string;
  createdAt: string;
  similarity?: number;
  score?: number;
}

export interface ContextPack {
  context: string;
  estimatedTokens: number;
  tokenBudget: number;
  memoryIds: string[];
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    headers: { "content-type": "application/json" },
    ...init,
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      error?: string;
      message?: string;
    };
    throw new Error(body.message ?? body.error ?? `HTTP ${response.status}`);
  }
  return response.json() as Promise<T>;
}

export const api = {
  health: () => request<{ status: string }>("/health"),
  listSessions: () => request<SessionSummary[]>("/sessions"),
  listObservations: () => request<Observation[]>("/observations"),
  importSession: (payload: unknown) =>
    request<{ id: string }>("/sessions/import", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  processSession: (id: string) =>
    request<{ observations: Observation[]; provider: string }>(
      `/sessions/${id}/process`,
      { method: "POST" },
    ),
  searchMemories: (query: string, projectName?: string) =>
    request<Observation[]>("/memories/search", {
      method: "POST",
      body: JSON.stringify({ query, projectName: projectName || undefined }),
    }),
  feedback: (id: string, useful: boolean) =>
    request<{ ok: boolean }>(`/observations/${id}/feedback`, {
      method: "POST",
      body: JSON.stringify({ useful }),
    }),
  contextPack: (query: string, projectName: string, tokenBudget: number) =>
    request<ContextPack>("/context", {
      method: "POST",
      body: JSON.stringify({ query, projectName, tokenBudget }),
    }),
};

/** Same sample as examples/sample-session.json — note the fake key, which the API redacts. */
export const SAMPLE_SESSION = {
  projectName: "stubly",
  source: "import",
  events: [
    {
      kind: "conversation",
      content:
        "Bookings sometimes double-book the same slot when two users check out at once.",
    },
    {
      kind: "error",
      source: "prisma",
      content:
        "Unique constraint failed on bookings_slot_id_key during concurrent checkout.",
    },
    {
      kind: "decision",
      content:
        "Decided to enforce one active booking per slot with a partial unique index instead of application-level locking.",
    },
    {
      kind: "command",
      source: "shell",
      content: "GROQ_API_KEY=sk-examplefake0000000000000000 npm test",
    },
    {
      kind: "file_change",
      source: "prisma/schema.prisma",
      content:
        "Added @@unique([slotId]) guard for active bookings and a regression test for concurrent checkout.",
    },
  ],
};
