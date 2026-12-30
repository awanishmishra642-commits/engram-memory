import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src/domain/redact.js";

describe("redactSecrets", () => {
  it("redacts sk- style API keys", () => {
    const { text, count } = redactSecrets("key is sk-abcdefghijklmnopqrstuvwx done");
    expect(text).not.toContain("sk-abcdefghijklmnopqrstuvwx");
    expect(text).toContain("[REDACTED_API_KEY]");
    expect(count).toBe(1);
  });

  it("redacts key=value assignments", () => {
    const { text } = redactSecrets("GROQ_API_KEY=abc123secret npm test");
    expect(text).toBe("GROQ_API_KEY=[REDACTED] npm test");
  });

  it("redacts passwords inside connection URLs but keeps the host", () => {
    const { text } = redactSecrets("postgres://engram:hunter2@localhost:5432/engram");
    expect(text).toBe("postgres://engram:[REDACTED]@localhost:5432/engram");
  });

  it("redacts bearer tokens and GitHub tokens", () => {
    const { text, count } = redactSecrets(
      "Authorization: Bearer abcdefghij.klmnop and ghp_1234567890abcdefghij1234",
    );
    expect(text).not.toContain("abcdefghij.klmnop");
    expect(text).not.toContain("ghp_1234567890abcdefghij1234");
    expect(count).toBe(2);
  });

  it("leaves ordinary debugging text untouched", () => {
    const input = "Unique constraint failed on bookings_slot_id_key";
    const { text, count } = redactSecrets(input);
    expect(text).toBe(input);
    expect(count).toBe(0);
  });
});
