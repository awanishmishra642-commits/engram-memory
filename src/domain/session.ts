import { randomUUID } from "node:crypto";
import { redactSecrets } from "./redact.js";
import type { SessionEvent, SessionImport, StoredSession } from "./types.js";

/** Render typed events into the plain-text transcript the LLM will read. */
export function renderTranscript(events: SessionEvent[]): string {
  return events
    .map((event) => {
      const label = event.source ? `${event.kind} (${event.source})` : event.kind;
      return `[${label}] ${event.content}`;
    })
    .join("\n");
}

/**
 * Turn a validated import into a stored session:
 * redact every event first, then render the transcript from the
 * already-redacted events so no secret can reach storage or the LLM.
 */
export function captureSession(input: SessionImport): StoredSession {
  let redactionCount = 0;
  const events = input.events.map((event) => {
    const { text, count } = redactSecrets(event.content);
    redactionCount += count;
    return { ...event, content: text };
  });

  return {
    id: randomUUID(),
    projectName: input.projectName,
    source: input.source,
    events,
    transcript: renderTranscript(events),
    redactionCount,
    status: "captured",
    createdAt: new Date().toISOString(),
  };
}
