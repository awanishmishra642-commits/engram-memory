import {
  extractionResultSchema,
  type ExtractedObservation,
} from "../domain/observation.js";
import type { SessionEvent } from "../domain/types.js";
import {
  buildExtractionUserPrompt,
  EXTRACTION_SYSTEM_PROMPT,
} from "./prompt.js";

/**
 * Extraction provider interface: the pipeline depends on this, not on
 * a vendor. Groq is the real implementation; the stub exists so the
 * full loop (capture -> process -> observations) runs and is testable
 * offline with no API key.
 */
export interface ExtractionProvider {
  readonly name: string;
  extract(input: {
    projectName: string;
    transcript: string;
    events: SessionEvent[];
  }): Promise<ExtractedObservation[]>;
}

export class ExtractionError extends Error {}

export class GroqExtractionProvider implements ExtractionProvider {
  readonly name = "groq";

  constructor(
    private readonly apiKey: string,
    private readonly model: string = process.env.GROQ_MODEL ??
      "openai/gpt-oss-120b",
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async extract(input: {
    projectName: string;
    transcript: string;
    events: SessionEvent[];
  }): Promise<ExtractedObservation[]> {
    const response = await this.fetchFn(
      "https://api.groq.com/openai/v1/chat/completions",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          temperature: 0.1,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: EXTRACTION_SYSTEM_PROMPT },
            {
              role: "user",
              content: buildExtractionUserPrompt(
                input.projectName,
                input.transcript,
              ),
            },
          ],
        }),
      },
    );

    if (!response.ok) {
      // Never include the key or request body in the error.
      throw new ExtractionError(
        `Groq extraction failed with HTTP ${response.status}`,
      );
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = payload.choices?.[0]?.message?.content;
    if (!content) {
      throw new ExtractionError("Groq extraction returned no content");
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      throw new ExtractionError("Groq extraction returned invalid JSON");
    }

    const result = extractionResultSchema.safeParse(parsed);
    if (!result.success) {
      throw new ExtractionError(
        `Groq extraction failed schema validation: ${result.error.issues
          .map((issue) => issue.path.join("."))
          .join(", ")}`,
      );
    }
    return result.data.observations;
  }
}

/**
 * Deterministic offline extractor for demos and tests. It maps typed
 * events to observations with simple rules — it is NOT an LLM and its
 * output is labeled provider="stub" so it is never mistaken for one.
 */
export class StubExtractionProvider implements ExtractionProvider {
  readonly name = "stub";

  async extract(input: {
    events: SessionEvent[];
  }): Promise<ExtractedObservation[]> {
    const observations: ExtractedObservation[] = [];
    for (const event of input.events) {
      const title = event.content.slice(0, 80).trim();
      if (event.kind === "decision") {
        observations.push({
          type: "decision",
          title,
          summary: event.content,
          tags: [],
          confidence: 0.6,
        });
      } else if (event.kind === "error") {
        observations.push({
          type: "debugging_note",
          title,
          summary: event.content,
          tags: event.source ? [event.source] : [],
          confidence: 0.6,
        });
      } else if (event.kind === "file_change") {
        observations.push({
          type: "fact",
          title,
          summary: event.content,
          tags: event.source ? [event.source] : [],
          confidence: 0.5,
        });
      }
    }
    return observations;
  }
}
