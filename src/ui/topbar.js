// topbar.js – "Back to chat" while in second opinions, the private badge, and the
// ticker that cycles this month's spend per AI (lines from lib/ticker.js).

import { h, icon, renderKeepingFocus } from "./dom.js";
import { state, on, setMode } from "../state.js";
import { openPopover } from "./focus.js";
import { loadUsage, filterPeriod, perModel, summarize } from "../lib/costs.js";
import { planUsage, loadPlanUsage, modelLabel, findModel } from "../lib/providers/index.js";
import { isLocalModel } from "../lib/pricing.js";
import { tickerLines, reducedMotionLines, TICKER_MS } from "../lib/ticker.js";
import { brandColorForTool } from "../lib/brand.js";

let headerEl;
let tickerItems = [];
let tickerIndex = 0;
let costBtn = null; // made once, so hovering or focusing it isn't lost when the bar redraws
let tickerText = null; // the part of the button that fades between lines
let paused = false; // the mouse is over the ticker, or it has keyboard focus

/** Does the computer ask for less motion? Then the ticker shows only the total and never moves. */
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A tiny ring filled to `pct` percent (a meter, like a pie that's that full). */
function planRing(pct, color) {
  const r = 7;
  const c = 2 * Math.PI * r;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("class", "plan-ring");
  svg.setAttribute("aria-hidden", "true");
  const track = document.createElementNS(ns, "circle");
  const fill = document.createElementNS(ns, "circle");
  for (const el of [track, fill]) {
    el.setAttribute("cx", "10");
    el.setAttribute("cy", "10");
    el.setAttribute("r", String(r));
  }
  track.setAttribute("class", "plan-ring-track");
  fill.setAttribute("class", "plan-ring-fill");
  const filled = (Math.min(100, Math.max(0, pct)) / 100) * c;
  fill.setAttribute("stroke-dasharray", `${filled} ${c}`);
  if (color) fill.style.stroke = color; // the AI's own color (Claude = orange)
  svg.append(track, fill);
  return svg;
}

/** Draw the current ticker line (no animation). */
function drawTickerLine() {
  if (!costBtn) return;
  const item = tickerItems[tickerIndex % tickerItems.length];
  tickerText.replaceChildren(
    ...(typeof item.pct === "number" ? [h("span", { class: "plan-name" }, item.name), planRing(item.pct, item.color), item.text] : [item.text]),
  );
  costBtn.title = item.label ?? item.text;
  // Screen readers get every line at once; a live region would chatter every few seconds.
  costBtn.setAttribute("aria-label", `${tickerItems.map((i) => i.label ?? i.text).join(". ")}. Open usage details`);
}

/**
 * Move to the next line with a short fade and a 4 px slide.
 * NEW CONCEPT – a CSS "class swap" animation: adding .ticker-out lets CSS fade
 * the old line up and out; then the new line starts at .ticker-in (below,
 * invisible) and removing that class lets CSS slide it into place.
 */
function nextTickerLine() {
  tickerIndex++;
  tickerText.classList.add("ticker-out");
  setTimeout(() => {
    tickerText.classList.replace("ticker-out", "ticker-in");
    drawTickerLine();
    // Wait one frame so the browser draws the "in" position before sliding back to rest.
    requestAnimationFrame(() => requestAnimationFrame(() => tickerText.classList.remove("ticker-in")));
  }, 180);
}

// Every 3.5 s, unless paused (hover or focus), there's only one line, or less motion is asked for.
setInterval(() => {
  if (paused || tickerItems.length < 2 || reducedMotion() || !tickerText) return;
  nextTickerLine();
}, TICKER_MS);


export function initTopbar(header) {
  headerEl = header;
  // The ticker button: opens the Usage page (per-model and per-day details).
  tickerText = h("span", { class: "ticker-text" });
  costBtn = h("button", { type: "button", class: "cost-btn" }, tickerText);
  costBtn.addEventListener("click", () => setMode("usage"));
  // Paused while pointed at OR focused: leaving with the mouse doesn't restart it if it still has focus, and the other way round.
  costBtn.addEventListener("mouseenter", () => (paused = true));
  costBtn.addEventListener("mouseleave", () => (paused = costBtn.contains(document.activeElement)));
  costBtn.addEventListener("focusin", () => (paused = true));
  costBtn.addEventListener("focusout", () => (paused = costBtn.matches(":hover")));
  loadPlanUsage().then(renderTopbar); // the % shown before this session's first answer
  for (const event of ["mode", "settings", "costs", "models"]) on(event, renderTopbar);
  renderTopbar();
}

export async function renderTopbar() {
  const events = filterPeriod(await loadUsage(), "month");
  const lines = tickerLines({
    monthRows: perModel(events),
    models: state.models,
    usage: planUsage,
    monthTotal: summarize(events).totalUsd,
    labelOf: modelLabel,
    isLocal: (id) => isLocalModel(id) || findModel(id)?.kind === "local",
    colorOf: brandColorForTool,
  });
  tickerItems = reducedMotion() ? reducedMotionLines(lines) : lines;
  drawTickerLine();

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
}
