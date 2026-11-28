// modelPicker.js – the 360px "pick a model" popover.
// Search at the top, then "On your PC" and "Cloud" groups.
// Keyboard: type to filter, Up/Down to move, Enter to pick, Esc to close.

import { h, render } from "./dom.js";
import { openPopover } from "./focus.js";
import { state } from "../state.js";
import { hooks } from "../actions.js";
import { CLI_MODELS, planUsage } from "../lib/providers/index.js";
import { planMeterText } from "../lib/planLimits.js";

/** The chip on the right of each row. */
function priceChip(model) {
  if (model.kind === "local") return h("span", { class: "chip chip-free" }, "Free · runs on your PC");
  if (model.subscription) {
    // "Weekly limit: 62% used" when the app reported it (Claude Code does, after an answer).
    const tool = CLI_MODELS.find((m) => model.id === m.id || model.id.startsWith(`${m.id}@`))?.tool;
    const meter = planMeterText(planUsage[tool]);
    return h("span", { class: "chip" }, meter ? `Your plan · ${meter.split(",")[0]}` : "Your plan · no extra cost");
  }
  // Rough cost per typical answer, in plain words.
  const chipText = { "claude-fable-5-2": "About 2¢ per answer", "claude-opus-5-5": "About 1¢ per answer", "claude-sonnet-5-5": "Under 1¢ per answer" }[model.id] ?? "Costs a fraction of a cent";
  return h("span", { class: "chip" }, chipText);
}

/**
 * Open the picker.
 * @param {object} p
 * @param {HTMLElement} p.anchor   the button that opens it
 * @param {string|null} p.currentId
 * @param {(modelId: string) => void} p.onPick
 * @param {"all"|"local"} [p.only="all"]  "local" shows only models on this PC
 */
export function openModelPicker({ anchor, currentId, onPick, only = "all" }) {
  const models = state.models.filter((m) => only === "all" || m.kind === "local");
  const search = h("input", {
    class: "input",
    type: "search",
    placeholder: "Search models",
    "aria-label": "Search models",
    role: "combobox",
    "aria-expanded": "true",
    "aria-controls": "mp-list",
    autocomplete: "off",
  });
  const listWrap = h("div");
  let visible = []; // rows currently shown (enabled ones can be picked)
  let activeIndex = -1;

  function rowFor(model, index) {
    const row = h(
      "li",
      {
        id: `mp-opt-${index}`,
        class: `mp-row${model.id === currentId ? " current" : ""}`,
        role: "option",
        "aria-selected": "false",
        "aria-disabled": model.disabled ? "true" : null,
        onclick: () => pick(model),
        onmousemove: () => setActive(index),
      },
      h("span", { class: "mp-name" }, model.label),
      priceChip(model),
      h("span", { class: "mp-desc" }, model.disabled ? model.disabledReason : model.description),
    );
    return row;
  }

  function draw() {
    const q = search.value.trim().toLowerCase();
    const match = (m) => !q || m.label.toLowerCase().includes(q) || m.description.toLowerCase().includes(q);
    const local = models.filter((m) => m.kind === "local" && match(m));
    const cloud = models.filter((m) => m.kind === "cloud" && match(m));
    visible = [...local, ...cloud];
    activeIndex = visible.findIndex((m) => !m.disabled);

    const list = h("ul", { class: "mp-list", id: "mp-list", role: "listbox", "aria-label": "Models" });
    if (local.length) list.append(h("li", { class: "mp-group", role: "presentation" }, "On your PC"), ...local.map((m) => rowFor(m, visible.indexOf(m))));
    if (cloud.length) list.append(h("li", { class: "mp-group", role: "presentation" }, "Cloud"), ...cloud.map((m) => rowFor(m, visible.indexOf(m))));

    if (!visible.length) {
      render(
        listWrap,
        h(
          "div",
          { class: "mp-empty" },
          models.length ? `No models match "${search.value}".` : "No models yet. Start Ollama or add a cloud key.",
          models.length ? null : h("div", {}, h("button", { type: "button", class: "btn-text", onclick: () => (close(), hooks.openWizard("ollama")) }, "Set up models")),
        ),
      );
      return;
    }
    render(listWrap, list);
    setActive(activeIndex);
  }

  function setActive(index) {
    activeIndex = index;
    listWrap.querySelectorAll(".mp-row").forEach((row) => row.setAttribute("aria-selected", String(row.id === `mp-opt-${index}`)));
    const row = listWrap.querySelector(`#mp-opt-${index}`);
    if (row) {
      search.setAttribute("aria-activedescendant", row.id);
      row.scrollIntoView({ block: "nearest" });
    }
  }

  /** Move to the next/previous row that isn't disabled. */
  function move(step) {
    if (!visible.length) return;
    let i = activeIndex;
    for (let n = 0; n < visible.length; n++) {
      i = (i + step + visible.length) % visible.length;
      if (!visible[i].disabled) return setActive(i);
    }
  }

  function pick(model) {
    if (!model || model.disabled) return;
    close();
    onPick(model.id);
  }

  search.addEventListener("input", draw);
  search.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      move(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      move(-1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(visible[activeIndex]);
    }
  });

  draw(); // fill the list first so the popover is measured at its real size
  const close = openPopover({
    anchor,
    label: "Choose a model",
    className: "model-picker",
    content: h("div", {}, search, listWrap),
  });
  search.focus();
  return close;
}
