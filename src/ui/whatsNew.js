// whatsNew.js – after an update, one side panel that says what changed.
// Shown once per version; new installs (first-run setup) never see it.

import { h } from "./dom.js";
import { state, saveSettings } from "../state.js";
import { infoDialog } from "./focus.js";

/** What changed, newest version first. Keep each line short and plain. */
export const CHANGES = {
  "0.99.13": [
    "Each place has its own list next to the left bar: chats, projects, Brain notes, agents, settings.",
    "Tools: connect MCP tool servers in Settings > Tools (files, GitHub, a browser, databases...). Your AIs ask before each use.",
    "Make a picture: the picture button in the message box (Gemini or OpenAI, price shown first).",
    "The canvas: web pages, long code, documents and pictures open beside the chat, with a live preview.",
    "The 3D Brain pans (right-drag or Shift+drag) and has a Home button. Chats linked to a project get its brief.",
    "Team runs pause at a spending limit you set (Agents > Team settings).",
  ],
  "0.99.12": [
    "A new layout, like Slack and Teams: places in a slim bar on the left, and your chats next to it.",
    "Ctrl+K: go to any chat, project, Brain note or setting by typing a few letters.",
    "Snap screen: the screen button in the message box attaches a picture of your screen (Ctrl+Shift+S).",
    "Settings > API keys: pick a company first. Each one shows 3 or 4 recommended models; the full list is behind 'Show all'.",
    "If a saved model is being retired (OpenAI retires gpt-5 and o3 on Dec 11), you'll see a note with a one-click switch.",
    "Newer models: GPT-6.2 Astra and Sol, Claude Fable 5.2, Grok 4.7.",
    "A calmer Brain page, side panels for every pop-out, and an Agents page with a ? hint and proven ways to work.",
  ],
};

/** Pure: the version to announce, or null. `last` is the version seen before. */
export function versionToAnnounce(current, last, wizardDone) {
  if (!wizardDone || !CHANGES[current]) return null;
  return last === current ? null : current;
}

export async function maybeShowWhatsNew(version) {
  const v = versionToAnnounce(version, state.settings.lastSeenVersion, state.settings.wizardDone);
  if (state.settings.lastSeenVersion !== version) await saveSettings({ lastSeenVersion: version });
  if (!v) return;
  infoDialog({
    title: `What's new in ${v}`,
    content: h(
      "ul",
      { class: "whats-new" },
      CHANGES[v].map((line) => h("li", {}, line)),
    ),
  });
}
