// teamDock.js – the right-hand "Models & agents" column in Chat, with
// two tabs (Models | Agents, the last one used is remembered) and a « button
// that folds it away.
//
// AI Models: click one to give it to the selected plan step (or drag it onto
// a step). Agents: "+ Pull" (or drag onto the board). Neither ever
// calls an AI: they only change the draft plan, and the cost bar updates.
// On windows narrower than 1100 px the column becomes a drawer (chatTeam.js).

import { h, icon, kindChip } from "./dom.js";
import { state } from "../state.js";
import { providerById } from "../lib/providers/index.js";
import { priceFor } from "../lib/pricing.js";
import { brandColor } from "../lib/brand.js";
import { openServiceSetup } from "./addAi.js";
import { agentPortraitEl } from "./agentIdentity.js";
import { lookOf } from "../lib/agentLook.js";
import { openPopover, closePopover } from "./focus.js";

/** The ⋯ menu on an agent row: the same actions as ✎ and + Pull, for keyboard and touch. */
function rowMenu(anchor, agent, { onEditAgent, onPullAgent }) {
  const item = (label, action) => h("button", { type: "button", class: "btn-text dock-menu-item", onclick: () => (closePopover(), action()) }, label);
  openPopover({
    anchor,
    label: `${agent.name}: actions`,
    className: "dock-menu",
    content: h("div", { class: "dock-menu-body" }, item("Edit name, portrait and color", () => onEditAgent(agent.id)), item("Pull into the Team", () => onPullAgent(agent.id))),
  });
}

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

  // Agent rows, like the mockup: a 36 px portrait, the name, "+ Pull".
  // ✎ shows on hover or keyboard focus (it's always in the Tab order), and the ⋯ menu has the same actions.
  const agents = state.personas.filter((p) => !p.manager);
  const agentRows = agents.map((a) => {
    const look = lookOf(a);
    const more = h("button", { type: "button", class: "btn dock-icon-btn dock-more", "aria-label": `More for ${a.name}`, "aria-haspopup": "dialog", "aria-expanded": "false", "data-focus-key": `more-agent-${a.id}` }, h("span", { "aria-hidden": "true" }, "⋯"));
    more.addEventListener("click", () => rowMenu(more, a, { onEditAgent, onPullAgent }));
    return draggable(
      h(
        "li",
        { class: "dock-agent", title: a.description || null },
        agentPortraitEl(look.icon, look.color, 36, "dock-portrait"),
        h("span", { class: "dock-agent-text" }, h("span", { class: "dock-name" }, a.name), a.description ? h("span", { class: "visually-hidden" }, `. ${a.description}`) : null),
        h(
          "span",
          { class: "dock-agent-actions" },
          h("button", { type: "button", class: "btn dock-icon-btn dock-edit", "aria-label": `Edit ${a.name}`, title: "Edit name, portrait and color", "data-focus-key": `edit-agent-${a.id}`, onclick: () => onEditAgent(a.id) }, h("span", { "aria-hidden": "true" }, "✎")),
          more,
          h("button", { type: "button", class: "btn dock-pull", "aria-label": `Pull ${a.name} into the Team`, onclick: () => onPullAgent(a.id) }, icon("plus"), "Pull"),
        ),
      ),
      "text/x-roundtable-agent",
      a.id,
    );
  });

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
      h("p", { class: "faint dock-hint" }, "Pull an agent in (or drag it onto the board). Nothing is sent to any AI."),
      h("ul", { class: "dock-list" }, agentRows),
      // + New Agent sits at the bottom of the list (v0.99.8).
      h("button", { type: "button", class: "btn dock-new", "data-focus-key": "new-agent", onclick: () => onNewAgent() }, icon("plus"), "New Agent"),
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
