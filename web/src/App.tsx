import { useCallback, useEffect, useMemo, useState } from "react";
import {
  api,
  SAMPLE_SESSION,
  type ContextPack,
  type Observation,
  type SessionSummary,
} from "./api";

const TYPE_LABELS: Record<Observation["type"], string> = {
  fact: "Fact",
  decision: "Decision",
  debugging_note: "Debugging",
  tool_learning: "Tool learning",
  project_context: "Context",
};

function timeAgo(iso: string): string {
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export default function App() {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [observations, setObservations] = useState<Observation[]>([]);
  const [searchResults, setSearchResults] = useState<Observation[] | null>(null);
  const [pack, setPack] = useState<ContextPack | null>(null);
  const [query, setQuery] = useState("how do we stop double booking a slot?");
  const [project, setProject] = useState("stubly");
  const [tokenBudget, setTokenBudget] = useState(400);
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [feedbackGiven, setFeedbackGiven] = useState<Record<string, boolean>>({});

  const refresh = useCallback(async () => {
    const [sessionList, observationList] = await Promise.all([
      api.listSessions(),
      api.listObservations(),
    ]);
    setSessions(sessionList);
    setObservations(observationList);
  }, []);

  useEffect(() => {
    refresh().catch(() =>
      setError(
        "Cannot reach the Engram API. Start it with `npm run dev` in the repo root (port 4000), then reload.",
      ),
    );
  }, [refresh]);

  async function run(label: string, action: () => Promise<void>) {
    setBusy(label);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(null);
    }
  }

  const loadSample = () =>
    run("sample", async () => {
      const created = await api.importSession(SAMPLE_SESSION);
      await api.processSession(created.id);
      await refresh();
    });

  const processOne = (id: string) =>
    run(`process-${id}`, async () => {
      await api.processSession(id);
      await refresh();
    });

  const search = () =>
    run("search", async () => {
      setSearchResults(await api.searchMemories(query, project));
    });

  const buildPack = () =>
    run("pack", async () => {
      setPack(await api.contextPack(query, project, tokenBudget));
      setCopied(false);
    });

  const visibleObservations = useMemo(() => {
    const source = searchResults ?? observations;
    return typeFilter === "all"
      ? source
      : source.filter((o) => o.type === typeFilter);
  }, [observations, searchResults, typeFilter]);

  const processedCount = sessions.filter((s) => s.status === "processed").length;
  const redactions = sessions.reduce((sum, s) => sum + s.redactionCount, 0);

  return (
    <div className="page">
      <header className="hero">
        <div>
          <h1>Engram</h1>
          <p>Persistent memory for coding agents — capture, extract, retrieve, inject.</p>
        </div>
        <div className="stats">
          <div className="stat"><strong>{sessions.length}</strong><span>sessions</span></div>
          <div className="stat"><strong>{processedCount}</strong><span>processed</span></div>
          <div className="stat"><strong>{observations.length}</strong><span>memories</span></div>
          <div className="stat"><strong>{redactions}</strong><span>secrets redacted</span></div>
        </div>
      </header>

      {error && <div className="error">{error}</div>}

      <main className="grid">
        <section className="card">
          <div className="card-head">
            <h2>Sessions</h2>
            <button onClick={loadSample} disabled={busy !== null}>
              {busy === "sample" ? "Working…" : "Load sample session"}
            </button>
          </div>
          {sessions.length === 0 ? (
            <p className="empty">
              No sessions yet. Load the sample to see the full loop: capture →
              redact → extract → embed.
            </p>
          ) : (
            <ul className="list">
              {sessions.map((session) => (
                <li key={session.id} className="row">
                  <div>
                    <strong>{session.projectName}</strong>
                    <span className="muted">
                      {" "}· {session.eventCount} events · {timeAgo(session.createdAt)}
                      {session.redactionCount > 0 &&
                        ` · ${session.redactionCount} secret(s) redacted`}
                    </span>
                  </div>
                  {session.status === "processed" ? (
                    <span className="badge done">processed</span>
                  ) : (
                    <button
                      className="ghost"
                      onClick={() => processOne(session.id)}
                      disabled={busy !== null}
                    >
                      {busy === `process-${session.id}` ? "Extracting…" : "Extract memories"}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <div className="card-head">
            <h2>{searchResults ? "Search results" : "Memories"}</h2>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              aria-label="Filter by memory type"
            >
              <option value="all">All types</option>
              {Object.entries(TYPE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>

          <div className="searchbar">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Ask what a new session needs to know…"
              onKeyDown={(e) => e.key === "Enter" && search()}
            />
            <input
              className="project"
              value={project}
              onChange={(e) => setProject(e.target.value)}
              placeholder="project"
              aria-label="Project name"
            />
            <button onClick={search} disabled={busy !== null}>
              {busy === "search" ? "Searching…" : "Search"}
            </button>
            {searchResults && (
              <button className="ghost" onClick={() => setSearchResults(null)}>
                Clear
              </button>
            )}
          </div>

          {visibleObservations.length === 0 ? (
            <p className="empty">No memories yet — process a session first.</p>
          ) : (
            <ul className="list">
              {visibleObservations.map((observation) => (
                <li key={observation.id} className="memory">
                  <div className="memory-head">
                    <span className={`badge type-${observation.type}`}>
                      {TYPE_LABELS[observation.type]}
                    </span>
                    <span className="muted">
                      {observation.projectName} · {timeAgo(observation.createdAt)} ·
                      confidence {Math.round(observation.confidence * 100)}%
                      {observation.score !== undefined &&
                        ` · score ${observation.score.toFixed(2)}`}
                      {observation.provider === "stub" && " · stub"}
                    </span>
                  </div>
                  <strong>{observation.title}</strong>
                  <p>{observation.summary}</p>
                  <div className="feedback">
                    <span className="muted">Was this useful?</span>
                    <button
                      className="ghost small"
                      disabled={feedbackGiven[observation.id] !== undefined}
                      onClick={() =>
                        run(`fb-${observation.id}`, async () => {
                          await api.feedback(observation.id, true);
                          setFeedbackGiven((f) => ({ ...f, [observation.id]: true }));
                        })
                      }
                    >
                      {feedbackGiven[observation.id] === true ? "Marked useful" : "Useful"}
                    </button>
                    <button
                      className="ghost small"
                      disabled={feedbackGiven[observation.id] !== undefined}
                      onClick={() =>
                        run(`fb-${observation.id}`, async () => {
                          await api.feedback(observation.id, false);
                          setFeedbackGiven((f) => ({ ...f, [observation.id]: false }));
                        })
                      }
                    >
                      {feedbackGiven[observation.id] === false ? "Marked not useful" : "Not useful"}
                    </button>
                  </div>
                  {observation.tags.length > 0 && (
                    <div className="tags">
                      {observation.tags.map((tag) => (
                        <span key={tag} className="tag">{tag}</span>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card wide">
          <div className="card-head">
            <h2>Context pack for a new session</h2>
            <div className="pack-controls">
              <label>
                Token budget
                <input
                  type="number"
                  min={100}
                  max={8000}
                  step={100}
                  value={tokenBudget}
                  onChange={(e) => setTokenBudget(Number(e.target.value))}
                />
              </label>
              <button onClick={buildPack} disabled={busy !== null}>
                {busy === "pack" ? "Building…" : "Build context pack"}
              </button>
              {pack && (
                <button
                  className="ghost"
                  onClick={async () => {
                    await navigator.clipboard.writeText(pack.context);
                    setCopied(true);
                  }}
                >
                  {copied ? "Copied" : "Copy"}
                </button>
              )}
            </div>
          </div>
          {pack ? (
            <>
              <p className="muted">
                {pack.memoryIds.length} memories · ~{pack.estimatedTokens} /{" "}
                {pack.tokenBudget} tokens — paste this into a new agent session.
              </p>
              <pre className="pack">{pack.context}</pre>
            </>
          ) : (
            <p className="empty">
              Uses the search query and project above. The pack is ranked,
              trimmed to the token budget, and ready to inject into an agent prompt.
            </p>
          )}
        </section>
      </main>

      <footer className="muted">
        Engram — work in progress. Stub providers are labeled; set GROQ_API_KEY /
        COHERE_API_KEY / DATABASE_URL for the real pipeline.
      </footer>
    </div>
  );
}
