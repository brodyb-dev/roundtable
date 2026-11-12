// main.js – starts Roundtable: loads saved data, builds each part of the screen,
// and connects them. Each part lives in its own file in src/ui/.

import { state, on, loadState, refreshModels, setMode } from "./state.js";
import { hooks, runAction, openExternal, checkOllamaAtStartup } from "./actions.js";
import { initBanner } from "./ui/banner.js";
import { initSidebar } from "./ui/sidebar.js";
import { initTopbar } from "./ui/topbar.js";
import { initComposer, openComposerModelPicker, addComposerFiles } from "./ui/composer.js";
import { initChatView, sendChat, openDiscussionsFolder, discussFromCompare } from "./ui/chatView.js";
import { initCompareView, renderCompare, runCompare, compareFromChat } from "./ui/compareView.js";
import { initBlindView, renderBlind, runBlind } from "./ui/blindView.js";
import { initScoreboard, renderScoreboard } from "./ui/scoreboard.js";
import { initUsage, renderUsage } from "./ui/usage.js";
import { initHistory, renderHistory } from "./ui/historyView.js";
import { initNotes, renderNotes } from "./ui/notesView.js";
import { applyAppearance } from "./lib/theme.js";
import { setShowImages } from "./ui/markdown.js";
import { initSettings, renderSettings } from "./ui/settings.js";
import { previewPlan, runWorkflow } from "./ui/orchestrationRun.js";
import { initTeamView, renderTeam, sendTeam } from "./ui/teamView.js";
import { openWizard } from "./ui/wizard.js";
import { initShortcuts } from "./ui/shortcuts.js";
import { closeDisagreePanel } from "./ui/disagreePanel.js";
import { newChat } from "./ui/sidebar.js";
import { showMessage } from "./ui/banner.js";
import { onStorageFull } from "./lib/storage.js";
import { h } from "./ui/dom.js";
import { getRamGb } from "./lib/ram.js";

const $ = (id) => document.getElementById(id);

const VIEWS = {
  chat: { el: $("view-chat"), show: () => {} },
  compare: { el: $("view-compare"), show: renderCompare },
  blind: { el: $("view-blind"), show: renderBlind },
  team: { el: $("view-team"), show: renderTeam },
  history: { el: $("view-history"), show: renderHistory },
  notes: { el: $("view-notes"), show: renderNotes },
  usage: { el: $("view-usage"), show: renderUsage },
  scoreboard: { el: $("view-scoreboard"), show: renderScoreboard },
  settings: { el: $("view-settings"), show: renderSettings },
};

/** Show only the current mode's view. */
function showView() {
  closeDisagreePanel();
  for (const [mode, view] of Object.entries(VIEWS)) view.el.hidden = mode !== state.mode;
  VIEWS[state.mode].show();
}

/** The composer sends to whichever mode is showing. `images` = attached pictures, `files` = attached text files. */
function onSend(text, images = [], files = []) {
  if (state.mode === "compare") return runCompare(text, images, files);
  if (state.mode === "blind") return runBlind(text, files); // never pictures here (they'd give away who's who)
  if (state.mode === "team") return sendTeam(text, images, files); // a Team task: the Manager plans first
  return sendChat(text, images, files);
}

/** "Compare this" on a chat answer (with the question's pictures and files, if any). */
function onCompareThis(prompt, modelId, images = [], files = []) {
  setMode("compare");
  compareFromChat(prompt, modelId, images, files);
}

/** Drag text files or pictures anywhere over the main area to add them to the message. */
function initFileDrop(mainEl) {
  const overlay = h("div", { class: "drop-overlay", hidden: true }, "Drop text files or pictures to add them to your message");
  mainEl.append(overlay);
  let depth = 0; // dragenter/dragleave fire for every child element, so count them

  const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes("Files");
  mainEl.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth++;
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
    if (!["chat", "compare", "blind", "team"].includes(state.mode)) setMode("chat");
    await addComposerFiles(files);
  });
}

async function start() {
  await loadState();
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
  hooks.newChat = newChat; // the "Start a new chat" button on "too much to send" errors
  hooks.previewPlan = previewPlan; // Settings > Agents: "Preview plan" (one Manager call)
  hooks.runWorkflow = runWorkflow; // Settings > Agents: "Run Workflow" runs the checked plan in the Team tab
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
  initBlindView($("view-blind"));
  initTeamView($("view-team"), $("main"));
  initScoreboard($("view-scoreboard"));
  initHistory($("view-history"));
  initNotes($("view-notes"));
  initUsage($("view-usage"));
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
  state.ramGb = await getRamGb(); // used to decide if local models take turns in Compare
  await refreshModels();
  if (!state.settings.wizardDone) openWizard();
  else checkOllamaAtStartup();
}

start();
