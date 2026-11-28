// providers/cli.js – "Use my subscription app" (ported from AI Hub v0.2).
//
// Runs the official command-line app the user installed and signed in to
// themselves (Claude Code, Codex, Gemini CLI). Roundtable never handles the
// login: the Rust side (src-tauri/src/cli.rs) starts the app, types the
// question in, and streams its output lines back here.
//
// Cost: $0 per question. It counts toward the user's plan limits instead.
//
// Which model answers: the app decides, not Roundtable. So the picker says
// only "Claude (your plan)", and the real model name is shown once the app
// REPORTS it in its output (see `model` in parseCliLine). Roundtable never
// guesses a model name it can't verify.

import { AppError } from "../errors.js";
import { isTauri } from "../http.js";
import { newId } from "../chats.js";
import { get, set } from "../storage.js";

/** The subscription apps. `id` is the model id the rest of the app uses. */
export const CLI_MODELS = [
  {
    id: "sub:claude-code",
    tool: "claude-code",
    handle: "claude",
    label: "Claude (your plan)",
    planNote: "your plan", // goes in brackets after the real model name, once the app reports it
    service: "Claude",
    plan: "Pro/Max via Claude Code",
    app: "Claude Code",
    getUrl: "https://github.com/anthropics/claude-code",
    signIn: "Sign in with your Claude account (Pro or Max) in the window that opens, then come back.",
  },
  {
    id: "sub:codex",
    tool: "codex",
    handle: "chatgpt",
    label: "ChatGPT (your plan)",
    planNote: "your plan",
    service: "ChatGPT",
    plan: "Plus/Pro via Codex",
    app: "Codex CLI",
    getUrl: "https://github.com/openai/codex",
    signIn: "Choose 'Sign in with ChatGPT' in the window that opens, then come back.",
  },
  {
    id: "sub:gemini",
    tool: "gemini",
    handle: "gemini",
    label: "Gemini (your Google account)",
    planNote: "your Google account",
    service: "Gemini",
    plan: "Google account via Gemini CLI",
    app: "Gemini CLI",
    getUrl: "https://github.com/google-gemini/gemini-cli",
    signIn: "Choose 'Login with Google' in the window that opens, then come back.",
    // Google ended Google-account sign-in for Gemini CLI on 2026-06-18. Kept so existing
    // setups (Gemini CLI with its own key) keep working, but no longer offered in "Add an AI".
    offered: false,
  },
].map((m) => ({
  ...m,
  provider: "cli",
  kind: "cloud", // it still goes over the internet, so private mode turns it off
  subscription: true,
  description: `Uses your ${m.plan.split(" via ")[0]} plan through ${m.app}. No per-question cost; it counts toward your plan's limits. ${m.app} chooses the model itself; when it says which one answered, Roundtable shows it.`,
}));

// ----- The model the app says it used -----

/** Latest model each app reported in this session, e.g. { "claude-code": "claude-opus-5-5" }. Forgotten when Roundtable closes. */
export const lastReported = {};

// What a reported model name may look like: starts with a letter or digit, then
// up to 79 more letters, digits or . _ : / - [ ]   e.g. "claude-opus-5-5[1m]".
const REPORTED_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/\-[\]]{0,79}$/;

/**
 * Pure: tidy a model name an app reported, or null if it isn't usable.
 * Only plain model-name characters are allowed, because the name becomes part
 * of an id and is shown on screen. "auto" and "default" say nothing, so they're dropped.
 */
export function cleanReportedModel(value) {
  if (typeof value !== "string") return null;
  const name = value.trim();
  if (!REPORTED_NAME.test(name)) return null;
  if (["auto", "default"].includes(name.toLowerCase())) return null;
  return name;
}

/**
 * Pure: the id used for "this subscription app, answering with this model":
 * "sub:claude-code" + "claude-opus-5-5" -> "sub:claude-code@claude-opus-5-5".
 * It still starts with "sub:", so it still counts as "your plan, $0".
 */
export function subscriptionModelId(baseId, reported) {
  const name = cleanReportedModel(reported);
  return name ? `${baseId}@${name}` : baseId;
}

/** Pure: the reverse of subscriptionModelId. Null for ids that aren't in that form. */
export function parseSubscriptionModelId(id) {
  const at = (id ?? "").indexOf("@");
  if (!id?.startsWith("sub:") || at < 0) return null;
  const reported = cleanReportedModel(id.slice(at + 1));
  return reported ? { baseId: id.slice(0, at), reported } : null;
}

/**
 * Pure: the name to show for a reported model. A model Roundtable knows gets
 * its friendly name ("Claude Opus 5.5"); any other is shown exactly as reported.
 * @param {string} name  a cleaned reported name
 * @param {{id: string, label: string}[]} [knownModels]  models with friendly names (the cloud list)
 */
export function reportedName(name, knownModels = []) {
  // Apps may add a date or a setting to the name: "claude-opus-5-5-20260101", "claude-opus-5-5[1m]".
  const known = knownModels.find((m) => name === m.id || name.startsWith(`${m.id}-`) || name.startsWith(`${m.id}[`));
  return known ? known.label : name;
}

/**
 * Pure: a model's label once the app has reported what answered.
 * A model Roundtable knows gets its friendly name: "Claude Opus 5.5 (your plan)".
 * Any other name is shown exactly as the app reported it: "gemini-2.5-pro (your Google account)".
 * @param {{label: string, planNote: string}} cliModel  an entry of CLI_MODELS
 * @param {string} [reported]   the model name the app reported
 * @param {{id: string, label: string}[]} [knownModels]  as for reportedName
 */
export function reportedLabel(cliModel, reported, knownModels = []) {
  const name = cleanReportedModel(reported);
  if (!name) return cliModel.label; // nothing reported: keep "Claude (your plan)"
  return `${reportedName(name, knownModels)} (${cliModel.planNote})`;
}

/**
 * Other accounts and subscriptions, shown in Settings > Subscriptions.
 * - "signin": the official app has a sign-in window; models then appear in Roundtable.
 * - "key": the plan includes API access, so it connects with a key (Add an AI).
 * - "none": the company doesn't let other apps use the plan (said plainly).
 */
export const OTHER_PLANS = [
  {
    kind: "signin",
    tool: "ollama",
    service: "Ollama Cloud",
    plan: "Ollama account (free or paid)",
    about: "Sign in to your ollama.com account to unlock Ollama's cloud models (their names end in -cloud). They then show up with your local models.",
    getUrl: "https://ollama.com/download",
  },
  { kind: "key", provider: "perplexity", service: "Perplexity", plan: "Perplexity Pro", about: "Pro plans have included monthly API credit. Create a key on Perplexity's API page, then connect Perplexity here." },
  { kind: "key", provider: "grok", service: "Grok", plan: "xAI / X Premium", about: "Grok in other apps uses an xAI API key. Create one at console.x.ai, then connect Grok here." },
  { kind: "key", provider: "gemini", service: "Gemini", plan: "Google AI Pro", about: "Google AI plans can't be used by other apps. Make a free AI Studio key and connect Gemini here." },
  { kind: "key", provider: "openrouter", service: "OpenRouter", plan: "OpenRouter credits", about: "Buy credits once and use hundreds of models with one key, or use the free ones." },
  { kind: "key", provider: "huggingface", service: "Hugging Face", plan: "Hugging Face PRO", about: "PRO accounts get more monthly credit. Use an access token as the key." },
  { kind: "none", service: "ChatGPT, Claude.ai, Le Chat, Copilot, Meta AI, Character.AI", about: "Their website and phone-app logins can't be used by other apps. Use the official apps above, or an API key instead." },
];

/** Pure: which subscription apps are installed (Tauri app only). */
export async function detectApps() {
  if (!isTauri()) return [];
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    return await invoke("cli_detect");
  } catch {
    return [];
  }
}

/** Open the app in its own window so the user can sign in there. */
export async function openSignIn(tool) {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("cli_open_login", { toolId: tool });
}

/**
 * Pure: the conversation as one block of text (these apps take one message).
 * Agent instructions go first, like the old AI Hub did.
 */
export function flatten(messages, system) {
  let text;
  if (messages.length === 1) text = messages[0].content;
  else {
    const parts = ["Here is our conversation so far. Reply to the last message.", ""];
    for (const m of messages) parts.push(`${m.role === "user" ? "Me" : "You"}: ${m.content}`, "");
    text = parts.join("\n").trim();
  }
  return system ? `Standing instructions for you:\n${system}\n\n---\n\n${text}` : text;
}

/**
 * Pure: read one output line from any of the three apps.
 * `model` is the model name the app reports it is using (not every app says).
 * @returns {{text?: string, resultText?: string, error?: string, usage?: {in?: number, out?: number}, plan?: {pct: number, resetsAt: number, window: string}, model?: string}}
 */
export function parseCliLine(line) {
  let ev;
  try {
    ev = JSON.parse(line);
  } catch {
    return { text: `${line}\n` }; // plain text output: show it as-is
  }
  if (!ev || typeof ev !== "object") return {};
  const type = ev.type ?? "";

  // --- Claude Code (stream-json) ---
  if (type === "stream_event") {
    const d = ev.event?.delta;
    if (d?.type === "text_delta") return { text: d.text ?? "" };
    if (d?.type === "thinking_delta") return { thinking: d.thinking ?? "" };
    return {};
  }
  if (type === "system" && ev.subtype === "init") return { model: ev.model };
  // Each finished Claude message names the model that wrote it (more exact than the start-up line).
  // Its text was already streamed above, so only the model name is used.
  if (type === "assistant") return typeof ev.message?.model === "string" ? { model: ev.message.model } : {};
  if (type === "rate_limit_event") {
    const info = ev.rate_limit_info ?? {};
    const win = info.unifiedWindows?.[info.rateLimitType];
    if (win && typeof win.utilization === "number") {
      return { plan: { pct: Math.round(win.utilization * 100), resetsAt: win.resetsAt, window: info.rateLimitType } };
    }
    return {};
  }
  if (type === "result") {
    if (ev.is_error) return { error: String(ev.result ?? ev.error ?? "The app reported an error.") };
    const u = ev.usage ?? ev.stats ?? {};
    return {
      resultText: typeof ev.result === "string" ? ev.result : undefined,
      usage: { out: u.output_tokens ?? u.candidates_tokens },
    };
  }
  // --- Gemini CLI (stream-json) ---
  if (type === "init") return typeof ev.model === "string" ? { model: ev.model } : {}; // its first line may name the model
  if (type === "message" && ev.role === "assistant" && ev.content) return { text: String(ev.content) };
  // --- Codex (exec --json) ---
  if (type === "item.completed" && ["agent_message", "assistant_message"].includes(ev.item?.type)) return { text: ev.item.text ?? "" };
  if (type === "item.completed" && ev.item?.type === "reasoning") return { thinking: `${ev.item.text ?? ""}\n` };
  if (type === "turn.completed") return { usage: { out: ev.usage?.output_tokens } };
  if (type === "error" || type === "turn.failed") return { error: String(ev.message ?? ev.error?.message ?? ev.error ?? "The app reported an error.") };
  return {};
}

/** Pure: does this error text mean "not signed in"? */
export function looksLikeLogin(text) {
  return /log ?in|sign ?in|auth|credential|401|not logged/i.test(text ?? "");
}

const estimate = (text) => Math.max(1, Math.round((text ?? "").length / 4));

/** Latest plan usage each app reported, e.g. { "claude-code": { pct: 13, resetsAt, window } }. */
export const planUsage = {};

/** Load the saved plan usage at startup, leaving out any whose limit window has reset. */
export async function loadPlanUsage(now = Date.now()) {
  const saved = await get("planUsage", {});
  for (const [tool, u] of Object.entries(saved)) {
    if (u?.resetsAt && u.resetsAt * 1000 > now) planUsage[tool] = u;
  }
}

/**
 * Ask the app. Same result shape as the other providers.
 * Token counts are estimates (about 4 characters per token) because the apps
 * add their own large built-in instructions, which the plan covers.
 */
/**
 * `folder` (a Workspace project folder): run the app in AGENT MODE in that folder,
 * where it may read and edit the project's files only (cli_run_agent in cli.rs).
 */
export async function chatStream({ model, messages, system, onToken, onThinking, signal, folder = null }) {
  if (!isTauri()) throw new AppError("CLI_FAILED", "Subscription apps only work in the Roundtable desktop app, not the browser preview.");
  const { invoke, Channel } = await import("@tauri-apps/api/core");
  const prompt = flatten(messages, system);
  const runId = newId();
  const started = performance.now();
  let text = "";
  let thinking = "";
  let resultText;
  let error;
  let outTok;
  let reported = null; // the model the app says it used, if it says

  const channel = new Channel();
  channel.onmessage = (line) => {
    const ev = parseCliLine(line);
    if (ev.text) {
      text += ev.text;
      onToken?.(ev.text);
    }
    if (ev.thinking) {
      thinking += ev.thinking;
      onThinking?.(ev.thinking);
    }
    if (ev.resultText) resultText = ev.resultText;
    if (ev.error) error = ev.error;
    if (ev.usage?.out) outTok = ev.usage.out;
    if (ev.model) reported = cleanReportedModel(ev.model) ?? reported; // keep the last usable name
    if (ev.plan) {
      planUsage[model.tool] = { ...ev.plan, at: Date.now() };
      set("planUsage", planUsage);
    }
  };
  const stop = () => invoke("cli_stop", { runId });
  signal?.addEventListener("abort", stop);

  let code, stderr;
  try {
    [code, stderr] = folder
      ? await invoke("cli_run_agent", { toolId: model.tool, prompt, runId, folder, onLine: channel })
      : await invoke("cli_run", { toolId: model.tool, prompt, runId, onLine: channel });
  } catch (err) {
    throw new AppError("CLI_FAILED", String(err), { provider: "cli" });
  } finally {
    signal?.removeEventListener("abort", stop);
  }
  await new Promise((r) => setTimeout(r, 30)); // let the last output lines arrive

  if (signal?.aborted) throw new AppError("ABORTED", "", { provider: "cli" });
  if (!text && resultText) {
    text = resultText;
    onToken?.(resultText);
  }
  if (!text) {
    const said = [error, stderr].filter(Boolean).join("\n").trim();
    if (looksLikeLogin(said)) {
      throw new AppError("CLI_LOGIN", `${model.app} isn't signed in. Go to Settings > Subscriptions and click Sign in.`, { provider: "cli" });
    }
    const detail = said ? ` What it said: ${said.slice(0, 300)}` : "";
    throw new AppError("CLI_FAILED", `${model.app} stopped without answering (code ${code}).${detail}`, { provider: "cli" });
  }
  if (reported) lastReported[model.tool] = reported; // for the "Last answer came from…" note in the picker
  return {
    text,
    thinking,
    inputTokens: estimate(prompt),
    outputTokens: outTok ?? estimate(text),
    ms: Math.round(performance.now() - started),
    refused: false,
    servedBy: model.id,
    reportedModel: reported ?? undefined, // only what the app itself reported; never a guess
  };
}
