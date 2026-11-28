// noAiNote.js – the one "No AI is set up yet" line, shared by Projects and Home,
// so the wording and the "Add an AI" link stay the same everywhere.

import { h } from "./dom.js";
import { usableModels, setMode } from "../state.js";

/** "No AI is set up yet. Add an AI first." with a link to Settings > Models, or null when an AI is ready. */
export function noAiNote(className = "ws-warn") {
  if (usableModels().length) return null;
  return h("p", { class: className }, "No AI is set up yet. ", h("button", { type: "button", class: "btn-text", onclick: () => setMode("settings", { settingsSection: "models" }) }, "Add an AI"), " first.");
}
