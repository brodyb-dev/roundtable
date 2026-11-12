// errors.js – turn technical failures into plain-English messages.
//
// Providers throw an `AppError` with a short `code` (like "OLLAMA_NOT_RUNNING").
// The UI calls `friendlyError(err)` to get something it can show:
//   { title, message, actionLabel, action }
// `action` is a short id string (e.g. "startOllama"); the UI decides what
// that button does. Keeping it a string makes this file easy to test.
//
// NEW CONCEPT – `class AppError extends Error`: we make our own error type
// that is still a normal Error (has a message and stack) but also carries a
// `code`. `err instanceof AppError` then tells us it's one of ours.

export class AppError extends Error {
  constructor(code, message, { cause, provider, model } = {}) {
    super(message, { cause });
    this.name = "AppError";
    this.code = code;
    this.provider = provider; // "ollama" | "claude" | "deepseek" | undefined
    this.model = model; // e.g. the Ollama model that isn't downloaded
  }
}

const PROVIDER_NAMES = { ollama: "Ollama", claude: "Claude", deepseek: "DeepSeek", cli: "Your subscription app" };

/** What to show for each error code. `{name}` is replaced with the provider name. */
const MESSAGES = {
  CLI_LOGIN: {
    title: "Not signed in",
    message: "The subscription app isn't signed in. Open Settings > Subscriptions and click Sign in.",
    actionLabel: "Open Subscriptions",
    action: "openSubscriptions",
  },
  CLI_FAILED: {
    title: "The subscription app didn't answer",
    message: "The subscription app stopped without answering. Try again, or check it in Settings > Subscriptions.",
    actionLabel: "Open Subscriptions",
    action: "openSubscriptions",
  },
  OLLAMA_NOT_RUNNING: {
    title: "Ollama isn't running",
    message: "Ollama isn't running, so local models can't answer.",
    actionLabel: "Start Ollama",
    action: "startOllama",
  },
  OLLAMA_FORBIDDEN: {
    title: "Ollama blocked Roundtable",
    message:
      "Ollama refused the connection. In Windows, add an environment variable OLLAMA_ORIGINS with the value * (or http://tauri.localhost), then restart Ollama.",
    actionLabel: "Check again",
    action: "retry",
  },
  OLLAMA_MODEL_MISSING: {
    title: "That model isn't downloaded",
    message: "That model isn't on this PC yet.",
    actionLabel: "Download it",
    action: "downloadModel",
  },
  NO_KEY: {
    title: "No API key yet",
    message: "{name} needs an API key before it can answer.",
    actionLabel: "Add a key",
    action: "openApiKeys",
  },
  BAD_KEY: {
    title: "API key didn't work",
    message: "That {name} API key didn't work. Check it in Settings > API keys.",
    actionLabel: "Check key",
    action: "openApiKeys",
  },
  OUT_OF_CREDIT: {
    title: "Out of credit",
    message: "Your {name} account is out of credit. Add credit on their website, or pick a free local model.",
    actionLabel: null,
    action: null,
  },
  RATE_LIMIT: {
    title: "Too many requests",
    message: "{name} is asking us to slow down. Wait a minute, then try again.",
    actionLabel: "Try again",
    action: "retry",
  },
  OFFLINE: {
    title: "Can't reach the internet",
    message: "No internet connection. Local models still work.",
    actionLabel: "Switch to a local model",
    action: "pickLocalModel",
  },
  SERVICE_DOWN: {
    title: "Service is having trouble",
    message: "{name} is busy or having problems right now. Try again in a few minutes, or pick another model.",
    actionLabel: "Try again",
    action: "retry",
  },
  TOO_LARGE: {
    title: "Too much to send",
    message: "This chat has too much in it for {name}. Start a new chat, or ask without the picture or file.",
    actionLabel: "Start a new chat",
    action: "newChat",
  },
  PRIVATE_MODE: {
    title: "Private mode is on",
    message: "Private mode only uses models on your computer. Turn it off to use cloud models.",
    actionLabel: "Turn off private mode",
    action: "turnOffPrivateMode",
  },
  ABORTED: {
    title: "Stopped",
    message: "You stopped this answer.",
    actionLabel: null,
    action: null,
  },
  UNKNOWN: {
    title: "Something went wrong",
    message: "An unexpected error happened. Try again; if it keeps happening, restart Roundtable.",
    actionLabel: "Try again",
    action: "retry",
  },
};

// ---------- "Too much to send" ----------
// Services say this in their own words, so we look for typical phrases.
// These are only checked against real services in tests with fake answers;
// the wording may differ (see docs/TESTING-CHECKLIST.md).

/** True if a service's error text says the chat is longer than the model can read. */
export function isContextTooLong(text) {
  return /prompt is too long|maximum context length|context[_ ]length[_ ]exceeded|context window|too many tokens|input is too long|too long/i.test(text ?? "");
}

/** True if a service's error text is about a picture being too large (not the chat as a whole). */
export function isImageTooLarge(text) {
  const t = text ?? "";
  return /(image|picture)[^.\n]{0,80}(too large|too big|exceed|size|maximum)/i.test(t) || /(too large|too big|exceed|maximum)[^.\n]{0,80}(image|picture)/i.test(t);
}

/** The "chat is too long" error, naming the AI. */
export function contextTooLongError(name, provider) {
  return new AppError("TOO_LARGE", `This chat is too long for ${name}. Start a new chat, or attach less.`, { provider });
}

/** The "pictures too large" error, naming the AI. */
export function picturesTooLargeError(name, provider) {
  return new AppError("TOO_LARGE", `This chat has too many or too large pictures for ${name}. Start a new chat, or ask without the picture.`, { provider });
}

/** Guess a code for errors that didn't come from our own code. */
function guessCode(err) {
  if (err?.name === "AbortError") return "ABORTED";
  if (err?.status === 401) return "BAD_KEY";
  if (err?.status === 402) return "OUT_OF_CREDIT";
  if (err?.status === 413) return "TOO_LARGE";
  if (err?.status === 429) return "RATE_LIMIT";
  if (err?.status >= 500) return "SERVICE_DOWN";
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (offline) return "OFFLINE";
  // Browsers say "Failed to fetch", Node says "fetch failed".
  if (/failed to fetch|fetch failed|network/i.test(String(err?.message ?? err))) return "OFFLINE";
  return "UNKNOWN";
}

/**
 * @param {unknown} err  anything that was thrown
 * @returns {{code: string, title: string, message: string, actionLabel: string|null, action: string|null}}
 */
export function friendlyError(err) {
  const code = err instanceof AppError && MESSAGES[err.code] ? err.code : guessCode(err);
  const template = MESSAGES[code];
  const name = PROVIDER_NAMES[err?.provider] ?? "The AI service";
  // An AppError's own message is already friendly (written in the provider file), so prefer it.
  const message = err instanceof AppError && err.message ? err.message : template.message.replaceAll("{name}", name);
  // `model` lets the "Download it" button know what to download.
  return { code, ...template, message, model: err?.model };
}
