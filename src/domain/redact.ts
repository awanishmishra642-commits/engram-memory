/**
 * Secret redaction — runs BEFORE anything is stored or sent to an LLM.
 *
 * Coding sessions routinely contain API keys (in commands, env dumps, or
 * error traces). A memory system that stores those verbatim would leak
 * them into every future context pack, so redaction is step zero of the
 * pipeline, not a cleanup step at the end.
 */
const patterns: Array<{ name: string; regex: RegExp; replace: string }> = [
  // OpenAI / Groq style keys: sk-..., gsk_...
  { name: "api-key", regex: /\b(?:sk|gsk)-[A-Za-z0-9_-]{16,}\b/g, replace: "[REDACTED_API_KEY]" },
  // GitHub tokens
  { name: "github-token", regex: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, replace: "[REDACTED_GITHUB_TOKEN]" },
  // AWS access key ids
  { name: "aws-key", regex: /\bAKIA[0-9A-Z]{16}\b/g, replace: "[REDACTED_AWS_KEY]" },
  // Bearer tokens in headers / curl commands
  { name: "bearer", regex: /\bBearer\s+[A-Za-z0-9._-]{10,}/g, replace: "Bearer [REDACTED_TOKEN]" },
  // key=value / key: value assignments for sensitive names
  {
    name: "assignment",
    // The name may carry a prefix (GROQ_API_KEY, DB_PASSWORD), so the
    // sensitive word is matched inside a longer identifier.
    regex: /([A-Za-z0-9_-]*(?:api[_-]?key|access[_-]?token|auth[_-]?token|password|passwd|secret)[A-Za-z0-9_-]*)(\s*[:=]\s*)("[^"]*"|'[^']*'|\S+)/gi,
    replace: "$1$2[REDACTED]",
  },
  // Passwords inside connection URLs: postgres://user:pass@host
  {
    name: "url-password",
    regex: /(\b[a-z][a-z0-9+.-]*:\/\/[^:\s/@]+:)([^@\s/]+)(@)/gi,
    replace: "$1[REDACTED]$3",
  },
];

export interface RedactionResult {
  text: string;
  count: number;
}

export function redactSecrets(input: string): RedactionResult {
  let text = input;
  let count = 0;
  for (const { regex, replace } of patterns) {
    text = text.replace(regex, (...args) => {
      count += 1;
      // Expand $1-style backreferences in the replacement manually,
      // because we are using a replacer function to count matches.
      const groups = args.slice(1, -2) as string[];
      return replace.replace(/\$(\d)/g, (_, n: string) => groups[Number(n) - 1] ?? "");
    });
  }
  return { text, count };
}
