// teamDock.js – the Team tab's right-hand "Models & agents" column.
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
 * @param {() => void} p.onClose  the dock's close button
 */
export function dockContents({ selectedLabel, onAssignModel, onPullAgent, onClose }) {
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
      h("span", { class: `dock-dot ${ready ? "ok" : "off"}`, title: ready ? "Ready" : m.disabledReason ?? "Not available", "aria-hidden": "true" }),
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
        h("div", { class: "dock-agent-text" }, h("span", { class: "dock-name" }, a.name), a.description ? h("span", { class: "faint" }, a.description) : null),
        h("button", { type: "button", class: "btn dock-pull", "aria-label": `Pull ${a.name} into the Team`, onclick: () => onPullAgent(a.id) }, icon("plus"), "Pull into Team"),
      ),
      "text/x-roundtable-agent",
      a.id,
    ),
  );

  return [
    h(
      "div",
      { class: "dock-head" },
      h("h2", {}, "Models & agents"),
      h("button", { type: "button", class: "icon-btn", "aria-label": "Close Models & agents", onclick: onClose }, icon("close")),
    ),
    h("p", { class: "faint dock-hint", role: "status" }, selectedLabel ? `Selected: ${selectedLabel}. Click a model to give it to this step.` : "Click a step's name in the plan, then a model here. Nothing is sent to any AI."),
    h("h3", { class: "addai-group" }, "AI models"),
    models.length ? h("ul", { class: "dock-list" }, modelRows) : h("p", { class: "faint" }, "No AI models are ready yet."),
    connect ? h("div", { class: "dock-connect" }, connect, h("p", { class: "faint field-help" }, "Have a Google AI Pro plan? Use Settings > Subscriptions > Gemini CLI instead.")) : null,
    h("h3", { class: "addai-group" }, "Agents"),
    h("ul", { class: "dock-list" }, agentRows),
  ];
}
