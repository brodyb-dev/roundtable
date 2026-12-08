// providers/index.js – one place that knows every model and how to call it.
//
// The rest of the app never imports ollama.js / claude.js / deepseek.js
// directly. It asks this file for the model list and calls `send()`, so
// adding a provider later only changes this file.
//
// Model ids: cloud models use the provider's own id ("claude-opus-5-5").
// Local models are "ollama:" + the Ollama name ("ollama:qwen3:8b").
// Subscription apps are "sub:" + the app ("sub:claude-code"). When the app
// reports which model answered, that is written "sub:claude-code@claude-opus-5-5".
//
// Names on screen: every screen gets a model's name from `findModel(id).label`
// or `modelLabel(id)` here, so a better label in this folder shows up everywhere.

import { logEvent } from "../applog.js";
import { IMAGE_MODELS } from "../images.js";
import * as ollama from "./ollama.js";
import * as claude from "./claude.js";
import * as deepseek from "./deepseek.js";
import * as cli from "./cli.js";
import * as openai from "./openai.js";
import { PROVIDERS, providerById, apiModelId, parseApiModelId, sizeClass } from "./catalog.js";
export { PROVIDERS, providerById, apiModelId, sizeClass, SIZE_LABELS } from "./catalog.js";
export { listModels as listServiceModels } from "./openai.js";
export { CLI_MODELS, OTHER_PLANS, detectApps, openSignIn, planUsage, loadPlanUsage } from "./cli.js";
import { costFor, priceFor, isLocalModel, estimateStoppedCost, promptCacheSaving } from "../pricing.js";
import { recordUsage } from "../costs.js";
import { get } from "../storage.js";
import { getApiKeys } from "../secrets.js";
import { AppError } from "../errors.js";
import { MODEL_CATALOG, describeLocalModel, getRamGb } from "../ram.js";
import { cacheKey, getCached, putCached } from "../cache.js";
import { hasImages, latestHasImages, imageSupport, stripImages, toOllamaMessages, ollamaCanSee } from "./vision.js";
import { expandFiles } from "../files.js";
import { withPictureData } from "../pictureStore.js";
import { measureContext, maskOldObservations } from "../contextBudget.js";
export { imageSupport } from "./vision.js";

// Which downloaded Ollama models can see pictures, as Ollama last told us
// (filled in by getAvailableModels). findModel() only gets a model's name, so it looks here.
const localVision = new Map();

// This PC's memory, asked once (it doesn't change while the app runs). Sizes Ollama's context window.
let ramOnce = null;
/** The context window for local models on this PC (see ollama.contextSizeFor). Never throws. */
export async function localContextSize() {
  ramOnce ??= getRamGb().catch(() => null);
  return ollama.contextSizeFor(await ramOnce);
}

/** Cloud models we know about. `provider` matches the key name in apiKeys. */
export const CLOUD_MODELS = [
  ...claude.CLAUDE_MODELS.map((m) => ({ ...m, provider: "claude", kind: "cloud" })),
  ...deepseek.DEEPSEEK_MODELS.map((m) => ({ ...m, provider: "deepseek", kind: "cloud" })),
];

/** Turn an Ollama model ({name, sizeGb, canThink}) into a registry entry. */
export function localEntry(m) {
  return {
    id: `ollama:${m.name}`,
    provider: "ollama",
    name: m.name,
    label: MODEL_CATALOG[m.name]?.label ?? m.name,
    description: m.sizeGb
      ? `${describeLocalModel(m.name)} Uses about ${memoryNeedGb(m.sizeGb)} GB of memory while answering.`
      : describeLocalModel(m.name),
    sizeGb: m.sizeGb,
    canThink: Boolean(m.canThink),
    canSee: m.canSee ?? localVision.get(m.name) ?? ollamaCanSee(m.name),
    kind: "local",
  };
}

/** A registry entry for a model added from the catalog ("api:groq/llama-3.1-8b-instant"). */
export function apiEntry(providerId, model) {
  const p = providerById(providerId);
  if (!p) return null;
  return {
    id: apiModelId(providerId, model),
    provider: "compat",
    service: p.id,
    serviceName: p.name,
    model,
    label: `${p.name} ${model}`,
    kind: p.local ? "local" : "cloud",
    size: sizeClass(model),
    description: p.about,
  };
}

/** Pure: models the user added in "Add an AI" whose service is connected (or needs no key). */
export function addedModels(settings = {}, apiKeys = {}) {
  return (settings.addedModels ?? [])
    .map((a) => apiEntry(a.provider, a.model))
    .filter((m) => m && (!providerById(m.service).needsKey || Boolean(apiKeys[m.service]?.trim())));
}

/**
 * Pure: subscription apps that are installed AND turned on in Settings > Subscriptions.
 * If an app has already reported which model answered (this session), its
 * description says so, because that's the only model name we can vouch for.
 * @param {Record<string, string>} [reported]  tool -> the model it last reported
 */
export function subscriptionModels(settings = {}, cliFound = [], reported = cli.lastReported) {
  const on = settings.subscriptions ?? {};
  return cli.CLI_MODELS.filter((m) => on[m.tool] && cliFound.includes(m.tool)).map((m) => {
    const last = cli.cleanReportedModel(reported[m.tool]);
    if (!last) return m;
    const name = cli.reportedName(last, CLOUD_MODELS);
    return { ...m, description: `${m.description} Its last answer came from ${name}.` };
  });
}

/**
 * Pure function: models for the model picker.
 * - Local models: always (if Ollama has any).
 * - Cloud models: only if that provider has an API key (a blank key doesn't count).
 * In private mode cloud models stay in the list, marked `disabled` with a reason,
 * so people can see why they're missing (usableModels() in state.js leaves those out).
 * Models hidden in Settings > Models are left out unless `includeHidden` is true.
 */
export function listPickerModels(ollamaModels, settings = {}, apiKeys = {}, { includeHidden = false, cliFound = [] } = {}) {
  const hidden = new Set(settings.hiddenModels ?? []);
  const added = addedModels(settings, apiKeys);
  const local = [...ollamaModels.map(localEntry), ...added.filter((m) => m.kind === "local")];
  const keyed = CLOUD_MODELS.filter((m) => Boolean(apiKeys[m.provider]?.trim()));
  const cloud = [...subscriptionModels(settings, cliFound), ...keyed, ...added.filter((m) => m.kind === "cloud")].map((m) =>
    settings.privateMode ? { ...m, disabled: true, disabledReason: "Turn off private mode to use" } : m,
  );
  return [...local, ...cloud].filter((m) => includeHidden || !hidden.has(m.id));
}

/**
 * Everything the UI needs to know about models, in one call.
 * @returns {Promise<{models: object[], allModels: object[], ollamaRunning: boolean, ollamaError: unknown}>}
 *   models: what the picker shows; allModels: also the hidden ones (for Settings).
 */
export async function getAvailableModels(settings, apiKeys) {
  settings ??= await get("settings", {}); // ??= means "only if it's null/undefined"
  apiKeys ??= await getApiKeys();
  let ollamaModels = [];
  let ollamaRunning = false;
  let ollamaError = null;
  if (!settings.cloudOnly || settings.privateMode) {
    try {
      ollamaModels = await ollama.listModels();
      ollamaRunning = true;
      for (const m of ollamaModels) localVision.set(m.name, Boolean(m.canSee));
    } catch (err) {
      ollamaRunning = false;
      ollamaError = err; // e.g. OLLAMA_NOT_RUNNING or OLLAMA_FORBIDDEN
    }
  }
  const cliFound = await cli.detectApps(); // which subscription apps are installed
  return {
    models: listPickerModels(ollamaModels, settings, apiKeys, { cliFound }),
    allModels: listPickerModels(ollamaModels, settings, apiKeys, { includeHidden: true, cliFound }),
    ollamaRunning,
    ollamaError,
    cliFound,
  };
}

/** Look up a model by id, including local ones that aren't in CLOUD_MODELS. */
export function findModel(modelId) {
  if (!modelId) return null;
  if (isLocalModel(modelId)) return localEntry({ name: modelId.slice("ollama:".length) });
  const api = parseApiModelId(modelId);
  if (api) return apiEntry(api.provider, api.model);
  // "sub:claude-code@claude-opus-5-5": a subscription app plus the model it reported.
  const sub = cli.parseSubscriptionModelId(modelId);
  if (sub) {
    const base = cli.CLI_MODELS.find((m) => m.id === sub.baseId);
    return base ? { ...base, id: modelId, label: cli.reportedLabel(base, sub.reported, CLOUD_MODELS), reportedModel: sub.reported } : null;
  }
  return CLOUD_MODELS.find((m) => m.id === modelId) ?? cli.CLI_MODELS.find((m) => m.id === modelId) ?? null;
}

/** Short display name for any model id (falls back to the id itself). */
export function modelLabel(modelId) {
  return findModel(modelId)?.label ?? IMAGE_MODELS.find((m) => m.id === modelId)?.label ?? modelId;
}

/**
 * The name to show above an answer: the model that really answered.
 * - A subscription app that reported its model: "Claude Opus 5.5 (your plan)".
 * - Otherwise the usual label of `servedBy` (or of `modelId` for older answers).
 * Pure function. Works for saved chat messages and for the result of send().
 * @param {{modelId?: string, servedBy?: string, reportedModel?: string}} answer
 */
export function answerLabel(answer) {
  const id = answer?.servedBy ?? answer?.modelId;
  return modelLabel(answer?.reportedModel ? cli.subscriptionModelId(id, answer.reportedModel) : id);
}

/** Check an API key for "claude" or "deepseek". Throws a friendly AppError if it doesn't work. */
export async function testKey(provider, apiKey) {
  if (provider === "claude") return claude.testKey(apiKey);
  if (provider === "deepseek") return deepseek.testKey(apiKey);
  throw new AppError("UNKNOWN", `Unknown provider "${provider}".`);
}

export { startOllama, isRunning, pullModel, loadedModels, unloadAll } from "./ollama.js";

/**
 * Rough memory a local model needs while answering: its file size plus
 * about 20% for working space. "Uses about 6.2 GB of memory while answering".
 */
export function memoryNeedGb(sizeGb) {
  return Math.round(sizeGb * 1.2 * 10) / 10;
}

/**
 * Which model really answered. Claude may hand a declined request to a
 * backup model ("server-side fallback") and reports that model's name.
 * Pure function, exported for tests.
 * @param {string} requestedId  what we asked for, e.g. "claude-opus-5-5"
 * @param {string} [reported]   what the API says answered (may carry a date suffix)
 */
export function resolveServedBy(requestedId, reported) {
  if (!reported || reported === requestedId) return requestedId;
  const known = CLOUD_MODELS.find((m) => m.id === reported || reported.startsWith(`${m.id}-`));
  if (known) return known.id;
  return reported;
}

/**
 * Send a chat to any model.
 * @param {object} p
 * @param {string} p.modelId
 * @param {{role: "user"|"assistant", content: string, images?: object[], files?: object[]}[]} p.messages
 *        `images`: pictures the person attached ({name, mediaType, data} or {name, mediaType, file}), see vision.js
 *        `files`: text files the person attached ({name, text}); their text is added for every AI
 * @param {string} [p.system]   persona / instructions
 * @param {(token: string) => void} [p.onToken]
 * @param {AbortSignal} [p.signal]
 * @param {"off"|"on"|"refresh"} [p.cacheMode="off"]  answer-cache experiment:
 *        "on" = reuse a saved answer if there is one; "refresh" = always ask again (Re-ask), then save.
 * @param {"chat"|"compare"|"blind"|"judge"|"manager"|"reviewer"|"agent"|"schedule"} [p.kind="chat"]  for the Usage page
 *        ("manager" = the Agent desk's Manager planning or combining; "reviewer" = the plan check;
 *        "agent" = one agent's step; "schedule" = an AI task from Home > Schedules)
 * @param {string} [p.qid]  question id: answers to the same question share it
 * @param {string} [p.agentFolder]  Workspace project folder: a subscription app runs there in agent mode (edits files only)
 * @returns {Promise<{text, inputTokens, outputTokens, ms, costUsd, cached, refused, servedBy, reportedModel, estimated, imagesDropped}>}
 *          costUsd is null when the price is unknown. servedBy is the model that really answered.
 *          reportedModel is the model name a subscription app said it used (undefined if it didn't say).
 *          imagesDropped is set when the newest question had pictures the model didn't get:
 *          true = it can't see pictures; "too-large" = they were too big for the service.
 * On Stop, throws AppError ABORTED with `estimatedCostUsd` set (paid models only).
 */
export async function send({ modelId, messages, system, systemBlocks = null, onToken, onThinking, signal, cacheMode = "off", kind = "chat", qid, category, agentFolder = null, projectId, seat, round }) {
  const model = findModel(modelId);
  if (!model) throw new AppError("UNKNOWN", `Roundtable doesn't know the model "${modelId}".`);
  const runMeta = {
    ...(projectId ? { projectId } : {}),
    ...(seat ? { seat } : {}),
    ...(Number.isFinite(round) && round > 0 ? { round } : {}),
  };

  const settings = await get("settings", {});
  const overrides = settings.priceOverrides ?? {};
  if (settings.privateMode && model.kind === "cloud") {
    throw new AppError("PRIVATE_MODE", "", { provider: model.provider });
  }
  // Thinking is off unless the user turned it on for this model in Settings > Models.
  const think = model.provider === "ollama" && Boolean(settings.thinkModels?.[modelId]);

  // Attached text files become part of the message text (every AI can read
  // text, including the subscription apps), and pictures saved as files are
  // read back in. Done first, so the cache key and cost estimates include them.
  // A model that can't see pictures gets them stripped below anyway, so their files aren't read.
  messages = expandFiles(messages);
  if (imageSupport(model) !== "no") messages = await withPictureData(messages);

  // Answer cache experiment: same model + persona + messages + think setting = same key.
  const key = cacheMode === "off" ? null : await cacheKey(modelId, system, messages, { think });
  if (cacheMode === "on") {
    const saved = await getCached(key);
    if (saved) {
      onToken?.(saved.text);
      const imagesDropped = Boolean(saved.imagesDropped);
      const servedBy = saved.servedBy ?? modelId;
      const savedUsd = costFor(servedBy, saved.inputTokens, saved.outputTokens, overrides) ?? 0;
      await recordUsage({ modelId, servedBy, inTok: 0, outTok: 0, costUsd: 0, cached: true, savedUsd, kind, qid, category, ...runMeta });
      return { ...saved, servedBy, ms: 0, costUsd: 0, cached: true, refused: false, estimated: false, imagesDropped };
    }
  }

  // Pictures: models that can't see them get the text only (plus a short note).
  // "try" models (Add an AI services) get pictures; openai.js falls back if refused.
  // We only tell the person when the NEWEST question had pictures.
  let imagesDropped = false;
  let toSend = messages;
  if (hasImages(messages) && imageSupport(model) === "no") {
    toSend = stripImages(messages);
    imagesDropped = latestHasImages(messages);
  }
  // F2: deterministic $0 observation masking when a multi-turn conversation reaches >= 55% of the model's context window.
  if (toSend.length > 4) {
    const localCtx = model.provider === "ollama" ? await localContextSize() : 16384;
    if (measureContext({ system, messages: toSend, modelId, localCtx }).shouldMask) {
      toSend = maskOldObservations(toSend, { keepRecent: 4 });
    }
  }

  // Keep the text written so far, so Stop can estimate what it cost.
  let partial = "";
  const collect = (token) => {
    partial += token;
    onToken?.(token);
  };
  // Thinking is paid output too, so Stop counts it as well.
  let partialThinking = "";
  const collectThinking = (t) => {
    partialThinking += t;
    onThinking?.(t);
  };

  let result;
  try {
    if (model.provider === "ollama") {
      const all = toOllamaMessages(system ? [{ role: "system", content: system }, ...toSend] : toSend);
      // keepAlive: Settings > Models > "Free the model's memory" (0, "1m" or "5m").
      const keepAlive = settings.keepAlive ?? ollama.DEFAULT_KEEP_ALIVE;
      // numCtx: without it Ollama reads only about 2,000 tokens and cuts off the start of long prompts.
      const numCtx = await localContextSize();
      result = await ollama.chatStream(model.name, all, collect, signal, { think, keepAlive, onThinking: collectThinking, numCtx });
    } else if (model.provider === "compat") {
      const apiKeys = await getApiKeys();
      const p = providerById(model.service);
      result = await openai.chatStream({ p, apiKey: apiKeys[p.id]?.trim(), model: model.model, messages: toSend, system, onToken: collect, onThinking: collectThinking, signal });
    } else if (model.provider === "cli") {
      // agentFolder: a Workspace Builder seat; the app edits that project's files (files only).
      result = await cli.chatStream({ model, messages: toSend, system, onToken: collect, onThinking: collectThinking, signal, folder: agentFolder });
    } else {
      const apiKeys = await getApiKeys();
      const apiKey = apiKeys[model.provider]?.trim();
      const provider = model.provider === "claude" ? claude : deepseek;
      result = await provider.chatStream({ apiKey, model: modelId, messages: toSend, system, ...(model.provider === "claude" && systemBlocks ? { systemBlocks } : {}), onToken: collect, onThinking: collectThinking, signal });
    }
  } catch (err) {
    if (err?.code !== "ABORTED") logEvent("error", `ai:${modelId}`, `${err?.code ?? ""} ${err?.message ?? err}${err?.cause?.message ? ` (cause: ${err.cause.message})` : ""}`);
    // Something was written (text or thinking), or the person pressed Stop: the service has read the question by then.
    const wasBilled = Boolean(partial || partialThinking) || err?.code === "ABORTED";
    if (model.kind === "cloud" && !model.subscription && wasBilled) {
      // Paid APIs charge for the question they read and the words written before Stop, a dropped
      // connection or a server error part-way through. Record an estimate so Usage stays honest.
      const est = estimateStoppedCost(modelId, messages, system, partial + partialThinking, overrides);
      await recordUsage({ modelId, servedBy: modelId, inTok: est.inTok, outTok: est.outTok, costUsd: est.costUsd, estimated: true, kind, qid, category, ...runMeta });
      if (err && typeof err === "object" && Object.isExtensible(err)) err.estimatedCostUsd = est.costUsd;
    } else if (err && typeof err === "object" && Object.isExtensible(err) && err.estimatedCostUsd === undefined) {
      // Failed before streaming anything (e.g. offline, bad key, rate limit): nothing was billed.
      err.estimatedCostUsd = 0;
    }
    throw err;
  }

  if (result.imagesDropped) imagesDropped = result.imagesDropped; // an "Add an AI" service refused the pictures
  const servedBy = resolveServedBy(modelId, result.servedBy);
  // A subscription app may say which model it used. The Usage page then lists
  // that model by name ("Claude Opus 5.5 (your plan)") instead of just the app.
  const reportedModel = model.subscription ? (cli.cleanReportedModel(result.reportedModel) ?? undefined) : undefined;
  const usageId = reportedModel ? cli.subscriptionModelId(servedBy, reportedModel) : servedBy;
  // Price by the model that really answered (if we know its price).
  const priceId = priceFor(servedBy, overrides) ? servedBy : modelId;
  // Prompt cache: tokens the service already had cached cost less (pricing.js cacheRates).
  const cache = { cacheReadTokens: result.cacheReadTokens ?? 0, cacheWriteTokens: result.cacheWriteTokens ?? 0 };
  const costUsd = costFor(priceId, result.inputTokens, result.outputTokens, overrides, cache);
  const promptCacheSavedUsd = cache.cacheReadTokens ? promptCacheSaving(priceId, result.inputTokens, overrides, cache) : 0;
  // "estimated" when the price is an estimate, the service didn't report its tokens, or the price is unknown.
  const priceUnknown = costUsd == null && model.kind !== "local" && !model.subscription;
  const estimated = Boolean(priceFor(priceId, overrides)?.estimate || result.tokensEstimated || priceUnknown);
  // ms: how long the answer took (v1.0.3, for "Answers by AI" on the Usage page).
  await recordUsage({ modelId, servedBy: usageId, inTok: result.inputTokens, outTok: result.outputTokens, costUsd: costUsd ?? 0, estimated, priceUnknown: priceUnknown || undefined, kind, qid, category, ...runMeta, ms: Number.isFinite(result.ms) ? Math.round(result.ms) : undefined, ...(cache.cacheReadTokens ? { cacheReadTok: cache.cacheReadTokens, promptCacheSavedUsd } : {}) });

  const answer = {
    text: result.text,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    ms: result.ms,
    costUsd,
    cached: false,
    refused: Boolean(result.refused),
    servedBy,
    reportedModel, // set only when a subscription app reported the model it used
    estimated,
    subscription: Boolean(model.subscription), // shown as "Your plan" instead of a price
    thinking: result.thinking || "", // the AI's reasoning, when it shares it ("Show thinking")
    imagesDropped,
    cacheReadTokens: cache.cacheReadTokens,
    cacheWriteTokens: cache.cacheWriteTokens,
    promptCacheSavedUsd,
  };
  if (key && !answer.refused) {
    await putCached(key, { text: answer.text, thinking: answer.thinking || undefined, inputTokens: answer.inputTokens, outputTokens: answer.outputTokens, servedBy, reportedModel, imagesDropped: imagesDropped || undefined });
  }
  return answer;
}
