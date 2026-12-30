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

const PIPELINE = [
  { step: "Capture", detail: "typed session events" },
  { step: "Redact", detail: "secrets never stored" },
  { step: "Extract", detail: "LLM observations" },
  { step: "Embed", detail: "vector + metadata" },
  { step: "Retrieve", detail: "ranked by relevance" },
  { step: "Inject", detail: "token-budgeted pack" },
];

function timeAgo(iso: string): string {
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function Logo() {
  return (
    <svg className="logo" viewBox="0 0 40 40" aria-hidden="true">
      <defs>
        <linearGradient id="lg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#7c6cff" />
          <stop offset="100%" stopColor="#22d3ee" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="36" height="36" rx="10" fill="url(#lg)" />
      <circle cx="14" cy="14" r="3" fill="#0b0f1a" />
      <circle cx="27" cy="17" r="2.4" fill="#0b0f1a" />
      <circle cx="18" cy="27" r="2.4" fill="#0b0f1a" />
      <path d="M14 14 L27 17 L18 27 Z" stroke="#0b0f1a" strokeWidth="1.8" fill="none" />
    </svg>
  );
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

  const stats = [
    { value: sessions.length, label: "Sessions captured" },
    { value: processedCount, label: "Sessions processed" },
    { value: observations.length, label: "Memories stored" },
    { value: redactions, label: "Secrets redacted" },
  ];

  return (
    <div className="page">
      <div className="glow glow-a" aria-hidden="true" />
      <div className="glow glow-b" aria-hidden="true" />

      <nav className="nav">
        <div className="brand">
          <Logo />
          <span>Engram</span>
        </div>
        <div className="nav-links">
          <a href="https://github.com/awanishmishra642-commits/engram-memory" target="_blank" rel="noreferrer">
            GitHub
          </a>
          <span className="live-pill"><span className="dot" /> Live demo</span>
        </div>
      </nav>

      <header className="hero">
        <p className="eyebrow">Persistent memory for coding agents</p>
        <h1>
          Your agent forgets.
          <br />
          <span className="gradient-text">Engram remembers.</span>
        </h1>
        <p className="hero-sub">
          Coding agents lose everything between sessions — decisions get
          re-argued, debugging discoveries vanish. Engram captures each
          session, extracts what matters, and injects it into the next one.
        </p>
        <div className="pipeline">
          {PIPELINE.map((item, i) => (
            <div className="pipe-step" key={item.step}>
              <span className="pipe-num">{i + 1}</span>
              <div>
                <strong>{item.step}</strong>
                <span>{item.detail}</span>
              </div>
              {i < PIPELINE.length - 1 && <span className="pipe-arrow">→</span>}
            </div>
          ))}
        </div>
        <div className="stats">
          {stats.map((stat) => (
            <div className="stat" key={stat.label}>
              <strong>{stat.value}</strong>
              <span>{stat.label}</span>
            </div>
          ))}
        </div>
      </header>

      {error && <div className="error">{error}</div>}

      <main className="grid">
        <section className="card sessions-card">
          <div className="card-head">
            <div>
              <h2>Sessions</h2>
              <p className="card-sub">Raw coding sessions, captured as typed events.</p>
            </div>
            <button className="primary" onClick={loadSample} disabled={busy !== null}>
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
                  <div className="row-main">
                    <strong>{session.projectName}</strong>
                    <span className="muted">
                      {session.eventCount} events · {timeAgo(session.createdAt)}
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

          <div className="mcp-box">
            <h3>Agents plug in over MCP</h3>
            <code>get_context · search_memory · save_memory · capture_session · mark_feedback</code>
            <p>
              Claude Code, Cursor, or any MCP client gets persistent memory as
              five tools — no copy-pasting context between sessions.
            </p>
          </div>
        </section>

        <section className="card memories-card">
          <div className="card-head">
            <div>
              <h2>{searchResults ? "Search results" : "Memories"}</h2>
              <p className="card-sub">
                {searchResults
                  ? "Ranked by similarity, confidence, recency, and feedback."
                  : "What Engram kept from past sessions."}
              </p>
            </div>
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
            <button className="primary" onClick={search} disabled={busy !== null}>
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
                      {observation.projectName} · {timeAgo(observation.createdAt)}
                      {observation.score !== undefined &&
                        ` · score ${observation.score.toFixed(2)}`}
                      {observation.provider === "stub" && " · stub"}
                    </span>
                  </div>
                  <strong className="memory-title">{observation.title}</strong>
                  <p>{observation.summary}</p>
                  <div className="confidence">
                    <span>confidence</span>
                    <div className="conf-bar">
                      <div
                        className="conf-fill"
                        style={{ width: `${Math.round(observation.confidence * 100)}%` }}
                      />
                    </div>
                    <span>{Math.round(observation.confidence * 100)}%</span>
                  </div>
                  <div className="memory-foot">
                    <div className="tags">
                      {observation.tags.map((tag) => (
                        <span key={tag} className="tag">{tag}</span>
                      ))}
                    </div>
                    <div className="feedback">
                      <button
                        className={`ghost small ${feedbackGiven[observation.id] === true ? "chosen" : ""}`}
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
                        className={`ghost small ${feedbackGiven[observation.id] === false ? "chosen" : ""}`}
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
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card wide">
          <div className="card-head">
            <div>
              <h2>Context pack for a new session</h2>
              <p className="card-sub">
                Ranked memories, trimmed to a token budget, ready to inject
                into an agent prompt.
              </p>
            </div>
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
              <button className="primary" onClick={buildPack} disabled={busy !== null}>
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
                {pack.tokenBudget} tokens
              </p>
              <div className="terminal">
                <div className="terminal-bar">
                  <span /><span /><span />
                  <em>context-pack.md</em>
                </div>
                <pre className="pack">{pack.context}</pre>
              </div>
            </>
          ) : (
            <p className="empty">
              Uses the search query and project above. Try it — this is the
              exact text a new agent session would start with.
            </p>
          )}
        </section>
      </main>

      <footer>
        <span>Engram — built in the open, branch by branch.</span>
        <span className="muted">
          Demo runs labeled stub providers; set GROQ_API_KEY / COHERE_API_KEY /
          DATABASE_URL for the real pipeline.
        </span>
      </footer>
    </div>
  );
}
