// state.js – the app's shared memory, plus a simple "something changed" signal.
//
// NEW CONCEPT – publish/subscribe ("pub/sub"): parts of the UI say
//   on("chats", renderSidebar)
// and whoever changes the chats calls
//   emit("chats")
// so every interested part redraws itself. Nobody needs to know who's listening.
//
// Events used: "settings", "chats", "activeChat", "mode", "models",
// "costs", "insights", "personas", "streaming", "settingsSection".

import { get, set, remove } from "./lib/storage.js";
import { DEFAULT_PERSONAS, upgradeTeamDefaults, ensureManager, addPresetsOnce, PRESETS_0995, addRoles } from "./lib/personas.js";
import { isTauri } from "./lib/http.js";
import { TEAM_ID } from "./lib/orchestrator.js";
import { getAvailableModels } from "./lib/providers/index.js";
import { searchableText } from "./lib/chats.js";
import { deletePicturesIn, picturesStillUsed } from "./lib/pictureStore.js";
import { expiredTrashIds } from "./lib/items.js";
import { loadApiKeys, saveApiKeysLocked } from "./lib/secrets.js";

export const DEFAULT_SETTINGS = {
  privateMode: false,
  captureFolders: { sources: true, assets: true, learnings: true }, // Train: which kinds of finds seats may record at all
  growthMode: "manual", // what seats learn for later projects: "manual" (all wait for your OK), "guided", "auto"
  calmOffice: false, // Settings > Appearance: fewer office frames, no surprise visits (slower PCs)
  weatherPlace: null, // Settings > Appearance: { name, lat, lon } for the break room's weather talk (weather.js); null = off
  defaultModelId: null,
  hiddenModels: [], // ids hidden from the picker (Settings > Models)
  thinkModels: {}, // { "ollama:qwen3:8b": true } = let it think first
  priceOverrides: {}, // { "deepseek-chat": { input: 0.3, output: 1.2 } }
  pricesUpdated: null, // date the user last edited prices
  experiments: { cache: false, symbols: false, tokenMeter: false, insights: false },
  keepAlive: "1m", // how long Ollama keeps a model in memory after answering: 0, "1m" or "5m"
  wizardDone: false,
  lastSeenVersion: null, // for "What's new" after an update
  teamRunLimit: 1, // dollars per Team run before it pauses (0 = no limit)
  failureCoach: true, // "Explain this failure" button on stuck or errored project tasks (Settings)
  mcpServers: [], // tool servers (Settings > Tools): { id, name, kind, url|command, on, projects } (tokens live with the API keys)
  brainGroomLocal: false, // opt-in: a local model suggests Brain clean-ups when idle
  brainGroomDay: null, // the last day the idle clean-up ran (local date)
  cloudOnly: false, // chose "Skip, use cloud only" in the wizard
  sidebarCollapsed: false,
  compareModelIds: [],
  blindModelIds: [],
  judgeModelId: null,
  theme: "system", // "system" | "dark" | "light"
  textSize: "normal", // see TEXT_SIZES in lib/theme.js
  subscriptions: {}, // { "claude-code": true } = use that subscription app (Settings > Subscriptions)
  addedModels: [], // models picked in "Add an AI": [{ provider: "groq", model: "llama-3.1-8b-instant" }]
  showImages: true, // show pictures from links in chats (Settings > Privacy)
  agentsAdded: false, // the newer agent templates were added once
  teamAdded: false, // the v0.99 Agent desk presets (Manager, Reviewer Agent, Career Coach) were added once
  showTeamPlan: true, // Team mode: show the Manager's plan and wait for "Run plan" (Settings > Agents)
  presets0995Added: false, // the v0.99.5 preset (Code & GIS Architect) was added once
  teamReviewCheck: false, // Team: the Reviewer checks the Manager's plan before it runs (one extra call)
  teamReviewerId: "reviewer", // which agent does that check (the Reviewer Agent preset)
  teamPicker: "manager", // Team: who picks the agents and models, "manager" (simple) or "me" (the Models & agents panel)
  teamDockOpen: true, // Team board: the "Models & agents" column is open (wide windows)
  teamDockTab: "models", // Team board: the dock's last tab, "models" or "agents"
  teamLayout: "board", // Team board: "board" (cards and arrows) or "list" (lanes)
  rolesAdded: false, // rework: starter agents got their role (lead/reviewer/researcher) and the Builder was added, once
  brainDir: null, // rework: full path of the table's notes folder (Documents\Round Table Brain), set at startup
  brainInPrompts: true, // Brain page: send the picked notes with each question
  brainMigrated: false, // the old Notes, pinned insights and saved prompts were copied into the Brain, once
  brainMigrateTries: 0, // how many starts tried that copy (it stops after two)
  schedules: [], // Home > Schedules: reminders and AI tasks with their last 20 runs (lib/schedules.js)
  scheduleCapUsd: 2, // monthly spending limit for scheduled AI tasks, in dollars (0 = free AIs only)
  scheduleSpend: null, // { month: "2026-12", usd } what scheduled AI tasks spent this month
};

export const state = {
  // saved data
  settings: structuredClone(DEFAULT_SETTINGS),
  apiKeys: {}, // { claude: "...", deepseek: "..." }
  chats: [], // chat index entries; a chat in the Trash has `trashedAt`
  compares: [], // saved comparisons' index entries (data under "compare:<id>"); same Trash rule
  personas: [],
  insights: [],
  // what's on screen
  mode: "chat", // "chat" | "compare" (second opinions) | "history" | "brain" | "train" | "usage" | "settings"
  settingsSection: "models",
  activeChatId: null,
  activeCompareId: null, // the saved comparison on the Compare screen, if any
  draftModelId: null, // model for the next new chat
  draftPersonaId: null,
  sidebarOverlayOpen: false, // narrow windows only
  // models
  models: [], // what the picker shows
  allModels: [], // including hidden ones
  ollamaRunning: false,
  ollamaError: null,
  cliFound: [], // subscription apps installed on this PC, e.g. ["claude-code"]
  // streaming
  streaming: false,
  stopAll: null, // function that stops whatever is streaming
  lastRetry: null, // function the banner's "Try again" runs
  notice: null, // a short message for the banner (emitted as "notice")
};

const listeners = new Map(); // event name -> Set of functions

/** Run `fn` every time `event` is emitted. */
export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
  return () => listeners.get(event)?.delete(fn); // call to stop listening
}

/** Tell every listener of `event` that something changed (`detail`, optional, is passed on). */
export function emit(event, detail) {
  for (const fn of listeners.get(event) ?? []) fn(detail);
}

/** Load everything saved on this computer. Call once at startup. */
export async function loadState() {
  const saved = await get("settings", {});
  // Merge so new settings added in later versions get their defaults.
  state.settings = {
    ...structuredClone(DEFAULT_SETTINGS),
    ...saved,
    experiments: { ...DEFAULT_SETTINGS.experiments, ...saved.experiments },
  };
  // Keys are saved locked (DPAPI on Windows); old plain keys are moved over once.
  const keys = await loadApiKeys();
  state.apiKeys = keys.keys;
  if (keys.notice) {
    state.notice = keys.notice;
    setTimeout(() => emit("notice"), 0); // after the banner is ready
  }
  state.chats = await loadChatIndex();
  // v0.99.5: chats that used "Team (Manager plans it)" in v0.99 open as boards in Chat.
  for (const c of state.chats) if (c.personaId === TEAM_ID) c.team = true;
  state.compares = await get("compares", []);
  await purgeOldTrash(); // items in the Trash for over 30 days are deleted for good
  state.personas = await get("personas", null);
  if (!state.personas) {
    state.personas = structuredClone(DEFAULT_PERSONAS);
    await set("personas", state.personas);
  }
  // Add the agent templates from AI Hub v0.2 once, for people who already had personas.
  if (!state.settings.agentsAdded) {
    const have = new Set(state.personas.map((p) => p.id));
    state.personas.push(...structuredClone(DEFAULT_PERSONAS.filter((p) => !have.has(p.id))));
    await set("personas", state.personas);
    await saveSettings({ agentsAdded: true });
  }
  // v0.99: add the Agent desk presets once, by id (an agent you deleted isn't brought back later).
  if (!state.settings.teamAdded) {
    state.personas = upgradeTeamDefaults(state.personas);
    await set("personas", state.personas);
    await saveSettings({ teamAdded: true });
  }
  // v0.99.5: add the new preset once, by id.
  if (!state.settings.presets0995Added) {
    state.personas = addPresetsOnce(state.personas, PRESETS_0995);
    await set("personas", state.personas);
    await saveSettings({ presets0995Added: true });
  }
  // Rework: give the starter agents their role and add the Builder, once by id.
  if (!state.settings.rolesAdded) {
    state.personas = addRoles(state.personas);
    await set("personas", state.personas);
    await saveSettings({ rolesAdded: true });
  }
  // Rework: make the table's notes folder (starter files are never overwritten).
  if (isTauri()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const dir = await invoke("brain_init");
      if (dir !== state.settings.brainDir) await saveSettings({ brainDir: dir });
    } catch (err) {
      console.warn("Roundtable: couldn't make the notes folder.", err); // the app works without it for now
    }
  }
  // There must always be exactly one Manager (it can be edited, not deleted).
  const checked = ensureManager(state.personas);
  if (checked !== state.personas) {
    state.personas = checked;
    await set("personas", state.personas);
  }
  state.insights = await get("insights", []);
}

let settingsQueue = Promise.resolve();

/** Change some settings, save them, and tell the UI (serialized so concurrent saves never drop each other). */
export function saveSettings(patch) {
  const job = settingsQueue.then(async () => {
    const delta = typeof patch === "function" ? patch(state.settings) : patch;
    const next = { ...state.settings, ...delta };
    await set("settings", next);
    state.settings = next;
    emit("settings");
  });
  settingsQueue = job.catch(() => {});
  return job;
}

/** Turn one experiment on or off. */
export async function setExperiment(name, on) {
  await saveSettings({ experiments: { ...state.settings.experiments, [name]: on } });
}

// ---------- Chats ----------
// To keep memory low, only chat titles (the "index") stay in memory. A chat's
// messages are loaded when it's opened and dropped when another chat opens.
// Saved as: "chats" = index entries, "chat:<id>" = that chat's messages.

/** Short text used by sidebar search instead of keeping every message in memory. */
function snippetOf(messages) {
  return messages
    .filter((m) => m.role === "user")
    .map(searchableText) // the question plus attached file and picture names
    .join(" ")
    .slice(0, 1000);
}

/** Load the chat index, moving old all-in-one chats to per-chat keys once. */
async function loadChatIndex() {
  const chats = await get("chats", []);
  let migrated = false;
  for (const chat of chats) {
    if (Array.isArray(chat.messages)) {
      await set(`chat:${chat.id}`, chat.messages);
      chat.snippet = snippetOf(chat.messages);
      delete chat.messages;
      migrated = true;
    }
  }
  if (migrated) await set("chats", chats);
  return chats;
}

/** Make sure a chat's messages are in memory (loads them if needed). */
export async function loadChatMessages(chat) {
  if (!chat.messages) chat.messages = await get(`chat:${chat.id}`, []);
  return chat;
}

/** Open a chat: load its messages and drop every other chat's messages from memory. */
export async function openChatById(id) {
  for (const c of state.chats) if (c.id !== id) delete c.messages;
  const chat = state.chats.find((c) => c.id === id);
  if (chat) await loadChatMessages(chat);
  state.activeChatId = chat ? id : null;
}

/** Save the index, plus the messages of any chat that has them loaded. */
export async function saveChats() {
  for (const chat of state.chats) {
    if (chat.messages) {
      chat.snippet = snippetOf(chat.messages);
      await set(`chat:${chat.id}`, chat.messages);
    }
  }
  // Save the index without the messages. `({ messages, ...rest })` copies every field except messages.
  await set("chats", state.chats.map(({ messages, ...rest }) => rest));
  emit("chats");
}

/** Delete chats (index entries, their messages, and their picture files). */
export async function deleteChats(ids) {
  let failed = 0; // picture files that couldn't be deleted
  // Picture files the chats and comparisons that stay still show are kept (a file can be shared).
  const keep = await picturesStillUsed(state.chats.filter((c) => !ids.includes(c.id)), state.compares.filter((c) => !ids.includes(c.id)));
  for (const id of ids) {
    if (state.compares.some((c) => c.id === id)) {
      // A saved comparison: its pictures are in its data.
      const data = await get(`compare:${id}`, null);
      failed += await deletePicturesIn([{ images: data?.images ?? [] }], { keep });
      await remove(`compare:${id}`);
      continue;
    }
    const open = state.chats.find((c) => c.id === id)?.messages;
    failed += await deletePicturesIn(open ?? (await get(`chat:${id}`, [])), { keep });
    await remove(`chat:${id}`);
  }
  if (failed) {
    console.warn(`Roundtable: ${failed} picture file(s) couldn't be deleted.`);
    // The item is gone either way; tell the person quietly (main.js shows it in the banner).
    state.notice = `Deleted, but ${failed === 1 ? "1 picture file" : `${failed} picture files`} couldn't be removed. You can delete them from %APPDATA%\\com.brucietheg.roundtable\\pictures.`;
    emit("notice");
  }
  state.chats = state.chats.filter((c) => !ids.includes(c.id));
  state.compares = state.compares.filter((c) => !ids.includes(c.id));
  if (ids.includes(state.activeChatId)) state.activeChatId = null;
  if (ids.includes(state.activeCompareId)) state.activeCompareId = null;
  await set("compares", state.compares);
  await saveChats();
}

// ---------- Saved comparisons and the Trash ----------

/** Save a comparison: its index entry (sidebar) and its data (question, answers). */
export async function saveCompare(entry, data) {
  await set(`compare:${entry.id}`, data);
  if (!state.compares.some((c) => c.id === entry.id)) state.compares.push(entry);
  await set("compares", state.compares);
  emit("chats"); // the sidebar lists comparisons too
}

/** A saved comparison's data, or null if it's gone. */
export async function loadCompareData(id) {
  return get(`compare:${id}`, null);
}

/** Any sidebar item (chat or comparison) by id. */
export function findItem(id) {
  return state.chats.find((c) => c.id === id) ?? state.compares.find((c) => c.id === id) ?? null;
}

/** Move chats or comparisons to the Trash (nothing is deleted yet). */
export async function trashItems(ids) {
  const at = new Date().toISOString();
  for (const id of ids) {
    const item = findItem(id);
    if (item) item.trashedAt = at;
  }
  if (ids.includes(state.activeChatId)) state.activeChatId = null;
  if (ids.includes(state.activeCompareId)) state.activeCompareId = null;
  await set("compares", state.compares);
  await saveChats();
}

/** Take items back out of the Trash. */
export async function restoreItems(ids) {
  for (const id of ids) delete findItem(id)?.trashedAt;
  await set("compares", state.compares);
  await saveChats();
}

/** Delete for good whatever has been in the Trash for more than 30 days (runs at startup). */
async function purgeOldTrash() {
  const ids = expiredTrashIds([...state.chats, ...state.compares]);
  if (ids.length) await deleteChats(ids);
}

export async function saveApiKeys() {
  try {
    await saveApiKeysLocked(state.apiKeys);
  } catch (err) {
    console.error(err);
    state.notice = "Roundtable couldn't save your keys, so this change may be lost when the app closes. Try again, or restart Roundtable.";
    emit("notice");
  }
  await refreshModels();
}

export async function savePersonas() {
  await set("personas", state.personas);
  emit("personas");
}

export async function saveInsights() {
  await set("insights", state.insights);
  emit("insights");
}

/** Ask Ollama (and check keys) for the current model list. */
export async function refreshModels() {
  const result = await getAvailableModels(state.settings, state.apiKeys);
  state.models = result.models;
  state.allModels = result.allModels;
  state.ollamaRunning = result.ollamaRunning;
  state.ollamaError = result.ollamaError;
  state.cliFound = result.cliFound ?? [];
  emit("models");
}

/** Models that can answer right now (not disabled by private mode). */
export function usableModels() {
  return state.models.filter((m) => !m.disabled);
}

export function activeChat() {
  return state.chats.find((c) => c.id === state.activeChatId) ?? null;
}

/** Switch the main area: "chat", "compare", "history", "brain", "usage" or "settings". */
export function setMode(mode, { settingsSection } = {}) {
  state.mode = mode === "notes" ? "brain" : mode; // the old Notes page is now the Brain
  if (settingsSection) state.settingsSection = settingsSection;
  // "Settings" (rail, Ctrl+,, Go to) never lands on the Agents page: Agents has its own rail button.
  else if (mode === "settings" && state.settingsSection === "personas") state.settingsSection = "models";
  state.sidebarOverlayOpen = false;
  emit("mode");
}

/**
 * The model the next chat message goes to: the chat's own model, else the
 * one picked for a new chat, else the default, else the first usable one.
 */
export function currentChatModelId() {
  const chat = activeChat();
  const usable = usableModels();
  const candidates = [chat?.modelId, state.draftModelId, state.settings.defaultModelId];
  for (const id of candidates) {
    if (id && usable.some((m) => m.id === id)) return id;
  }
  // Keep a chat's model even if it's offline right now; sending shows a clear error.
  return chat?.modelId ?? usable[0]?.id ?? null;
}

/** The persona's instructions for the system prompt, or undefined. */
export function personaInstructions(personaId) {
  return state.personas.find((p) => p.id === personaId)?.instructions || undefined;
}

/** Mark that an answer started/stopped streaming. `stop` is how to cancel it. */
export function setStreaming(streaming, stop = null) {
  state.streaming = streaming;
  state.stopAll = streaming ? stop : null;
  emit("streaming");
}
