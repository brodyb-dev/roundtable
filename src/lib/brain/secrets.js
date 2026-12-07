// secrets.js (brain) – keep keys and passwords out of the brain.
//
// The brain is plain text that gets sent to AIs, so nothing that looks like an
// API key, token or password may be saved there. findSecrets() is run on every
// proposal and every save; a hit blocks it with a plain message.

/** Patterns for key-shaped text. Each has a name the message can show. */
const PATTERNS = [
  { name: "an Anthropic key", re: /\bsk-ant-[A-Za-z0-9_-]{16,}/ },
  { name: "an OpenAI-style key", re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/ },
  { name: "a Google key", re: /\bAIza[0-9A-Za-z_-]{30,}/ },
  { name: "an xAI key", re: /\bxai-[A-Za-z0-9]{20,}/ },
  { name: "a Groq key", re: /\bgsk_[A-Za-z0-9]{20,}/ },
  { name: "a Hugging Face token", re: /\bhf_[A-Za-z0-9]{20,}/ },
  { name: "a GitHub token", re: /\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{20,}/ },
  { name: "an AWS key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "a Slack token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { name: "a private key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: "a password", re: /\b(?:password|passwd|pwd|passcode)\s*[:=]\s*\S{4,}/i },
  { name: "a secret or token", re: /\b(?:api[_-]?key|secret|access[_-]?token|auth[_-]?token)\s*[:=]\s*["']?[A-Za-z0-9_\-.]{12,}/i },
];

/**
 * What in `text` looks like a secret. `knownKeys` are the person's saved API
 * keys; any of them appearing in the text counts too, whatever its shape.
 * @returns {string[]} names like "an OpenAI-style key" (empty = clean)
 */
export function findSecrets(text, knownKeys = []) {
  const s = String(text ?? "");
  const found = PATTERNS.filter((p) => p.re.test(s)).map((p) => p.name);
  if (knownKeys.some((k) => typeof k === "string" && k.trim().length >= 8 && s.includes(k.trim()))) found.push("one of your saved API keys");
  return [...new Set(found)];
}

/**
 * Targeted key/token scanner for Project files (skips generic "password =" demo strings so normal
 * tutorial code isn't false-flagged, while still catching every real API key, private key, and saved key).
 */
export function findKeySecrets(text, knownKeys = []) {
  const s = String(text ?? "");
  const found = PATTERNS.filter((p) => p.name !== "a password" && p.re.test(s)).map((p) => p.name);
  if (knownKeys.some((k) => typeof k === "string" && k.trim().length >= 8 && s.includes(k.trim()))) found.push("one of your saved API keys");
  return [...new Set(found)];
}

/** Replace any of the person's saved API keys in `text` before sending project files to a cloud AI. */
export function redactKnownKeys(text, knownKeys = []) {
  let out = String(text ?? "");
  let redacted = false;
  for (const raw of knownKeys) {
    const k = typeof raw === "string" ? raw.trim() : "";
    if (k.length >= 8 && out.includes(k)) {
      out = out.split(k).join("[REDACTED API KEY]");
      redacted = true;
    }
  }
  return { text: out, redacted };
}

/** The plain message shown when a save or proposal is blocked. */
export function secretMessage(names) {
  return `Not saved: this looks like it contains ${names.join(" and ")}. Keys and passwords never go in the Brain, because its notes are sent to AIs. Remove it and try again.`;
}
