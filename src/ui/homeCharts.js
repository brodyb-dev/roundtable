// homeCharts.js – the "Tokens per day" line chart on Home. Loaded only when the card is
// shown (like the Usage page), so starting Roundtable doesn't spend memory on it.
// Plain SVG, no chart library. The numbers come from tokensPerDay() in lib/homeStats.js.

import { h, svgEl as svg } from "./dom.js";
import { tokensPerDay, niceTicks, groupSeries, spreadLabels } from "../lib/homeStats.js";
import { formatCount } from "../lib/format.js";

/** Line colors in a fixed order (--line-N in tokens.css: the chart series colors, with darker
    steps in the light theme so every line has 3:1 against the card); "Other" is grey. */
const COLORS = ["var(--line-1)", "var(--line-2)", "var(--line-3)", "var(--line-4)", "var(--line-5)"];
/** Split lines also differ by dash, so color is never the only cue. */
const DASHES = [null, "7 4", "2 3", "9 3 2 3", "12 3 3 3"];
const OTHER_DASH = "1 5"; // "Other" never shares a line style with a named model
const MODES = [
  ["all", "All models together"],
  ["one", "One model"],
  ["split", "Split by model"],
];

const short = (day) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const compact = (n) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${+(n / 1000).toFixed(1)}k` : String(n));

/** Every model that answered in the last 90 days, most tokens first (for the "One model" picker). */
export function modelsIn(events) {
  return tokensPerDay(events, { days: 90, mode: "split" }).series.map((s) => s.modelId);
}

/**
 * The card's content: the menus, a total line and the chart (or the "no use yet" note).
 * @param {object} o
 * @param {object[]} o.events  loadUsage() events
 * @param {{ mode?: string, days?: number, modelId?: string }} o.choice  saved in settings
 * @param {(patch: object) => void} o.onChange  save a new choice (Home redraws)
 * @param {(id: string) => string} o.labelOf  a model's name
 */
export function tokensView({ events, choice, onChange, labelOf }) {
  const days = [7, 30, 90].includes(choice.days) ? choice.days : 7;
  const models = modelsIn(events);
  const mode = MODES.some(([id]) => id === choice.mode) ? choice.mode : "all";
  const modelId = models.includes(choice.modelId) ? choice.modelId : models[0] ?? "";
  const name = (id) => (id === "other" ? "Other" : labelOf(id));

  // The menus: how to show the models, which model, and how many days.
  const modeSelect = h("select", { class: "td-sel", "aria-label": "Show" }, MODES.map(([id, label]) => h("option", { value: id, selected: id === mode }, label)));
  modeSelect.addEventListener("change", () => onChange({ mode: modeSelect.value }));
  const modelSelect = mode === "one" && models.length ? h("select", { class: "td-sel", "aria-label": "Model" }, models.map((id) => h("option", { value: id, selected: id === modelId }, labelOf(id)))) : null;
  modelSelect?.addEventListener("change", () => onChange({ modelId: modelSelect.value }));
  const range = h(
    "div",
    { class: "segmented", role: "group", "aria-label": "Days" },
    [7, 30, 90].map((d) => h("button", { type: "button", "aria-pressed": String(d === days), onclick: () => onChange({ days: d }) }, `${d} days`)),
  );
  const controls = h("div", { class: "td-tok-ctl" }, modeSelect, modelSelect, range);

  const data = tokensPerDay(events, { days, mode, modelId, now: new Date() });
  const series = mode === "split" ? groupSeries(data.series, 6) : data.series; // 5 models + Other, like the Usage pie
  const total = series.reduce((s, x) => s + x.total, 0);
  if (!total) {
    const none = mode === "one" && modelId ? `${labelOf(modelId)} had no answers in the last ${days} days. Pick another model, or a longer period.` : `No AI answers in the last ${days} days. Ask something in Chats and it shows up here.`;
    return [controls, h("p", { class: "muted" }, none)];
  }
  const who = mode === "all" ? "all models" : mode === "one" ? labelOf(modelId) : "all models, split";
  const sum = h("p", { class: "td-tok-total" }, h("b", {}, total.toLocaleString()), h("span", {}, ` tokens in the last ${days} days (${who}), input + output`));
  return [controls, sum, chart(data.days, series, { split: mode === "split", name }), table(data.days, series, name)];
}

/** The SVG line chart. Days with no use are 0 (the line touches the bottom), not a gap. */
function chart(days, series, { split, name }) {
  const W = 640;
  const H = 220;
  const pad = { l: 52, r: split ? 120 : 16, t: 12, b: 28 };
  const ticks = niceTicks(Math.max(...series.flatMap((s) => s.values)));
  const top = ticks.at(-1);
  const x = (i) => pad.l + (i * (W - pad.l - pad.r)) / Math.max(days.length - 1, 1);
  const y = (v) => pad.t + (1 - v / top) * (H - pad.t - pad.b);
  const grid = ticks.map((t) => [svg("line", { class: "td-tok-grid", x1: pad.l, x2: W - pad.r, y1: y(t), y2: y(t) }), svg("text", { class: "td-tok-ax", x: pad.l - 8, y: y(t) + 4, "text-anchor": "end" }, compact(t))]);
  const mid = Math.floor((days.length - 1) / 2);
  const xLabels = [0, mid, days.length - 1].map((i, k) => svg("text", { class: "td-tok-ax", x: x(i), y: H - 8, "text-anchor": ["start", "middle", "end"][k] }, short(days[i])));
  // Where each name goes: next to its line's end, spread at least 14px apart, inside the plot.
  const labelY = spreadLabels(series.map((s) => y(s.values.at(-1))), 14, pad.t + 4, H - pad.b - 4);
  const lines = series.map((s, i) => {
    const other = s.modelId === "other";
    const color = split ? (other ? "var(--line-other)" : COLORS[i % COLORS.length]) : "var(--accent)";
    const dash = split ? (other ? OTHER_DASH : DASHES[i % DASHES.length]) : null;
    const points = s.values.map((v, d) => `${x(d).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
    const line = svg("polyline", { points, fill: "none", stroke: color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round", "stroke-dasharray": dash });
    // Split lines are named at their right end, so the legend sits on the line itself.
    // The name is in --text (readable in both themes), after a short swatch of the line itself.
    const ex = x(days.length - 1);
    const ey = labelY[i];
    const label = split
      ? [svg("line", { x1: ex + 6, x2: ex + 20, y1: ey, y2: ey, stroke: color, "stroke-width": 2, "stroke-dasharray": dash }), svg("text", { class: "td-tok-lab", x: ex + 24, y: ey + 4 }, name(s.modelId).slice(0, 14))]
      : null;
    return [line, label];
  });
  const total = series.reduce((s, x2) => s + x2.total, 0);
  return svg(
    "svg",
    { class: "td-tok-svg", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Line chart of tokens per day, ${short(days[0])} to ${short(days.at(-1))}: ${formatCount(total)} in total. The table below has each day.` },
    ...grid.flat(),
    ...xLabels,
    ...lines.flat().filter(Boolean),
  );
}

/** The same numbers as a table, for screen readers (hidden on screen). */
function table(days, series, name) {
  return h(
    "table",
    { class: "visually-hidden" },
    h("caption", {}, "Tokens per day"),
    h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Day"), series.map((s) => h("th", { scope: "col" }, s.modelId === "all" ? "All models" : name(s.modelId))))),
    h("tbody", {}, days.map((d, i) => h("tr", {}, h("th", { scope: "row" }, short(d)), series.map((s) => h("td", {}, s.values[i].toLocaleString()))))),
  );
}
