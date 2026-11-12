// scoreboard.js – which model you actually prefer.
// Two parts: medals and points from your Blind tests, and the categories each
// model won in Compare's "Pick the best".

import { h, icon, render, kindChip } from "./dom.js";
import { on, state, setMode } from "../state.js";
import { get, set } from "../lib/storage.js";
import { computePoints, voteTotals, PLACE_POINTS } from "../lib/votes.js";
import { winsByModel, picksOnly, WIN_CATEGORIES } from "../lib/winners.js";
import { findModel, modelLabel } from "../lib/providers/index.js";
import { confirmDialog } from "./focus.js";
import { medal } from "./rankPicker.js";

let viewEl;
let sortBy = "points"; // "points" (total) or "perRound"

export function initScoreboard(container) {
  viewEl = container;
  on("votes", () => state.mode === "scoreboard" && renderScoreboard());
}

export async function renderScoreboard() {
  const saved = await get("votes", []); // blind votes and Compare picks share this list
  const { total, ties } = voteTotals(saved);
  const pickCount = picksOnly(saved).length;

  if (!total && !pickCount) {
    render(
      viewEl,
      h(
        "div",
        { class: "empty" },
        icon("trophy"),
        h("h2", {}, "No votes yet."),
        h("p", {}, "Try a blind test to see which AI you actually prefer, or pick the best answers in Compare."),
        h("button", { type: "button", class: "btn btn-primary", onclick: () => setMode("blind") }, "Start a blind test"),
      ),
    );
    return;
  }

  render(
    viewEl,
    h(
      "div",
      { class: "page", style: "max-width:var(--reading-max)" },
      h("h1", { class: "page-title" }, "Scoreboard"),
      blindSection(saved, total, ties),
      picksSection(saved, pickCount),
      h("div", { class: "page-center" }, h("button", { type: "button", class: "btn", onclick: reset }, "Reset...")),
    ),
  );
}

/** Medals and points from the Blind tests. */
function blindSection(saved, total, ties) {
  const title = h("h2", { class: "section-title" }, "Blind tests");
  if (!total) {
    return h(
      "section",
      { class: "score-section" },
      title,
      h("p", { class: "muted" }, "No blind votes yet. ", h("button", { type: "button", class: "btn-text", onclick: () => setMode("blind") }, "Start a blind test")),
    );
  }
  const rows = computePoints(saved, sortBy);
  const sortButton = (value, label) =>
    h(
      "button",
      {
        type: "button",
        "aria-pressed": String(sortBy === value),
        onclick: () => {
          sortBy = value;
          renderScoreboard().then(() => viewEl.querySelector(`.score-sort [aria-pressed="true"]`)?.focus());
        },
      },
      label,
    );
  return h(
    "section",
    { class: "score-section" },
    title,
    h("p", { class: "page-intro muted" }, `Based on ${total} blind ${total === 1 ? "vote" : "votes"} · Ties: ${ties}`),
    h(
      "p",
      { class: "page-intro faint" },
      `Points: 1st = ${PLACE_POINTS[0]}, 2nd = ${PLACE_POINTS[1]}, 3rd = ${PLACE_POINTS[2]}. With two models the winner is 1st and the other 2nd; a tie gives both 4. `,
      "Points per round is the fair way to compare models that played a different number of rounds.",
    ),
    h("div", { class: "score-sort-row" }, h("span", { class: "muted" }, "Order by:"), h("div", { class: "segmented score-sort", role: "group", "aria-label": "Order by" }, sortButton("points", "Total points"), sortButton("perRound", "Points per round"))),
    h(
      "ol",
      { class: "score-list" },
      rows.map((row, i) => {
        const model = findModel(row.modelId);
        // The bar shows points per round out of the best possible (5). The number is printed too.
        const pct = Math.round((row.perRound / PLACE_POINTS[0]) * 100);
        return h(
          "li",
          { class: "score-row score-row-points" },
          h("span", { class: "muted" }, String(i + 1)),
          h("span", { class: "score-name" }, h("span", {}, modelLabel(row.modelId)), model ? kindChip(model.kind) : null),
          h(
            "span",
            { class: "score-medals" },
            h("span", {}, medal(1), ` × ${row.first}`),
            h("span", {}, medal(2), ` × ${row.second}`),
            h("span", {}, medal(3), ` × ${row.third}`),
            row.ties ? h("span", {}, `Ties × ${row.ties}`) : null,
          ),
          h("div", { class: "bar", "aria-hidden": "true" }, h("span", { style: `width:${pct}%` })),
          h("span", { class: "score-points" }, h("strong", {}, `${row.points} ${row.points === 1 ? "point" : "points"}`)),
          h("span", { class: "muted score-per-round" }, `${row.perRound.toFixed(1)} per round · ${row.rounds} ${row.rounds === 1 ? "round" : "rounds"}`),
        );
      }),
    ),
  );
}

/** A table of how often each model won each "Pick the best" category in Compare. */
function picksSection(saved, pickCount) {
  const title = h("h2", { class: "section-title" }, "Compare: your picks");
  if (!pickCount) {
    return h(
      "section",
      { class: "score-section" },
      title,
      h("p", { class: "muted" }, "No picks yet. After a comparison, use the buttons under each answer (Best overall, Most accurate, ...). ", h("button", { type: "button", class: "btn-text", onclick: () => setMode("compare") }, "Open Compare")),
    );
  }
  const rows = winsByModel(saved);
  return h(
    "section",
    { class: "score-section" },
    title,
    h("p", { class: "page-intro muted" }, `Based on ${pickCount} ${pickCount === 1 ? "pick" : "picks"} you made in Compare. How many times each AI won each category.`),
    h(
      "div",
      { class: "score-table-wrap", tabindex: "0", role: "region", "aria-label": "Compare picks per model" },
      h(
        "table",
        { class: "score-table" },
        h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "AI"), WIN_CATEGORIES.map((c) => h("th", { scope: "col" }, c.label)), h("th", { scope: "col" }, "Total"))),
        h(
          "tbody",
          {},
          rows.map((row) =>
            h("tr", {}, h("th", { scope: "row" }, modelLabel(row.modelId)), WIN_CATEGORIES.map((c) => h("td", {}, String(row.byCategory[c.id]))), h("td", {}, h("strong", {}, String(row.total)))),
          ),
        ),
      ),
    ),
  );
}

async function reset() {
  const ok = await confirmDialog({
    title: "Reset the scoreboard?",
    message: "This deletes all your blind-test votes and your Compare picks. It can't be undone.",
    confirmLabel: "Reset",
    danger: true,
  });
  if (!ok) return;
  await set("votes", []);
  renderScoreboard();
}
