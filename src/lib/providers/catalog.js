// catalog.js – the long list of AI services Roundtable can add (from AI Hub v0.2).
// All of these speak the same "OpenAI-compatible" format, so one file
// (openai.js) talks to every one of them. Model lists are fetched live from
// each service, so we never hard-code model names that might be out of date.
//
// A model added from here has the id "api:<service>/<model>",
// e.g. "api:groq/llama-3.1-8b-instant".

export const PROVIDERS = [
  // Free or free tier
  {
    id: "gemini",
    name: "Gemini",
    company: "Google",
    group: "free",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    keyUrl: "https://aistudio.google.com/apikey",
    about: "Made by Google. Has a free tier (rate-limited). Get a key from Google AI Studio.",
  },
  {
    id: "groq",
    name: "Groq",
    company: "Groq",
    group: "free",
    baseUrl: "https://api.groq.com/openai/v1",
    keyUrl: "https://console.groq.com/keys",
    about: "Runs open models like Llama, Qwen and Gemma very fast. Free tier. Great for fair matches with your local models.",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    company: "OpenRouter",
    group: "free",
    baseUrl: "https://openrouter.ai/api/v1",
    keyUrl: "https://openrouter.ai/keys",
    about: "One key for hundreds of AIs from many companies. Some models are free (they end in ':free').",
  },
  {
    id: "mistral",
    name: "Mistral",
    company: "Mistral AI",
    group: "free",
    baseUrl: "https://api.mistral.ai/v1",
    keyUrl: "https://console.mistral.ai/api-keys",
    about: "Made by Mistral AI (France). Free plan for trying, with small and large models.",
  },
  // Pay per question
  {
    id: "openai",
    name: "ChatGPT",
    company: "OpenAI",
    group: "paid",
    baseUrl: "https://api.openai.com/v1",
    keyUrl: "https://platform.openai.com/api-keys",
    about: "Made by OpenAI. Pay per question with an API key (separate from a ChatGPT Plus plan).",
  },
  {
    id: "grok",
    name: "Grok",
    company: "xAI",
    group: "paid",
    baseUrl: "https://api.x.ai/v1",
    keyUrl: "https://console.x.ai",
    about: "Made by xAI. Pay per question with an API key.",
  },
  {
    id: "perplexity",
    name: "Perplexity",
    company: "Perplexity",
    group: "paid",
    baseUrl: "https://api.perplexity.ai",
    keyUrl: "https://www.perplexity.ai/settings/api",
    about: "Searches the web and answers with sources. Good for research. Pay per question with an API key.",
    // Perplexity doesn't list its models, so these are offered. Check their docs for new names.
    models: ["sonar", "sonar-pro"],
  },
  // More services (all OpenAI-compatible; shown under "More services")
  {
    id: "together",
    name: "Together AI",
    company: "Together AI",
    group: "more",
    baseUrl: "https://api.together.xyz/v1",
    keyUrl: "https://api.together.ai/settings/api-keys",
    about: "Hundreds of open models (Llama, Qwen, DeepSeek, Mistral) at low prices.",
  },
  {
    id: "fireworks",
    name: "Fireworks AI",
    company: "Fireworks AI",
    group: "more",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    keyUrl: "https://fireworks.ai/account/api-keys",
    about: "Fast open models, pay per question.",
  },
  {
    id: "deepinfra",
    name: "DeepInfra",
    company: "DeepInfra",
    group: "more",
    baseUrl: "https://api.deepinfra.com/v1/openai",
    keyUrl: "https://deepinfra.com/dash/api_keys",
    about: "Many open models at low prices, pay per question.",
  },
  {
    id: "cerebras",
    name: "Cerebras",
    company: "Cerebras",
    group: "more",
    baseUrl: "https://api.cerebras.ai/v1",
    keyUrl: "https://cloud.cerebras.ai",
    about: "Very fast open models. Has a free tier.",
  },
  {
    id: "huggingface",
    name: "Hugging Face",
    company: "Hugging Face",
    group: "more",
    baseUrl: "https://router.huggingface.co/v1",
    keyUrl: "https://huggingface.co/settings/tokens",
    about: "Open models from the Hugging Face hub. Free monthly credit; use an access token as the key.",
  },
  {
    id: "nvidia",
    name: "NVIDIA",
    company: "NVIDIA",
    group: "more",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    keyUrl: "https://build.nvidia.com",
    about: "Open models hosted by NVIDIA. Free credits for trying.",
  },
  {
    id: "cohere",
    name: "Cohere",
    company: "Cohere",
    group: "more",
    baseUrl: "https://api.cohere.ai/compatibility/v1",
    keyUrl: "https://dashboard.cohere.com/api-keys",
    about: "Command models, good at writing and search. Free trial key.",
  },
  {
    id: "moonshot",
    name: "Kimi",
    company: "Moonshot AI",
    group: "more",
    baseUrl: "https://api.moonshot.ai/v1",
    keyUrl: "https://platform.moonshot.ai/console/api-keys",
    about: "Kimi models from Moonshot AI. Pay per question.",
  },
  {
    id: "qwen",
    name: "Qwen",
    company: "Alibaba Cloud",
    group: "more",
    baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    keyUrl: "https://modelstudio.console.alibabacloud.com",
    about: "Qwen models from Alibaba Cloud (international). Free quota for new accounts.",
  },
  // On this PC
  {
    id: "jan",
    name: "Jan",
    company: "Jan",
    group: "local",
    local: true,
    needsKey: false,
    baseUrl: "http://localhost:1337/v1",
    keyUrl: "https://jan.ai",
    about: "A free app that runs models privately on this PC. Turn on its Local API Server, then add models.",
  },
  {
    id: "lmstudio",
    name: "LM Studio",
    company: "LM Studio",
    group: "local",
    local: true,
    needsKey: false,
    baseUrl: "http://localhost:1234/v1",
    keyUrl: "https://lmstudio.ai",
    about: "Another free app that runs models privately on this PC. Start its local server (Developer tab), then add models.",
  },
].map((p) => ({ needsKey: true, local: false, ...p }));

export function providerById(id) {
  return PROVIDERS.find((p) => p.id === id) ?? null;
}

/** "api:groq/llama-3.1-8b-instant" */
export function apiModelId(providerId, model) {
  return `api:${providerId}/${model}`;
}

/** The reverse: { provider: "groq", model: "llama-3.1-8b-instant" }, or null. */
export function parseApiModelId(id) {
  const m = /^api:([a-z0-9]+)\/(.+)$/.exec(id ?? "");
  return m ? { provider: m[1], model: m[2] } : null;
}

// Model lists include things that can't chat (image, voice, embedding models).
const NOT_CHAT = /embed|tts|whisper|dall-e|image|moderation|audio|transcribe|realtime|speech|rerank|guard|imagen|veo|aqa|computer-use|robotics|lyria|live|ocr/i;

/** Pure: keep chat models only, drop Google's "models/" prefix, sort. */
export function chatModelsOnly(ids) {
  return [...new Set(ids.map((id) => String(id).replace(/^models\//, "")).filter((id) => id && !NOT_CHAT.test(id)))].sort();
}

/**
 * Pure: a rough "weight class" from the model's name, so small cloud models
 * can be matched against local ones fairly. Returns "small", "medium", "large" or null (unknown).
 *   "llama-3.1-8b-instant" -> small, "qwen3-32b" -> medium, "llama-3.3-70b" -> large,
 *   "gpt-5-mini", "gemini-2.5-flash-lite", "claude-haiku" -> small
 */
export function sizeClass(model) {
  const name = (model ?? "").toLowerCase();
  // Billions of parameters, e.g. "8b", "3.8b", "e4b". Mixture models like "8x7b" count as large.
  if (/\d+x\d+(\.\d+)?b/.test(name)) return "large";
  const b = name.match(/(?:^|[^a-z0-9.])e?(\d+(?:\.\d+)?)b(?![a-z])/);
  if (b) {
    const n = Number(b[1]);
    return n <= 14 ? "small" : n <= 40 ? "medium" : "large";
  }
  if (/mini|nano|lite|small|tiny|instant|haiku|ministral/.test(name)) return "small";
  return null;
}

/** Plain-words label for the size chip. */
export const SIZE_LABELS = {
  small: "Small · fair match for local AIs",
  medium: "Medium",
  large: "Large",
};
