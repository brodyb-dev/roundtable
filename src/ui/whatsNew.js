// whatsNew.js – after an update, one side panel that says what changed.
// Shown once per version; new installs (first-run setup) never see it.

import { h } from "./dom.js";
import { state, saveSettings } from "../state.js";
import { infoDialog } from "./focus.js";

/** What changed, newest version first. Keep each line short and plain. */
export const CHANGES = {
  "1.0.3": [
    "Projects have two tabs, Team and Output, and a Files & Preview pane you can fold away.",
    "The Guardrails bar holds a project's rules, spending limit and locked files. The team can't change a locked file.",
    "When a task gets stuck, \"Explain this failure\" tells you why, right in Output.",
    "Brain notes can start with frontmatter (tags, status) and show which notes link to them. The map can show just one note and its neighbours.",
    "A context gauge shows how full a chat is. \"Summarize & shrink context\" makes it smaller for free.",
    "Break-room weather: type your city in Settings and the office people chat about the real weather. Off until you turn it on.",
    "3D prints: Dims, Cutaway, slicer presets and a free Prep for Bambu Studio check.",
    "Each task can run only a few commands before the run pauses for you, so it can't loop forever.",
    "Schedules on Home: reminders, and AI tasks that run at set times while Roundtable is open (like new job listings each weekday morning). Answers are saved in your Brain, within a monthly limit you set.",
  ],
  "1.0.0": [
    "Roundtable 1.0.",
    "Projects have a Simple mode: for a trip, a move or a job search, one AI answers in the project and remembers the conversation. The full team is one click away.",
    "Home is a dashboard: drag a card's corner or edges to resize it, and use its ... menu to move it. Your layout is saved.",
    "Fewer tokens: long chats send only the recent part, and Brain notes are matched more carefully.",
    "Costs show before they happen: Retry, the Team Manager, the disagreement check and tools all say what they cost.",
    "Programs Roundtable starts close when Roundtable closes, even after a crash.",
  ],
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

/** Pure: is version a newer than version b? ("0.99.13" > "0.99.9") */
export function newer(a, b) {
  const pa = String(a).split(".").map(Number);
  const pb = String(b).split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return false;
}

export async function maybeShowWhatsNew(version) {
  const last = state.settings.lastSeenVersion;
  const v = versionToAnnounce(version, last, state.settings.wizardDone);
  if (state.settings.lastSeenVersion !== version) await saveSettings({ lastSeenVersion: version });
  if (!v) return;
  // Everyone sees the notes of every version since the one they had (newest first).
  const versions = Object.keys(CHANGES).filter((x) => !last || newer(x, last));
  infoDialog({
    title: `What's new in ${v}`,
    content: versions.map((x) => [versions.length > 1 ? h("h3", { class: "addai-group" }, x) : null, h("ul", { class: "whats-new" }, CHANGES[x].map((line) => h("li", {}, line)))]),
  });
}
