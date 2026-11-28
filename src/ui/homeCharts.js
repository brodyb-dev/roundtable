// homeCharts.js – the "Tokens per day" line chart on Home. Loaded only when the card is
// shown (like the Usage page), so starting Roundtable doesn't spend memory on it.
// Plain SVG, no chart library. The numbers come from tokensPerDay() in lib/homeStats.js.

import { h } from "./dom.js";
import { tokensPerDay, niceTicks, groupSeries } from "../lib/homeStats.js";
import { formatCount } from "../lib/format.js";

const NS = "http://www.w3.org/2000/svg"; // SVG elements need their own "namespace" to be drawn
function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  el.append(...children);
  return el;
}

/** Line colors in a fixed order (the Usage page's chart palette); "Other" is grey. */
const COLORS = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)"];
/** Split lines also differ by dash, so color is never the only cue. */
const DASHES = [null, "7 4", "2 3", "9 3 2 3"];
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
  const series = mode === "split" ? groupSeries(data.series) : data.series;
  const total = series.reduce((s, x) => s + x.total, 0);
  if (!total) {
    return [controls, h("p", { class: "muted" }, `No AI answers in the last ${days} days. Ask something in Chats and it shows up here.`)];
  }
  const who = mode === "all" ? "all models" : mode === "one" ? labelOf(modelId) : "all models, split";
  const sum = h("p", { class: "td-tok-total" }, h("b", {}, total.toLocaleString()), h("span", {}, ` tokens in the last ${days} days (${who}), input + output`));
  return [controls, sum, chart(data.days, series, { split: mode === "split", name }), table(data.days, series, name)];
}

/** The SVG line chart. Days with no use are 0 (the line touches the bottom), not a gap. */
function chart(days, series, { split, name }) {
  const W = 640;
  const H = 220;
  const pad = { l: 52, r: split ? 104 : 16, t: 12, b: 28 };
  const ticks = niceTicks(Math.max(...series.flatMap((s) => s.values)));
  const top = ticks.at(-1);
  const x = (i) => pad.l + (i * (W - pad.l - pad.r)) / Math.max(days.length - 1, 1);
  const y = (v) => pad.t + (1 - v / top) * (H - pad.t - pad.b);
  const grid = ticks.map((t) => [svg("line", { class: "td-tok-grid", x1: pad.l, x2: W - pad.r, y1: y(t), y2: y(t) }), svg("text", { class: "td-tok-ax", x: pad.l - 8, y: y(t) + 4, "text-anchor": "end" }, compact(t))]);
  const mid = Math.floor((days.length - 1) / 2);
  const xLabels = [0, mid, days.length - 1].map((i, k) => svg("text", { class: "td-tok-ax", x: x(i), y: H - 8, "text-anchor": ["start", "middle", "end"][k] }, short(days[i])));
  const lines = series.map((s, i) => {
    const other = s.modelId === "other";
    const color = split ? (other ? "var(--series-other)" : COLORS[i % COLORS.length]) : "var(--accent)";
    const points = s.values.map((v, d) => `${x(d).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
    const line = svg("polyline", { points, fill: "none", stroke: color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round", "stroke-dasharray": split ? DASHES[i % DASHES.length] : null });
    // Split lines are named at their right end, so the legend sits on the line itself.
    const label = split ? svg("text", { class: "td-tok-lab", x: x(days.length - 1) + 6, y: y(s.values.at(-1)) + 4, fill: color }, name(s.modelId).slice(0, 16)) : null;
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
