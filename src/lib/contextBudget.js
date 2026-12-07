// contextBudget.js – context window estimation, $0 observation masking, and rolling compaction (F2 & U1).
// Pure functions only (no DOM, no network), tested in tests/.
//
// Combines two evidence-backed patterns (docs/research/ai-agent-ecosystem-and-loops.md):
//   1. Deterministic observation masking ($0): replaces bulky outputs in older turns with 1-line stubs
//      while keeping recent turns, user questions, decisions, and file paths verbatim.
//   2. Rolling State Card compaction: condenses older turns into a structured summary block
//      (Topics, Decisions, Files, Open items) while keeping the newest turns intact.

import { estimateTokens } from "./pricing.js";

/** Default context windows (tokens) by model family when the provider doesn't declare one. */
export function contextWindowFor(modelId, { localCtx = 16384 } = {}) {
  const id = String(modelId ?? "").toLowerCase();
  if (!id) return 128000;
  if (id.startsWith("ollama:") || id.includes("lmstudio") || id.includes("jan")) return Math.max(4096, Number(localCtx) || 16384);
  if (id.includes("gemini")) return 1_000_000;
  if (id.includes("claude")) return 200_000;
  if (id.includes("gpt-6") || id.includes("gpt-5") || id.includes("gpt-4o") || id.includes("o3") || id.includes("o4")) return 200_000;
  if (id.includes("grok")) return 131_072;
  if (id.includes("deepseek")) return 128_000;
  return 128_000;
}

/** Extract rough character count of a message (including attached files). */
function messageChars(m) {
  if (!m) return 0;
  const text = typeof m.content === "string" ? m.content : typeof m.text === "string" ? m.text : "";
  const files = (m.files ?? []).reduce((n, f) => n + String(f?.text ?? "").length, 0);
  return text.length + files;
}

/**
 * Pure: measure live context fill for a chat or project prompt.
 * Levels: green (<55%), amber (55-74%), red (>=75%).
 * @returns {{ tokens: number, window: number, pct: number, level: "green"|"amber"|"red", shouldMask: boolean, shouldCompact: boolean, label: string }}
 */
export function measureContext({ system = "", messages = [], draft = "", files = [], modelId = null, localCtx = 16384, extraTokens = 0 } = {}) {
  const win = contextWindowFor(modelId, { localCtx });
  let chars = String(system ?? "").length + String(draft ?? "").length;
  for (const m of messages ?? []) chars += messageChars(m);
  for (const f of files ?? []) chars += String(f?.text ?? "").length;
  const tokens = estimateTokens("x".repeat(chars)) + Math.max(0, Number(extraTokens) || 0);
  const rawPct = win > 0 ? (tokens / win) * 100 : 0;
  const pct = Math.min(100, Math.max(0, Math.round(rawPct)));
  const level = pct >= 75 ? "red" : pct >= 55 ? "amber" : "green";
  const label = pct < 1 && tokens > 0 ? "<1%" : `${pct}%`;
  return {
    tokens,
    window: win,
    pct,
    level,
    shouldMask: pct >= 55,
    shouldCompact: pct >= 70,
    label,
  };
}

const TOOL_BLOCK_RE = /(^> Used tool \*\*[^*\n]+\*\*(?:\r?\n>.*)*)/gm;
const LONG_CODE_RE = /```([a-zA-Z0-9_-]*)\n([\s\S]{450,}?)```/g;

/**
 * Pure ($0): deterministic observation masking for older turns.
 * Keeps the last `keepRecent` messages untouched; masks bulky tool outputs and long code blocks
 * in earlier messages into 1-line stubs so facts and user questions stay verbatim at zero cost.
 */
export function maskOldObservations(messages = [], { keepRecent = 4, maxObsChars = 400 } = {}) {
  if (!Array.isArray(messages) || messages.length <= keepRecent) return [...(messages ?? [])];
  const cutoff = messages.length - keepRecent;
  return messages.map((m, idx) => {
    if (idx >= cutoff || !m || typeof m.content !== "string") return m;
    if (m.role === "user" && m.content.length <= maxObsChars * 2) return m;
    let content = m.content;
    content = content.replace(TOOL_BLOCK_RE, (block) => {
      if (block.length <= maxObsChars) return block;
      const firstLine = block.split(/\r?\n/)[0] ?? "> Used tool";
      return `${firstLine}\n> [Masked earlier tool output (${block.length} chars) - re-run if needed]`;
    });
    if (m.role === "assistant") {
      content = content.replace(LONG_CODE_RE, (block, lang, body) => {
        if (body.length <= maxObsChars) return block;
        const firstLine = body.split(/\r?\n/).find((l) => l.trim())?.trim().slice(0, 80) ?? "";
        return `\`\`\`${lang}\n// [Masked earlier ${lang || "code"} block (${body.length} chars): ${firstLine}]\n\`\`\``;
      });
    }
    return content === m.content ? m : { ...m, content };
  });
}

const FILE_PATH_RE = /\b[\w.-]+(?:\/[\w.-]+)+\.(?:js|mjs|ts|py|rs|html|css|json|md|scad|stl|gcode|csv|txt|sql|yaml|yml)\b/gi;

/**
 * Pure ($0): build a structured Pinned State Card from older turns, keeping active file paths,
 * user requests, key decisions, and open questions intact without spending AI tokens.
 */
export function buildCompactSummary(messages = [], { keepRecent = 4, maxBullets = 8 } = {}) {
  const list = Array.isArray(messages) ? messages : [];
  if (list.length <= keepRecent) return null;
  const older = list.slice(0, list.length - keepRecent);
  const files = new Set();
  const asked = [];
  const decisions = [];

  for (const m of older) {
    const raw = String(m?.content ?? m?.text ?? "").trim();
    if (!raw) continue;
    for (const f of raw.matchAll(FILE_PATH_RE)) files.add(f[0]);
    for (const f of m?.files ?? []) if (f?.name) files.add(f.name);
    const first = raw.split(/\r?\n/).find((l) => l.trim() && !l.startsWith("```"))?.trim() ?? "";
    const clipped = first.length > 140 ? `${first.slice(0, 137)}...` : first;
    if (m.role === "user" || m.from === "you") {
      if (clipped && asked.length < maxBullets) asked.push(clipped);
    } else if (/decid|agreed|pass|rule|must|fixed|saved|created|use\s+/i.test(raw)) {
      if (clipped && decisions.length < maxBullets) decisions.push(clipped);
    }
  }

  const beforeChars = older.reduce((n, m) => n + messageChars(m), 0);
  const parts = [`### Compacted context (${older.length} earlier ${older.length === 1 ? "message" : "messages"})`];
  if (asked.length) parts.push(`**Topics & requests:**\n${asked.map((x) => `- ${x}`).join("\n")}`);
  if (decisions.length) parts.push(`**Key results & decisions:**\n${decisions.map((x) => `- ${x}`).join("\n")}`);
  if (files.size) parts.push(`**Active files mentioned:** ${[...files].slice(0, 12).join(", ")}`);
  const summary = parts.join("\n\n");
  const savedTokens = Math.max(0, estimateTokens("x".repeat(beforeChars)) - estimateTokens(summary));
  return { summary, olderCount: older.length, keptCount: keepRecent, savedTokens };
}

/**
 * Pure: apply a compacted summary to a chat's messages, preserving the newest `keepRecent` messages verbatim.
 * Returns `{ messages, savedTokens, olderCount }` or null when there aren't enough messages to compact.
 */
export function compactChatMessages(messages = [], { keepRecent = 4, customSummary = null, id = null } = {}) {
  const built = buildCompactSummary(messages, { keepRecent });
  if (!built) return null;
  const text = String(customSummary ?? built.summary).trim();
  const kept = messages.slice(messages.length - keepRecent);
  const summaryMsg = {
    id: id ?? `cmp-${Date.now().toString(36)}`,
    role: "assistant",
    kind: "compacted",
    content: text,
    compactedCount: built.olderCount,
    at: new Date().toISOString(),
  };
  return {
    messages: [summaryMsg, ...kept],
    savedTokens: built.savedTokens,
    olderCount: built.olderCount,
    summary: text,
  };
}
