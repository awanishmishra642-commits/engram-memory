import { readFile } from "node:fs/promises";

/**
 * engram CLI — talks to a running Engram API (ENGRAM_API_URL,
 * default http://localhost:4000).
 *
 *   engram save    --project stubly --type decision --title "..." --summary "..."
 *   engram search  --project stubly "how do we stop double booking?"
 *   engram context --project stubly --budget 400 "double booking checkout"
 *   engram import  examples/sample-session.json [--process]
 *   engram list
 */
const API = process.env.ENGRAM_API_URL ?? "http://localhost:4000";

function parseFlags(args: string[]): {
  flags: Record<string, string>;
  positional: string[];
} {
  const flags: Record<string, string> = {};
  const positional: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = args[i + 1];
      if (next && !next.startsWith("--")) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = "true";
      }
    } else {
      positional.push(arg);
    }
  }
  return { flags, positional };
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API}${path}`, {
      headers: { "content-type": "application/json" },
      ...init,
    });
  } catch {
    throw new Error(
      `Cannot reach Engram API at ${API}. Start it with \`npm run dev\` first.`,
    );
  }
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(String(body.message ?? body.error ?? `HTTP ${response.status}`));
  }
  return body as T;
}

const HELP = `engram — persistent memory for coding agents

Commands:
  save     --project <name> --type <fact|decision|debugging_note|tool_learning|project_context>
           --title "..." --summary "..." [--tags a,b]
  search   [--project <name>] "<query>"
  context  [--project <name>] [--budget 800] "<query>"
  import   <session.json> [--process]
  list

Environment: ENGRAM_API_URL (default http://localhost:4000)`;

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const { flags, positional } = parseFlags(rest);

  switch (command) {
    case "save": {
      if (!flags.project || !flags.title || !flags.summary) {
        throw new Error("save needs --project, --title and --summary");
      }
      const result = await api<{ saved: boolean; duplicateOf?: string }>("/memories", {
        method: "POST",
        body: JSON.stringify({
          projectName: flags.project,
          observation: {
            type: flags.type ?? "fact",
            title: flags.title,
            summary: flags.summary,
            tags: flags.tags ? flags.tags.split(",").map((t) => t.trim()) : [],
            confidence: 0.8,
          },
        }),
      });
      console.log(
        result.saved
          ? "Memory saved."
          : `Skipped — near-duplicate of existing memory ${result.duplicateOf}.`,
      );
      break;
    }
    case "search": {
      const query = positional.join(" ");
      if (!query) throw new Error('search needs a query: engram search "..."');
      const results = await api<
        Array<{ type: string; title: string; summary: string; score: number }>
      >("/memories/search", {
        method: "POST",
        body: JSON.stringify({ query, projectName: flags.project }),
      });
      if (results.length === 0) {
        console.log("No relevant memories found.");
        break;
      }
      for (const memory of results) {
        console.log(`[${memory.type}] ${memory.title} (score ${memory.score.toFixed(2)})`);
        console.log(`  ${memory.summary}\n`);
      }
      break;
    }
    case "context": {
      const query = positional.join(" ");
      if (!query) throw new Error('context needs a query: engram context "..."');
      const pack = await api<{ context: string; estimatedTokens: number }>(
        "/context",
        {
          method: "POST",
          body: JSON.stringify({
            query,
            projectName: flags.project,
            tokenBudget: flags.budget ? Number(flags.budget) : undefined,
          }),
        },
      );
      console.log(pack.context);
      console.error(`\n(~${pack.estimatedTokens} tokens)`);
      break;
    }
    case "import": {
      const file = positional[0];
      if (!file) throw new Error("import needs a session JSON file");
      const payload = JSON.parse(await readFile(file, "utf8")) as unknown;
      const session = await api<{ id: string; redactionCount: number }>(
        "/sessions/import",
        { method: "POST", body: JSON.stringify(payload) },
      );
      console.log(
        `Session captured: ${session.id} (${session.redactionCount} secret(s) redacted)`,
      );
      if (flags.process) {
        const result = await api<{ observations: unknown[] }>(
          `/sessions/${session.id}/process`,
          { method: "POST" },
        );
        console.log(`Extracted ${result.observations.length} memories.`);
      }
      break;
    }
    case "list": {
      const observations = await api<
        Array<{ type: string; projectName: string; title: string }>
      >("/observations");
      if (observations.length === 0) {
        console.log("No memories stored yet.");
        break;
      }
      for (const memory of observations) {
        console.log(`[${memory.type}] (${memory.projectName}) ${memory.title}`);
      }
      break;
    }
    default:
      console.log(HELP);
      if (command && command !== "help" && command !== "--help") {
        process.exitCode = 1;
      }
  }
}

main().catch((error: Error) => {
  console.error(`Error: ${error.message}`);
  process.exit(1);
});
