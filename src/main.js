// main.js – starts Roundtable: loads saved data, builds each part of the screen,
// and connects them. Each part lives in its own file in src/ui/.

import { state, on, emit, loadState, refreshModels, setMode, saveSettings } from "./state.js";
import { hooks, runAction, openExternal, checkOllamaAtStartup } from "./actions.js";
import { initBanner } from "./ui/banner.js";
import { initSidebar } from "./ui/sidebar.js";
import { initTopbar } from "./ui/topbar.js";
import { initComposer, openComposerModelPicker, addComposerFiles, pickTeamMode } from "./ui/composer.js";
import { initChatView, sendChat, openDiscussionsFolder, discussFromCompare, addPictureToChat } from "./ui/chatView.js";
import { initCompareView, renderCompare, runCompare, compareFromChat } from "./ui/compareView.js";
import { initHistory, renderHistory } from "./ui/historyView.js";
import { loadBrain, loadWorkspace, workspaceFolder, showInBrain } from "./ui/lazyViews.js";
import { startSchedules } from "./ui/schedules.js";
import { initToday, renderToday } from "./ui/todayView.js";
import { migrateOldData } from "./lib/brain/store.js";
import { applyAppearance } from "./lib/theme.js";
import { setShowImages } from "./ui/markdown.js";
import { initSettings, renderSettings } from "./ui/settings.js";
import { previewPlan, runWorkflow } from "./ui/orchestrationRun.js";
import { sendTeam, isTeamChat } from "./ui/chatTeam.js";
import { openWizard } from "./ui/wizard.js";
import { initShortcuts } from "./ui/shortcuts.js";
import { closeDisagreePanel } from "./ui/disagreePanel.js";
import { newChat } from "./ui/sidebar.js";
import { showMessage, showBanner } from "./ui/banner.js";
import { onStorageFull } from "./lib/storage.js";
import { h } from "./ui/dom.js";
import { retiringModels, savedModelIds } from "./lib/retired.js";
import { initAppLog, logEvent } from "./lib/applog.js";
import { maybeShowWhatsNew } from "./ui/whatsNew.js";
import pkg from "../package.json";

const $ = (id) => document.getElementById(id);

const VIEWS = {
  chat: { el: $("view-chat"), show: () => {} },
  workspace: { el: $("view-workspace"), show: () => loadWorkspace().then((m) => state.mode === "workspace" && m.renderWorkspace()).catch(() => {}) }, // loaded on first open
  today: { el: $("view-today"), show: () => renderToday() },
  compare: { el: $("view-compare"), show: renderCompare },
  history: { el: $("view-history"), show: renderHistory },
  brain: { el: $("view-brain"), show: () => loadBrain().then((m) => state.mode === "brain" && m.renderBrain()).catch(() => {}) }, // loaded on first open
  usage: { el: $("view-usage"), show: () => showUsage() }, // loaded the first time it opens (charts and tables)
  train: { el: $("view-train"), show: () => showTrain() }, // loaded the first time it opens
  settings: { el: $("view-settings"), show: renderSettings },
};

/** Usage is loaded only when it's first opened, so it costs nothing at startup. */
let usageLoad = null; // one shared import, even if Usage is opened twice quickly
async function showUsage() {
  usageLoad ??= import("./ui/usage.js").then((m) => (m.initUsage($("view-usage")), m));
  try {
    const m = await usageLoad;
    if (state.mode === "usage") m.renderUsage();
  } catch {
    usageLoad = null;
    showMessage("The Usage page couldn't open. Try again, or restart Roundtable.");
  }
}

/** Train (rules, Growth mode, what agents may record) is loaded only when it's first opened. */
let trainLoad = null;
async function showTrain() {
  trainLoad ??= import("./ui/trainView.js").then((m) => (m.initTrain($("view-train")), m));
  try {
    const m = await trainLoad;
    if (state.mode === "train") await m.renderTrain();
  } catch {
    trainLoad = null;
    showMessage("The Train page couldn't open. Try again, or restart Roundtable.");
  }
}

/** Show only the current mode's view. */
function showView() {
  closeDisagreePanel();
  for (const [mode, view] of Object.entries(VIEWS)) view.el.hidden = mode !== state.mode;
  VIEWS[state.mode].show();
}

/** The composer sends to whichever mode is showing. `images` = attached pictures, `files` = attached text files. */
function onSend(text, images = [], files = [], opts = {}) {
  if (state.mode === "compare") return runCompare(text, images, files);
  if (isTeamChat()) return sendTeam(text, images, files); // a Team chat: the Manager plans first
  return sendChat(text, images, files, opts); // opts.fromSkill: the text came from a /skill
}

/** "Get second opinions" on a chat answer (with the question's pictures and files, if any). */
function onCompareThis(prompt, modelId, images = [], files = []) {
  setMode("compare");
  compareFromChat(prompt, modelId, images, files);
}

/** Drag text files or pictures anywhere over the main area to add them to the message. */
function initFileDrop(mainEl) {
  const overlay = h("div", { class: "drop-overlay", hidden: true }, "Drop text files or pictures to add them to your message");
  // On Projects with a project open, dropped files go into that project's folder instead.
  const intoProject = () => state.mode === "workspace" && Boolean(workspaceFolder());
  mainEl.append(overlay);
  let depth = 0; // dragenter/dragleave fire for every child element, so count them

  const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes("Files");
  mainEl.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth++;
    overlay.textContent = intoProject() ? "Drop files to add them to this project's folder" : "Drop text files or pictures to add them to your message";
    overlay.hidden = false;
  });
  mainEl.addEventListener("dragover", (e) => {
    if (hasFiles(e)) e.preventDefault(); // needed so "drop" fires
  });
  mainEl.addEventListener("dragleave", () => {
    depth = Math.max(0, depth - 1);
    if (!depth) overlay.hidden = true;
  });
  mainEl.addEventListener("drop", async (e) => {
    e.preventDefault();
    depth = 0;
    overlay.hidden = true;
    const files = [...e.dataTransfer.files];
    if (!files.length) return;
    if (intoProject()) return (await loadWorkspace()).addFilesToProject(files);
    if (!["chat", "compare"].includes(state.mode)) setMode("chat");
    await addComposerFiles(files);
  });
}

/**
 * Once: copy the old Notes, pinned insights and saved prompts into the Brain as files.
 * The old saved data stays where it was. If it fails, it's tried again next start.
 */
async function moveOldDataIntoBrain() {
  if (state.settings.brainMigrated) return;
  try {
    const { moved, skipped, failed } = await migrateOldData();
    // Anything that failed is tried once more at the next start, then left alone (the originals stay kept).
    const tries = (state.settings.brainMigrateTries ?? 0) + 1;
    const lastTry = !failed || tries >= 2;
    await saveSettings(lastTry ? { brainMigrated: true, brainMigrateTries: tries } : { brainMigrateTries: tries });
    if (moved || skipped || failed) {
      const left = skipped ? ` ${skipped === 1 ? "1 item was" : `${skipped} items were`} left out because ${skipped === 1 ? "it looked" : "they looked"} like a key or password.` : "";
      const notYet = !failed ? "" : lastTry ? ` ${failed === 1 ? "1 couldn't" : `${failed} couldn't`} be copied, so they stay only in the old lists (nothing was lost).` : ` ${failed === 1 ? "1 couldn't" : `${failed} couldn't`} be copied yet; Roundtable tries once more next time it starts.`;
      state.notice = `Your Notes, pinned answers and saved prompts were copied into the Brain (${moved} ${moved === 1 ? "change" : "changes"}). The originals are kept.${left}${notYet}`;
      setTimeout(() => emit("notice"), 0);
    }
  } catch (err) {
    console.warn("Roundtable: couldn't move old notes into the Brain yet.", err);
  }
}

async function start() {
  initAppLog(pkg.version); // the error log for debugging (Settings > About)
  await loadState();
  await moveOldDataIntoBrain();
  applyAppearance(state.settings);
  setShowImages(state.settings.showImages !== false);
  on("settings", () => {
    applyAppearance(state.settings);
    setShowImages(state.settings.showImages !== false);
  });

  // Let actions.js open things without importing every UI file.
  hooks.openWizard = openWizard;
  hooks.openDiscussionsFolder = openDiscussionsFolder;
  hooks.discussFromCompare = discussFromCompare; // "Discuss these answers" in Compare
  hooks.setTeamMode = pickTeamMode; // Agents page: "Open a Team chat"
  hooks.addPictureToChat = addPictureToChat; // "Make a picture"
  hooks.saveSettingsQuiet = (patch) => saveSettings(patch);
  hooks.openSettings = (section) => setMode("settings", { settingsSection: section });
  hooks.newChat = newChat; // the "Start a new chat" button on "too much to send" errors
  hooks.openNote = (path) => showInBrain({ path, view: "note" }); // "Open note" on a schedule's notice
  hooks.previewPlan = previewPlan; // Settings > Agents: "Preview plan" (one Manager call)
  hooks.runWorkflow = runWorkflow; // Settings > Agents: "Run Workflow" runs the checked plan as a board in Chat
  onStorageFull((message) => showMessage(message)); // browser preview only
  hooks.openModelPicker = () => {
    setMode("chat");
    openComposerModelPicker({ only: "local" });
  };

  initBanner($("banner"), runAction);
  initSidebar($("sidebar"), $("app"));
  initTopbar($("topbar"));
  initChatView($("view-chat"), $("main"), { onCompareThis });
  initCompareView($("view-compare"));
  initHistory($("view-history"));
  initToday($("view-today"));
  // The Today page opens first (Today page: "Open this page when Roundtable starts").
  if (state.settings.todayFirst !== false && state.settings.wizardDone) {
    state.mode = "today";
    emit("mode"); // so the sidebar marks Today as the current page
  }
  initSettings($("view-settings"));
  initComposer($("composer"), onSend);
  initShortcuts();
  initFileDrop($("main"));
  on("mode", showView);
  on("notice", () => showMessage(state.notice)); // quiet notes from state.js (e.g. a picture file left behind)

  // Links inside answers open in the user's browser, never inside the app.
  document.addEventListener("click", (e) => {
    const link = e.target.closest?.("a[data-external]");
    if (link) {
      e.preventDefault();
      openExternal(link.getAttribute("href"));
    }
  });

  showView();
  await refreshModels();
  maybeShowWhatsNew(pkg.version); // also remembers the version on a first run, so new installs never see it
  // Home > Schedules: one timer for the whole app, started after the models are known, so a
  // run missed while Roundtable was closed can find its AI. Reminders work even before setup is done.
  startSchedules();
  if (!state.settings.wizardDone) openWizard();
  else {
    checkOllamaAtStartup();
    warnAboutRetiringModels();
    // Free clean-up suggestions: only loaded when the person turned it on (takes effect after a restart).
    if (state.settings.brainGroomLocal) import("./ui/groom.js").then((m) => m.initGroom());
  }
}

/** One calm line at startup when a saved model stops working within 2 weeks (or already has). */
function warnAboutRetiringModels() {
  const soon = retiringModels(savedModelIds(state.settings, state.personas)).filter((r) => !r.rerouted && r.days <= 14);
  if (soon.length) showBanner({ message: soon[0].text, actionLabel: "Switch it", action: "openKeys", warn: true });
}

start();
