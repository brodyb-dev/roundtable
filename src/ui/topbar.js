// topbar.js – mode switch (Chat | Compare | Blind test), private badge, monthly cost.

import { h, icon, renderKeepingFocus } from "./dom.js";
import { state, on, setMode } from "../state.js";
import { openPopover } from "./focus.js";
import { thisMonthTotal, formatUsd } from "../lib/costs.js";
import { planUsage, loadPlanUsage } from "../lib/providers/index.js";
import { brandColorForTool } from "../lib/brand.js";

let headerEl;
let tickerItems = [];
let tickerIndex = 0;
let costBtn = null;

/** Pure: what the top-right ticker cycles through. Only says what Roundtable knows for sure. */
export function tickerLines({ models, apiKeys, monthTotal, usage }) {
  const lines = [];
  for (const m of models.filter((x) => x.subscription && !x.disabled)) {
    const pct = usage[m.tool]?.pct;
    if (typeof pct === "number") {
      const win = (usage[m.tool].window ?? "").replace("_", "-");
      lines.push({ pct, name: m.service, color: brandColorForTool(m.tool), text: `${pct}%`, label: `${m.service} plan: ${pct}% of your ${win || "current"} limit used` });
    } else lines.push({ text: `${m.service} · ${m.plan}` });
  }
  if (Object.values(apiKeys).some((k) => k?.trim())) lines.push({ text: `API keys · ${formatUsd(monthTotal)} this month` });
  if (models.some((x) => x.kind === "local")) lines.push({ text: "Local AI · always free" });
  return lines.length ? lines : [{ text: `This month: ${formatUsd(monthTotal)}` }];
}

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

function showTicker() {
  if (!costBtn) return;
  const item = tickerItems[tickerIndex % tickerItems.length];
  costBtn.replaceChildren(
    ...(typeof item.pct === "number" ? [h("span", { class: "plan-name" }, item.name), planRing(item.pct, item.color), item.text] : [item.text]),
  );
  costBtn.title = item.label ?? item.text;
  costBtn.setAttribute("aria-label", `${tickerItems.map((i) => i.label ?? i.text).join(". ")}. Open usage details`);
}

// Move to the next line every 6 seconds, unless the computer asks for less motion.
setInterval(() => {
  if (tickerItems.length < 2 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  tickerIndex++;
  showTicker();
}, 6000);

const MODES = [
  { id: "chat", label: "Chat", keys: "Control+1" },
  { id: "compare", label: "Compare", keys: "Control+2" },
  { id: "blind", label: "Blind test", keys: "Control+3" },
];

export function initTopbar(header) {
  headerEl = header;
  loadPlanUsage().then(renderTopbar); // the % shown before this session's first answer
  for (const event of ["mode", "settings", "costs", "models"]) on(event, renderTopbar);
  renderTopbar();
}

export async function renderTopbar() {
  const total = await thisMonthTotal();
  tickerItems = tickerLines({ models: state.models, apiKeys: state.apiKeys, monthTotal: total, usage: planUsage });

  // Opens the Usage page (per-model and per-day details).
  costBtn = h("button", { type: "button", class: "cost-btn" });
  costBtn.addEventListener("click", () => setMode("usage"));
  showTicker();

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
    h(
      "div",
      { class: "segmented", role: "group", "aria-label": "Mode" },
      MODES.map((m) =>
        h("button", { type: "button", "aria-pressed": String(state.mode === m.id), "aria-keyshortcuts": m.keys, onclick: () => setMode(m.id) }, m.label),
      ),
    ),
    badge,
    h("span", { class: "topbar-spacer" }),
    costBtn,
  );
}
