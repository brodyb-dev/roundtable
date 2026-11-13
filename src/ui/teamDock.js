// teamDock.js – the Team tab's right-hand "Models & agents" column, with
// two tabs (Models | Agents, the last one used is remembered) and a « button
// that folds it away.
//
// AI Models: click one to give it to the selected plan step (or drag it onto
// a step). Agents: "+ Pull into Team" (or drag onto the canvas). Neither ever
// calls an AI: they only change the draft plan, and the cost bar updates.
// On windows narrower than 1100 px the column becomes a drawer (teamView.js).

import { h, icon, kindChip } from "./dom.js";
import { state } from "../state.js";
import { providerById } from "../lib/providers/index.js";
import { priceFor } from "../lib/pricing.js";
import { brandColor } from "../lib/brand.js";
import { openServiceSetup } from "./addAi.js";
import { agentIconFor } from "./agentIdentity.js";

/** "Free", "Your plan", "Paid · $0.30 / $1.20 per 1M tokens" or "Price unknown". */
export function priceClass(modelId) {
  const model = state.models.find((m) => m.id === modelId);
  if (model?.kind === "local") return "Free";
  const p = priceFor(modelId, state.settings.priceOverrides);
  if (!p) return "Price unknown";
  if (p.subscription) return "Your plan";
  if (!p.input && !p.output) return "Free";
  return `Paid · $${p.input} / $${p.output} per 1M tokens`;
}

/** Make an element draggable, carrying `value` under our own type name (see dropTarget in teamCards.js). */
function draggable(el, type, value) {
  el.setAttribute("draggable", "true");
  el.addEventListener("dragstart", (e) => {
    e.dataTransfer.setData(type, value);
    e.dataTransfer.effectAllowed = "copy";
  });
  return el;
}

/**
 * The dock's contents.
 * @param {object} p
 * @param {string|null} p.selectedLabel  "Step 2: Reviewer Agent" when a step is selected, else null
 * @param {(modelId: string) => void} p.onAssignModel
 * @param {(agentId: string) => void} p.onPullAgent
 * @param {() => void} p.onClose  the dock's « button
 * @param {"models"|"agents"} [p.tab]  the tab to show first
 * @param {(tab: string) => void} [p.onTab]  remembers the chosen tab
 * @param {(agentId: string) => void} [p.onEditAgent]  ✎ Edit: the identity dialog for that agent
 * @param {() => void} [p.onNewAgent]  + New Agent: the identity dialog in New Agent mode
 */
export function dockContents({ selectedLabel, onAssignModel, onPullAgent, onClose, tab = "models", onTab = () => {}, onEditAgent = () => {}, onNewAgent = () => {} }) {
  const models = state.models;
  const modelRows = models.map((m) => {
    const ready = !m.disabled;
    const color = brandColor(m.id);
    const btn = h(
      "button",
      {
        type: "button",
        class: "dock-item",
        "aria-label": `${m.label}. ${ready ? "Ready" : m.disabledReason ?? "Not available"}. ${priceClass(m.id)}. ${selectedLabel ? `Give it to ${selectedLabel}` : "Select a plan step first to give it this model"}`,
        onclick: () => onAssignModel(m.id),
      },
      color ? h("span", { class: "brand-dot", style: `background:${color}`, "aria-hidden": "true" }) : null,
      h("span", { class: "dock-name" }, m.label),
      kindChip(m.kind),
      h("span", { class: "faint dock-price" }, ready ? priceClass(m.id) : m.disabledReason ?? "Not available"),
    );
    return h("li", {}, draggable(btn, "text/x-roundtable-model", m.id));
  });

  // Gemini: offer to connect it if no Gemini model is here yet.
  const hasGemini = models.some((m) => m.id.startsWith("api:gemini/") || m.tool === "gemini" || /gemini/i.test(m.id));
  const gemini = providerById("gemini");
  const connect = !hasGemini && gemini ? h("button", { type: "button", class: "btn" }, "Gemini: Connect") : null;
  connect?.addEventListener("click", () => openServiceSetup(gemini, connect));

  const agents = state.personas.filter((p) => !p.manager);
  const agentRows = agents.map((a) =>
    draggable(
      h(
        "li",
        { class: "dock-agent" },
        h("div", { class: "dock-agent-text" }, h("span", { class: "dock-name" }, agentIconFor(a, "dock-agent-icon"), a.name), a.description ? h("span", { class: "faint" }, a.description) : null),
        h(
          "div",
          { class: "dock-agent-actions" },
          h("button", { type: "button", class: "btn dock-edit", "aria-label": `Edit ${a.name}`, "data-focus-key": `edit-agent-${a.id}`, onclick: () => onEditAgent(a.id) }, h("span", { "aria-hidden": "true" }, "✎"), " Edit"),
          h("button", { type: "button", class: "btn dock-pull", "aria-label": `Pull ${a.name} into the Team`, onclick: () => onPullAgent(a.id) }, icon("plus"), "Pull into Team"),
        ),
      ),
      "text/x-roundtable-agent",
      a.id,
    ),
  );

  const panels = {
    models: h(
      "div",
      { class: "dock-panel", role: "tabpanel", id: "dock-panel-models", "aria-labelledby": "dock-tab-models" },
      h("p", { class: "faint dock-hint", role: "status" }, selectedLabel ? `Selected: ${selectedLabel}. Click a model to give it to this step.` : "Click a step in the plan, then a model here. Nothing is sent to any AI."),
      models.length ? h("ul", { class: "dock-list" }, modelRows) : h("p", { class: "faint" }, "No AI models are ready yet."),
      connect ? h("div", { class: "dock-connect" }, connect, h("p", { class: "faint field-help" }, "Have a Google AI Pro plan? Use Settings > Subscriptions > Gemini CLI instead.")) : null,
    ),
    agents: h(
      "div",
      { class: "dock-panel", role: "tabpanel", id: "dock-panel-agents", "aria-labelledby": "dock-tab-agents" },
      h("button", { type: "button", class: "btn dock-new", "data-focus-key": "new-agent", onclick: () => onNewAgent() }, icon("plus"), "New Agent"),
      h("p", { class: "faint dock-hint" }, "Pull an agent in (or drag it onto the board). Nothing is sent to any AI."),
      h("ul", { class: "dock-list" }, agentRows),
    ),
  };
  return [
    h(
      "div",
      { class: "dock-head" },
      dockTabs(tab, panels, onTab),
      h("button", { type: "button", class: "icon-btn dock-collapse", "aria-label": "Collapse Models & agents", title: "Collapse", onclick: onClose }, "«"),
    ),
    panels.models,
    panels.agents,
  ];
}

/**
 * The Models | Agents tabs.
 * NEW CONCEPT – the ARIA "tabs" pattern: a role="tablist" holds role="tab"
 * buttons; only the selected tab is in the Tab order, the arrow keys move
 * between tabs, and each tab controls one role="tabpanel".
 */
function dockTabs(first, panels, onTab) {
  const ids = ["models", "agents"];
  const tabs = ids.map((id) =>
    h("button", { type: "button", role: "tab", id: `dock-tab-${id}`, "aria-controls": `dock-panel-${id}`, "data-focus-key": `dock-tab-${id}` }, id === "models" ? "Models" : "Agents"),
  );
  // Switching happens right here (no redraw), so keyboard focus stays on the tab.
  function show(id, focus) {
    tabs.forEach((t, i) => {
      const on = ids[i] === id;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      panels[ids[i]].hidden = !on;
    });
    if (focus) tabs[ids.indexOf(id)].focus();
  }
  tabs.forEach((t, i) => t.addEventListener("click", () => (show(ids[i], false), onTab(ids[i]))));
  const list = h("div", { class: "segmented dock-tabs", role: "tablist", "aria-label": "Models and agents" }, tabs);
  list.addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    let next = null;
    if (e.key === "Home") next = ids[0];
    else if (e.key === "End") next = ids.at(-1);
    else if (step) next = ids[(Math.max(tabs.indexOf(document.activeElement), 0) + step + ids.length) % ids.length];
    if (!next) return;
    e.preventDefault();
    show(next, true);
    onTab(next);
  });
  show(ids.includes(first) ? first : "models", false);
  return list;
}
