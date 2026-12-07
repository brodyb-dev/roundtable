// actions.js – things several parts of the UI can trigger: the error
// banner's buttons, opening web links, starting Ollama, downloading a
// model, saving an export.

import { state, saveSettings, refreshModels, setMode } from "./state.js";
import { startOllama, isRunning, pullModel } from "./lib/providers/index.js";
import { isTauri } from "./lib/http.js";
import { isSafeExternalUrl } from "./lib/urls.js";
import { friendlyError } from "./lib/errors.js";
import { showBanner, showMessage, hideBanner } from "./ui/banner.js";
import { downloadText, announce } from "./ui/dom.js";

/** Open a web link in the user's browser (desktop app) or a new tab (browser). */
export async function openExternal(url) {
  if (!isSafeExternalUrl(url)) {
    showMessage("This link can't be opened from Roundtable. Copy it into your browser instead.");
    return;
  }
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    try {
      await invoke("open_external", { url });
    } catch (message) {
      showMessage(String(message));
    }
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

/**
 * Save a text file (Markdown exports). In the desktop app, Rust writes it to
 * the Downloads folder; in a browser, the normal download is used.
 */
export async function saveTextFile(fileName, text) {
  if (!isTauri()) {
    downloadText(fileName, text);
    announce("Download started");
    return;
  }
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    const savedAs = await invoke("save_to_downloads", { fileName, contents: text });
    showBanner({ message: `Saved to Downloads\\${savedAs}`, actionLabel: null, action: null });
    announce(`Saved to Downloads, ${savedAs}`);
  } catch (message) {
    showMessage(String(message));
  }
}

/** The start that's under way, so a second click waits for it instead of starting another copy. */
let starting = null;

/** Start Ollama, then wait (up to 20 s) until it answers. Returns true if it's running. */
export function startOllamaAndWait() {
  starting ??= startAndWait().finally(() => (starting = null));
  return starting;
}

async function startAndWait() {
  // Already running? Don't start another copy.
  if (await isRunning()) {
    await refreshModels();
    hideBanner();
    return true;
  }
  try {
    await startOllama();
  } catch (err) {
    showMessage(err.message);
    return false;
  }
  for (let i = 0; i < 20; i++) {
    if (await isRunning()) {
      await refreshModels();
      hideBanner();
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000)); // wait 1 second
  }
  showMessage("Ollama didn't start. Try opening the Ollama app from your Start menu.");
  return false;
}

/** Download a local model, showing progress in the banner. */
export async function downloadModel(name) {
  if (!name) return;
  showMessage(`Downloading ${name}...`);
  try {
    await pullModel(name, (p) => showMessage(`Downloading ${name}: ${p.text}`));
    await refreshModels();
    showMessage(`${name} is ready. Try your question again.`);
  } catch (err) {
    showBanner(friendlyError(err));
  }
}

// Filled in by main.js, so this file doesn't need to import every view.
export const hooks = {
  openWizard: (_step) => {},
  openModelPicker: () => {},
};

/**
 * Run the action id from an error (see lib/errors.js).
 * @param {string} action
 * @param {object} [info]  the friendlyError object (e.g. which model to download)
 */
export async function runAction(action, info = {}) {
  switch (action) {
    case "startOllama":
      await startOllamaAndWait();
      break;
    case "openDiscussions":
      await hooks.openDiscussionsFolder?.();
      break;
    case "openSubscriptions":
      setMode("settings", { settingsSection: "subscriptions" });
      break;
    case "openApiKeys":
    case "openKeys": // the same: both names are used by banners
      setMode("settings", { settingsSection: "keys" });
      break;
    case "turnOffPrivateMode":
      await saveSettings({ privateMode: false });
      await refreshModels();
      break;
    case "pickLocalModel":
      hooks.openModelPicker();
      break;
    case "downloadModel":
      await downloadModel(info.model);
      break;
    case "openSetup":
      hooks.openWizard("model");
      break;
    case "newChat":
      hooks.newChat?.();
      break;
    case "undoTrash":
      await hooks.undoTrash?.();
      break;
    case "saveRule":
      await hooks.saveRule?.();
      break;
    case "openBrain":
      setMode("brain");
      break;
    case "openNote": // a schedule's saved answer (Home > Schedules)
      if (info.path) await hooks.openNote?.(info.path);
      else setMode("brain");
      break;
    case "openSchedules": // the Schedules card lives on Home
      setMode("today");
      break;
    case "retry":
      if (state.lastRetry) state.lastRetry();
      else await refreshModels();
      break;
    default:
      break;
  }
}

/** Startup check: tell the user if local models can't be reached. */
export function checkOllamaAtStartup() {
  if (state.ollamaRunning || state.settings.cloudOnly || !state.settings.wizardDone) return;
  showBanner(state.ollamaError);
}
