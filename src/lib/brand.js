// brand.js – each AI's own well-known color, used for a small dot next to its
// name and for the plan ring in the top right. The name is always shown too,
// so color is never the only way to tell AIs apart.

const BRAND = {
  claude: "#d97757", // Claude's orange
  openai: "#10a37f", // ChatGPT green
  gemini: "#4285f4", // Google blue
  grok: "#8b8b8b", // xAI is black/white; a neutral gray shows in both themes
  perplexity: "#20808d", // Perplexity teal
  deepseek: "#4d6bfe", // DeepSeek blue
  mistral: "#fa520f", // Mistral orange
  groq: "#f55036", // Groq orange-red
  openrouter: "#6467f2",
  meta: "#0866ff",
  qwen: "#615ced",
  ollama: "#9aa0aa", // Ollama is black/white
};

/**
 * Pure: the brand key for a model id ("sub:claude-code" -> "claude"), or null.
 * `startsWith` (not ===) so ids with the reported model added, like
 * "sub:gemini@gemini-3-pro", still get their brand dot.
 */
export function brandKey(modelId) {
  const id = (modelId ?? "").toLowerCase();
  if (id.startsWith("sub:claude") || id.startsWith("claude")) return "claude";
  if (id.startsWith("sub:codex") || id.startsWith("api:openai/")) return "openai";
  if (id.startsWith("sub:gemini") || id.startsWith("api:gemini/")) return "gemini";
  const api = id.match(/^api:([a-z0-9]+)\//);
  if (api && BRAND[api[1]]) return api[1];
  if (id.startsWith("deepseek")) return "deepseek";
  if (id.startsWith("ollama:")) return "ollama";
  return null;
}

/** The brand color for a model id, or null if we don't know one. */
export function brandColor(modelId) {
  const key = brandKey(modelId);
  return key ? BRAND[key] : null;
}

/** Brand color by service name used in tool ids ("claude-code" -> Claude orange). */
export function brandColorForTool(tool) {
  return brandColor(`sub:${tool}`);
}
