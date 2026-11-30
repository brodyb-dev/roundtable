// topbar.js – "Back to chat" while in second opinions, and the private badge.
// (The spend ticker was removed from the top bar on 2026-11-26: spending is on the Home and Usage pages.)

import { h, icon, renderKeepingFocus } from "./dom.js";
import { state, on, setMode } from "../state.js";
import { openPopover } from "./focus.js";

let headerEl;

export function initTopbar(header) {
  headerEl = header;
  for (const event of ["mode", "settings"]) on(event, renderTopbar);
  renderTopbar();
}

export function renderTopbar() {
  const badge = state.settings.privateMode
    ? h("button", { type: "button", class: "private-badge", "aria-haspopup": "dialog" }, icon("lock"), "Private: on this PC only")
    : null;
  badge?.addEventListener("click", () =>
    openPopover({
      anchor: badge,
      label: "About private mode",
      content: h(
        "div",
        { style: "width:300px" },
        h("h2", {}, "Private mode is on"),
        h("p", {}, "Only models on this PC can answer. Cloud models are turned off, so nothing you type leaves your computer."),
        h("p", {}, h("button", { type: "button", class: "btn-text", onclick: () => setMode("settings", { settingsSection: "privacy" }) }, "Privacy settings")),
      ),
    }),
  );

  renderKeepingFocus(
    headerEl,
    // Second opinions (the old Compare) isn't a top-level place any more: it's
    // opened from an answer, so it gets a way back instead of a tab.
    state.mode === "compare"
      ? h(
          "div",
          { class: "topbar-place" },
          h("button", { type: "button", class: "btn btn-ghost", "aria-keyshortcuts": "Control+1", onclick: () => setMode("chat") }, icon("chevron-left"), "Back to chat"),
          h("span", { class: "topbar-title" }, "Second opinions"),
        )
      : null,
    badge,
    h("span", { class: "topbar-spacer" }),
    // The running total moved to the Usage page (owner request, 2026-11-26).
  );
  // Nothing to show (most pages): hide the bar instead of leaving an empty strip.
  headerEl.hidden = !headerEl.querySelector(".topbar-place, .private-badge, .badge, button");
}
