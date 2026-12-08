// usage.js – the Usage page: what you spent, on which models, and when.
// All numbers come from the usage log in lib/costs.js.
//
// The page shows everything at once: the summary, then the pie chart, the
// tables, your questions and the daily chart (owner's call, 2026-11-25: no
// "More data" button, just show the data).

import { planMeterText, roundtableWeekCount, PLAN_USAGE_PAGES } from "../lib/planLimits.js";
import { CLI_MODELS, planUsage } from "../lib/providers/index.js";
import { openExternal } from "../actions.js";
import { h, icon, render, renderKeepingFocus, kindChip, announce } from "./dom.js";
import { on, state } from "../state.js";
import { loadUsage, resetUsage, filterPeriod, summarize, perModel, perDay, formatUsd } from "../lib/costs.js";
import { findModel, modelLabel } from "../lib/providers/index.js";
import { formatCount, shortCount } from "../lib/format.js";
import { confirmDialog } from "./focus.js";
import { get } from "../lib/storage.js";
import { categoryStats } from "../lib/categories.js";
import { donutSlices } from "../lib/donut.js";
import { questionRows } from "../lib/questions.js";
import { CATEGORIES } from "../lib/categories.js";
import { REVIEWS } from "../lib/reviews.js";
import { openChat } from "./sidebar.js";
import { usageSummary } from "../lib/usageSummary.js";
import { usageToCsv, usageCsvFileName } from "../lib/usageExport.js";
import { saveTextFile } from "../actions.js";
import { saveSettings } from "../state.js";
import { answerRows, answersHeadline, speedAndSavingsStats, projectUsageStats } from "../lib/answerStats.js";
import { showMessage } from "./banner.js";

const PERIODS = [
  { id: "month", label: "This month" },
  { id: "30d", label: "Last 30 days" },
  { id: "all", label: "All time" },
];

let viewEl;
let period = "month";
let sortDescending = true; // per-model table, by cost
const donutMetric = "tokens"; // the pie chart shows tokens (owner request, 2026-11-26)
let questionType = ""; // "Your questions" filter ("" = all types)
let questionLimit = 25; // rows shown before "Show more"
let answersKind = ""; // "Answers by AI" filter: "" = everywhere, else a usage kind (chat, agent...)
let answersSort = "answers";
// Which dropdowns are open (kept in Settings). The two most useful start open.
const DEFAULT_OPEN = ["answers", "share"];

export function initUsage(container) {
  viewEl = container;
  on("costs", () => state.mode === "usage" && renderUsage());
  on("reviews", () => state.mode === "usage" && renderUsage());
}

/** "$0.43", or "$0.43 est." when part of it is an estimate. */
function money(usd, estimated) {
  return `${formatUsd(usd, { precise: true })}${estimated ? " est." : ""}`;
}

export async function renderUsage() {
  const all = await loadUsage();
  if (!all.length) {
    render(
      viewEl,
      h(
        "div",
        { class: "empty" },
        icon("chart"),
        h("h2", {}, "No usage yet."),
        h("p", {}, "Ask something and it will show up here."),
      ),
    );
    return;
  }

  const events = filterPeriod(all, period);
  const reviews = filterPeriod(await get("reviews", []), period);
  const details = events.length ? await moreData(events, reviews) : null;

  // renderKeepingFocus (not render): the page is rebuilt on every click, and
  // this puts keyboard focus back on the button that was just pressed.
  renderKeepingFocus(
    viewEl,
    h(
      "div",
      { class: "page page-wide" },
      h("h1", { class: "page-title" }, "Usage"),
      h("p", { class: "page-intro muted" }, "What Roundtable has used, counted on this PC only. Local models are always free."),
      h(
        "div",
        { class: "segmented page-center", role: "group", "aria-label": "Period" },
        PERIODS.map((p) =>
          h(
            "button",
            {
              type: "button",
              "aria-pressed": String(p.id === period),
              onclick: () => {
                period = p.id;
                renderUsage();
              },
            },
            p.label,
          ),
        ),
      ),
      events.length ? summaryStrip(usageSummary(events), summarize(events), events) : h("p", { class: "page-intro muted" }, "Nothing in this period."),
      plansSection(all),
      details ? h("div", { id: "usage-more", class: "usage-more" }, details) : null,
      h("div", { class: "usage-actions page-center" }, exportButton(), h("button", { type: "button", class: "btn", onclick: reset }, "Reset usage...")),
    ),
  );
}

/** Every headline number in one calm strip (no big boxes). */
function summaryStrip(s, t, events) {
  const spentLabel = { month: "Spent this month", "30d": "Spent, last 30 days", all: "Spent, all time" }[period];
  // `full` is the long form shown on hover, when the value is shortened (717k) or cut off (a long AI name).
  const cell = (value, label, full = value) => h("div", { class: "us-cell" }, h("span", { class: "us-value", title: full }, value), h("span", { class: "us-label" }, label));
  return h(
    "div",
    { class: "us-strip", role: "group", "aria-label": "Summary" },
    cell(money(s.totalUsd, s.estimated), spentLabel),
    cell(formatCount(s.questions), "Questions"),
    cell(formatCount(events.length), "AI calls"),
    cell(`${shortCount(t.inTok)} / ${shortCount(t.outTok)}`, "Tokens in / out", `${formatCount(t.inTok)} / ${formatCount(t.outTok)}`),
    cell(formatCount(t.freeLocal), "Free local answers"),
    s.questions ? cell(money(s.totalUsd / s.questions, s.estimated), "Avg cost / question", "Total spending divided by questions") : null,
    cell(
      t.questions ? shortCount((t.inTok + t.outTok) / t.questions) : "0",
      "Avg tokens / question",
      t.questions ? `${formatCount(t.inTok / t.questions)} in · ${formatCount(t.outTok / t.questions)} out` : "0",
    ),
    t.cacheCount ? cell(formatUsd(t.cacheSavedUsd, { precise: true }), `Answer cache saved (${t.cacheCount})`) : null,
    t.promptCacheSavedUsd > 0 ? cell(formatUsd(t.promptCacheSavedUsd, { precise: true }), `Prompt cache saved (${Math.round((100 * t.promptCacheTok) / Math.max(1, t.inTok))}%)`) : null,
    s.mostUsed ? cell(modelLabel(s.mostUsed.modelId), "Used most") : null,
  );
}

function exportButton() {
  return h("button", { type: "button", class: "btn", title: "Saves every usage record, from all time, as a spreadsheet file", onclick: exportCsv }, "Save all usage as CSV");
}

/** Every saved chat with its messages loaded (they're read just for this, then let go). */
async function loadChatsWithMessages() {
  const chats = [];
  for (const c of state.chats) chats.push({ ...c, messages: c.messages ?? (await get(`chat:${c.id}`, [])) });
  return chats;
}

/**
 * Save every usage record (all time, not just the period shown) as a .csv
 * file. The CSV text itself is built in lib/usageExport.js and lib/csv.js.
 */
async function exportCsv() {
  try {
    const events = await loadUsage();
    if (!events.length) {
      showMessage("There's no usage to save yet. Ask a question first, then try again.");
      return;
    }
    const csv = usageToCsv(events, await loadChatsWithMessages(), modelLabel);
    // "﻿" is an invisible marker (a "byte order mark") at the start of
    // the file. Excel needs it to show accented letters and dashes correctly.
    await saveTextFile(usageCsvFileName(), `﻿${csv}`);
  } catch (err) {
    console.error(err);
    showMessage("Couldn't save the usage file. Please try again.");
  }
}

/**
 * The detailed sections under the summary, each a dropdown (v1.0.3, owner request): closed, it
 * shows a one-line summary, so the page reads in a few seconds; open, the full chart or table.
 */
async function moreData(events, reviews) {
  const rows = perModel(events);
  if (!sortDescending) rows.reverse();
  const days = perDay(events, period);
  const questions = filterPeriod(questionRows(await loadChatsWithMessages()), period);
  const answers = answerRows(events, reviews, { kind: answersKind, sort: answersSort });
  const tokens = rows.reduce((t, r) => t + r.inTok + r.outTok, 0);
  const topTok = [...rows].sort((a, b) => b.inTok + b.outTok - (a.inTok + a.outTok))[0];
  const spend = rows.reduce((t, r) => t + r.costUsd, 0);
  const topSpend = [...rows].sort((a, b) => b.costUsd - a.costUsd)[0];
  const kinds = new Map();
  for (const e of events) kinds.set(e.kind ?? "chat", (kinds.get(e.kind ?? "chat") ?? 0) + 1);
  const topKind = [...kinds].sort((a, b) => b[1] - a[1])[0];
  const types = new Map();
  for (const q of questions) types.set(q.category, (types.get(q.category) ?? 0) + 1);
  const topType = [...types].sort((a, b) => b[1] - a[1])[0];
  const busiest = [...days].sort((a, b) => b.usd - a.usd)[0];
  const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0);
  const speedStats = speedAndSavingsStats(events);
  const projStats = projectUsageStats(events);
  const speedSum = [
    speedStats.typicalMs != null ? `typical reply ${(speedStats.typicalMs / 1000).toFixed(1)} s` : null,
    speedStats.answerCacheSavedUsd + speedStats.promptCacheSavedUsd > 0 ? `${formatUsd(speedStats.answerCacheSavedUsd + speedStats.promptCacheSavedUsd, { precise: true })} saved by caching` : null,
  ].filter(Boolean).join(" · ") || "Speed and cache metrics";
  const projSum = projStats.projects.length
    ? `${projStats.projects.length} ${projStats.projects.length === 1 ? "project" : "projects"} · ${projStats.reworkCalls} rework · ${formatUsd(projStats.totalProjectUsd, { precise: true })}`
    : "Starts tracking on your next project run";
  return [
    fold("answers", "Answers by AI", answersHeadline(answerRows(events, reviews), modelLabel), answersSection(answers)),
    fold("share", "Tokens by AI", topTok ? `${shortCount(tokens)} tokens · ${modelLabel(topTok.modelId)} ${pct(topTok.inTok + topTok.outTok, tokens)}%` : "", shareDonut(rows)),
    fold("models", "Cost and tokens by AI", topSpend?.costUsd ? `${formatUsd(spend, { precise: true })} · ${modelLabel(topSpend.modelId)} is ${pct(topSpend.costUsd, spend)}% of spend` : "Nothing spent", modelTable(rows)),
    fold("projects", "Projects & rework", projSum, projectsSection(projStats)),
    fold("speed", "Speed & savings", speedSum, speedSavingsSection(speedStats)),
    fold("questions", "Your questions", `${formatCount(questions.length)} ${questions.length === 1 ? "question" : "questions"}${topType ? ` · mostly "${topType[0]}"` : ""}`, questionsSection(events, reviews, questions)),
    fold("kinds", "Where the calls came from", topKind ? `${KIND_NAMES[topKind[0]] ?? topKind[0]} ${pct(topKind[1], events.length)}%` : "", kindTable(events)),
    fold("daily", "Spending per day", busiest?.usd ? `busiest: ${new Date(`${busiest.day}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })} (${money(busiest.usd, busiest.estimated)})` : "nothing spent yet", dailyChart(days)),
    fold("recent", "Recent calls", `newest ${Math.min(40, events.length)} of ${formatCount(events.length)}`, recentTable(events)),
  ];
}

/**
 * Wrap a section in a dropdown. Its own heading moves into the summary line (same id, so
 * the section's aria-labelledby still works), next to a one-line summary of what's inside.
 */
function fold(id, title, sum, section) {
  const saved = state.settings.usageOpen ?? {};
  let open = saved[id] ?? DEFAULT_OPEN.includes(id);
  const head = section.querySelector(":scope > h2.section-title");
  head?.remove();
  const details = h("details", { class: "us-fold", open: open ? true : null }, h("summary", {}, h("h2", { class: "section-title", id: head?.id ?? null }, title), sum ? h("span", { class: "us-sum" }, sum) : null), section);
  // A <details> made already open fires "toggle" once when drawn: only save a real change.
  details.addEventListener("toggle", () => {
    if (details.open === open) return;
    open = details.open;
    saveSettings((s) => ({ usageOpen: { ...(s.usageOpen ?? {}), [id]: open } }));
  });
  return details;
}

/** "Answers by AI": speed, length, cost per answer and how often you accepted its answers. */
function answersSection(rows) {
  const where = h("select", { class: "input", "aria-label": "Where the answers came from" }, [["", "Everywhere"], ["chat", "Chat"], ["agent", "Projects and Team"], ["compare", "Second opinions"], ["discussion", "Discussions"], ["schedule", "Schedules"]].map(([v, l]) => h("option", { value: v, selected: v === answersKind ? true : null }, l)));
  where.addEventListener("change", () => ((answersKind = where.value), renderUsage()));
  const sort = h("select", { class: "input", "aria-label": "Sort the AIs" }, [["answers", "Sort: most answers"], ["cost", "Sort: cheapest per answer"], ["speed", "Sort: fastest"], ["approval", "Sort: most accepted"]].map(([v, l]) => h("option", { value: v, selected: v === answersSort ? true : null }, l)));
  sort.addEventListener("change", () => ((answersSort = sort.value), renderUsage()));
  const maxCost = Math.max(...rows.map((r) => r.costPer), 0);
  const plan = (id) => Boolean(findModel(id)?.subscription);
  return h(
    "section",
    { "aria-labelledby": "usage-answers" },
    h("h2", { id: "usage-answers", class: "section-title" }, "Answers by AI"),
    h("div", { class: "us-filters" }, where, sort),
    rows.length
      ? h(
          "div",
          { class: "us-scroll" },
          h(
            "table",
            { class: "price-table usage-table" },
            h("thead", {}, h("tr", {}, ["AI", "Answers", "Avg speed", "Avg length", "Cost / answer", "Accepted"].map((t) => h("th", { scope: "col" }, t)))),
            h(
              "tbody",
              {},
              rows.map((r) =>
                h(
                  "tr",
                  {},
                  h("td", {}, modelLabel(r.modelId)),
                  h("td", {}, formatCount(r.answers)),
                  h("td", {}, r.avgMs === null ? "–" : `${(r.avgMs / 1000).toFixed(1)} s`),
                  h("td", {}, `${shortCount(r.avgOut)} tokens`),
                  h("td", {}, plan(r.modelId) ? "Your plan" : r.costPer ? h("span", { class: "us-costcell" }, h("span", { class: "bar", "aria-hidden": "true" }, h("span", { style: `width:${maxCost ? Math.round((r.costPer / maxCost) * 100) : 0}%` })), `$${r.costPer < 0.1 ? r.costPer.toFixed(3) : r.costPer.toFixed(2)}`) : findModel(r.modelId)?.kind === "local" || r.modelId?.startsWith("ollama:") ? "Free" : "Price unknown"),
                  h("td", { title: r.reviewed ? `${r.reviewed} ${r.reviewed === 1 ? "review" : "reviews"} (Accept = 100, Rework = 50, Reject = 0)` : "No reviews yet: use Accept / Rework / Reject under an answer" }, r.approval === null ? "–" : `${r.approval}%`),
                ),
              ),
            ),
          ),
        )
      : h("p", { class: "muted" }, "No answers from there in this period."),
    h("p", { class: "faint" }, 'Speed is saved from version 1.0.3 on, so older answers show "–". "Accepted" comes from your Accept / Rework / Reject reviews under answers.'),
  );
}

/** Projects & rework: cost per project, retries (round > 1), and spend by seat. */
function projectsSection(ps) {
  const seatLabel = { lead: "Lead", builder: "Builder", reviewer: "Reviewer", researcher: "Researcher", coach: "Failure Coach", other: "Other" };
  return h(
    "section",
    { "aria-labelledby": "usage-projects" },
    h("h2", { id: "usage-projects", class: "section-title" }, "Projects & rework"),
    ps.projects.length
      ? [
          h(
            "div",
            { class: "us-scroll" },
            h(
              "table",
              { class: "price-table usage-table" },
              h("thead", {}, h("tr", {}, ["Project", "Calls", "Rework rounds", "Rework cost", "Total cost"].map((t) => h("th", { scope: "col" }, t)))),
              h(
                "tbody",
                {},
                ps.projects.map((p) =>
                  h(
                    "tr",
                    {},
                    h("td", {}, p.projectId),
                    h("td", {}, formatCount(p.calls)),
                    h("td", {}, formatCount(p.reworkCalls)),
                    h("td", {}, p.reworkUsd ? formatUsd(p.reworkUsd, { precise: true }) : "$0.00"),
                    h("td", {}, p.costUsd ? formatUsd(p.costUsd, { precise: true }) : "Free"),
                  ),
                ),
              ),
            ),
          ),
          ps.seats.length
            ? h(
                "div",
                { class: "us-scroll", style: "margin-top:12px" },
                h(
                  "table",
                  { class: "price-table usage-table" },
                  h("thead", {}, h("tr", {}, ["Seat", "Calls", "Rework rounds", "Cost"].map((t) => h("th", { scope: "col" }, t)))),
                  h(
                    "tbody",
                    {},
                    ps.seats.map((s) =>
                      h(
                        "tr",
                        {},
                        h("td", {}, seatLabel[s.seat] ?? s.seat),
                        h("td", {}, formatCount(s.calls)),
                        h("td", {}, formatCount(s.reworkCalls)),
                        h("td", {}, s.costUsd ? formatUsd(s.costUsd, { precise: true }) : "Free"),
                      ),
                    ),
                  ),
                ),
              )
            : null,
        ]
      : h("p", { class: "muted" }, "Per-project and per-seat tracking starts with your next project run."),
    ps.untaggedAgentCalls ? h("p", { class: "faint" }, `${formatCount(ps.untaggedAgentCalls)} Team chat or older project calls aren't tied to a project folder.`) : null,
  );
}

/** Speed & savings: plain-English Typical (median) vs Slowest 10% (90%) speed/cost, plus caching. */
function speedSavingsSection(ss) {
  const fmtSec = (ms) => (ms == null ? "–" : `${(ms / 1000).toFixed(1)} s`);
  const fmtCost = (usd) => (usd == null ? "–" : formatUsd(usd, { precise: true }));
  const rows = [
    ["Typical reply speed", fmtSec(ss.typicalMs), "Half of replies finish faster than this (P50)"],
    ["Slowest 10% speed", ss.p90Ms == null ? "Needs 3+ timed replies" : fmtSec(ss.p90Ms), "9 in 10 replies finish faster than this (P90)"],
    ["Typical paid call", fmtCost(ss.typicalCostUsd), "Half of paid calls cost less than this (P50)"],
    ["High-end paid call (90%)", ss.p90CostUsd == null ? "Needs 3+ paid calls" : fmtCost(ss.p90CostUsd), "9 in 10 paid calls cost less than this (P90)"],
    ["Prompt cache share", `${ss.promptCachePct}% (${formatUsd(ss.promptCacheSavedUsd, { precise: true })} saved)`, "Share of input tokens reused from provider prompt caches"],
    ["Answer cache hits", `${formatCount(ss.answerCacheHits)} (${formatUsd(ss.answerCacheSavedUsd, { precise: true })} saved)`, "Repeated questions answered locally for $0"],
    ["Estimated cost calls", `${ss.estimatedPct}%`, "Calls priced from estimates rather than exact billed token counts"],
  ];
  return h(
    "section",
    { "aria-labelledby": "usage-speed" },
    h("h2", { id: "usage-speed", class: "section-title" }, "Speed & savings"),
    h(
      "div",
      { class: "us-scroll" },
      h(
        "table",
        { class: "price-table usage-table" },
        h("thead", {}, h("tr", {}, [h("th", { scope: "col" }, "Metric"), h("th", { scope: "col" }, "Value")])),
        h("tbody", {}, rows.map(([label, val, tip]) => h("tr", { title: tip }, h("td", {}, label), h("td", {}, val)))),
      ),
    ),
  );
}

// ---------- Pie chart: which AI used the most ----------
const NS = "http://www.w3.org/2000/svg";
function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  el.append(...children);
  return el;
}

const METRICS = [
  { id: "tokens", label: "Tokens", value: (r) => r.inTok + r.outTok, format: (v) => `${formatCount(v)} tokens` },
  { id: "answers", label: "Answers", value: (r) => r.answers, format: (v) => `${formatCount(v)} ${v === 1 ? "answer" : "answers"}` },
  { id: "cost", label: "Cost", value: (r) => r.costUsd, format: (v) => formatUsd(v, { precise: true }) },
];

/**
 * A donut with a legend (name, value, %). Up to 5 AIs get their own color;
 * the rest are grouped as "Other". Colors follow the AI (ordered by tokens),
 * so switching Tokens / Answers / Cost never repaints them.
 * Hover a slice or a legend row to highlight it; a hidden table has the same numbers.
 */
function shareDonut(rows) {
  const metric = METRICS.find((m) => m.id === donutMetric);
  const colorOrder = [...rows].sort((a, b) => b.inTok + b.outTok - (a.inTok + a.outTok)).map((r) => r.modelId);
  const slices = donutSlices(rows, metric.value, colorOrder);
  const total = slices.reduce((s, x) => s + x.value, 0);


  const head = h("h2", { id: "usage-share", class: "section-title" }, "Tokens by AI");
  if (!total) {
    return h("section", { "aria-labelledby": "usage-share" }, head, h("p", { class: "muted" }, metric.id === "cost" ? "Nothing spent in this period. Local AIs and your plan are free here." : "Nothing to show yet."));
  }

  const r = 70;
  const C = 2 * Math.PI * r;
  const gap = slices.length > 1 ? 2.5 : 0; // a thin gap between slices
  const caption = h("p", { class: "donut-caption", "aria-live": "polite" }, "Point at a slice to see its numbers.");
  const legendRows = [];
  const segs = [];
  let start = 0;
  slices.forEach((s, i) => {
    const len = (s.value / total) * C;
    const seg = svg("circle", {
      class: "seg",
      cx: 100,
      cy: 100,
      r,
      stroke: `var(${s.color})`,
      "stroke-dasharray": `${Math.max(0, len - gap)} ${C}`,
      "stroke-dashoffset": -start,
    });
    seg.append(svg("title", {}, `${s.label}: ${metric.format(s.value)} (${s.pct}%)`));
    seg.addEventListener("mouseenter", () => hot(i));
    seg.addEventListener("mouseleave", () => hot(-1));
    segs.push(seg);
    start += len;
    const li = h(
      "li",
      { tabindex: "0", title: `${s.label}: ${metric.format(s.value)}`, onmouseenter: () => hot(i), onmouseleave: () => hot(-1), onfocus: () => hot(i), onblur: () => hot(-1) },
      h("span", { class: "swatch", style: `background:var(${s.color})`, "aria-hidden": "true" }),
      h("span", { title: s.label }, s.label),
      h("span", { class: "faint" }, metric.id === "tokens" ? `${shortCount(s.value)} tokens` : metric.format(s.value)),
      h("span", {}, `${s.pct}%`),
    );
    legendRows.push(li);
  });
  function hot(i) {
    segs.forEach((g, j) => g.classList.toggle("hot", j === i));
    legendRows.forEach((li, j) => li.classList.toggle("hot", j === i));
    caption.textContent = i >= 0 ? `${slices[i].label}: ${metric.format(slices[i].value)} (${slices[i].pct}%)` : "Point at a slice to see its numbers.";
  }
  const totalText = metric.id === "cost" ? formatUsd(total, { precise: true }) : shortCount(total); // 717k fits inside the ring
  const chart = svg(
    "svg",
    { class: "donut", viewBox: "0 0 200 200", role: "img", "aria-label": `Share of ${metric.label.toLowerCase()} by AI. Total ${totalText}.` },
    svg("g", { transform: "rotate(-90 100 100)" }, ...segs),
    svg("text", { x: 100, y: 98, "text-anchor": "middle", class: "donut-total" }, totalText),
    svg("text", { x: 100, y: 118, "text-anchor": "middle", class: "donut-sub" }, `total ${metric.label.toLowerCase()}`),
  );
  return h(
    "section",
    { "aria-labelledby": "usage-share" },
    head,
    h("div", { class: "donut-wrap" }, chart, h("ul", { class: "donut-legend", "aria-label": "Legend" }, legendRows)),
    caption,
    h(
      "table",
      { class: "visually-hidden" },
      h("caption", {}, `Share of ${metric.label.toLowerCase()} by AI`),
      h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "AI"), h("th", { scope: "col" }, metric.label), h("th", { scope: "col" }, "Share"))),
      h("tbody", {}, slices.map((s) => h("tr", {}, h("td", {}, s.label), h("td", {}, metric.format(s.value)), h("td", {}, `${s.pct}%`)))),
    ),
  );
}

/**
 * "Your questions": one section with the totals per question type on top and
 * the list of questions underneath. (These used to be two separate sections,
 * "By question type" and "Your questions".)
 */
function questionsSection(events, reviews, questions) {
  return h(
    "section",
    { "aria-labelledby": "usage-questions" },
    h("h2", { id: "usage-questions", class: "section-title" }, "Your questions"),
    h(
      "p",
      { class: "muted", style: "margin-top:0" },
      "Each question is sorted into a type on this PC. First the totals for each type, then every question with the AIs that answered. Click a question to open its chat; click the type under a question in a chat to fix a wrong guess.",
    ),
    categoryTable(events, reviews),
    questionList(questions),
  );
}

/** Per question type: how many questions and which AI answers most. (Rankings were removed in the rework.) */
function categoryTable(events, reviews) {
  const rows = categoryStats(events, reviews);
  return h(
    "div",
    { class: "usage-block" },
    rows.length
      ? h(
          "table",
          { class: "price-table usage-table" },
          h("caption", { class: "usage-caption" }, "By question type"),
          h("thead", {}, h("tr", {}, ["Question type", "Questions", "Used most"].map((t) => h("th", { scope: "col" }, t)))),
          h(
            "tbody",
            {},
            rows.map((c) =>
              h(
                "tr",
                {},
                h("td", {}, c.category),
                h("td", {}, formatCount(c.questions)),
                h("td", {}, c.mostUsed ? modelLabel(c.mostUsed) : "–"),
              ),
            ),
          ),
        )
      : h("p", { class: "muted" }, "Question types start showing after your next questions."),
  );
}

/** Every question in the period with its type, the AIs that answered, and your reviews. */
function questionList(questions) {
  const shown = questionType ? questions.filter((q) => q.category === questionType) : questions;
  const typeSelect = h(
    "select",
    { class: "input", "aria-label": "Show question type", style: "max-width:220px" },
    h("option", { value: "" }, `All types (${questions.length})`),
    CATEGORIES.map((c) => {
      const n = questions.filter((q) => q.category === c).length;
      return n ? h("option", { value: c, selected: c === questionType }, `${c} (${n})`) : null;
    }),
  );
  typeSelect.addEventListener("change", () => {
    questionType = typeSelect.value;
    questionLimit = 25;
    renderUsage();
  });
  const reviewWord = (r) => (r ? REVIEWS.find((x) => x.id === r)?.label : null);
  return h(
    "div",
    { class: "usage-block" },
    h("div", { class: "row-actions", style: "justify-content:space-between" }, h("h3", { class: "usage-subtitle" }, "Each question"), typeSelect),
    shown.length
      ? h("div", { class: "us-scroll" }, h(
          "table",
          { class: "price-table usage-table question-table" },
          h("thead", {}, h("tr", {}, ["When", "Question", "Type", "Answered by (your review)"].map((t) => h("th", { scope: "col" }, t)))),
          h(
            "tbody",
            {},
            shown.slice(0, questionLimit).map((q) =>
              h(
                "tr",
                {},
                h("td", { class: "faint" }, new Date(q.at).toLocaleDateString(undefined, { month: "short", day: "numeric" })),
                h("td", {}, h("button", { type: "button", class: "btn-text q-text", title: q.text, onclick: () => openChat(q.chatId) }, q.text.length > 120 ? `${q.text.slice(0, 119)}…` : q.text)),
                h("td", {}, h("span", { class: "chip", title: q.guessed ? "Guessed now (asked before types existed)" : null }, q.category)),
                h(
                  "td",
                  {},
                  q.answers.length
                    ? q.answers.map((a, i) => [i ? ", " : "", modelLabel(a.modelId), reviewWord(a.review) ? ` (${reviewWord(a.review)})` : ""])
                    : h("span", { class: "faint" }, "No answer"),
                ),
              ),
            ),
          ),
        ))
      : h("p", { class: "muted" }, "No questions in this period."),
    shown.length > questionLimit
      ? h("div", { class: "page-center" }, h("button", { type: "button", class: "btn", onclick: () => ((questionLimit += 25), renderUsage()) }, `Show more (${shown.length - questionLimit} left)`))
      : null,
  );
}

function modelTable(rows) {
  const sortBtn = h(
    "button",
    {
      type: "button",
      class: "btn-text",
      onclick: () => {
        sortDescending = !sortDescending;
        renderUsage();
        announce(sortDescending ? "Sorted by cost, highest first" : "Sorted by cost, lowest first");
      },
    },
    "Cost ",
    sortDescending ? "↓" : "↑",
  );
  return h(
    "section",
    { "aria-labelledby": "usage-models" },
    h("h2", { id: "usage-models", class: "section-title" }, "Cost and tokens by AI"),
    h("div", { class: "us-scroll" }, h(
      "table",
      { class: "price-table usage-table" },
      h(
        "thead",
        {},
        h(
          "tr",
          {},
          h("th", { scope: "col" }, "Model"),
          h("th", { scope: "col" }, "Answers"),
          h("th", { scope: "col" }, "Tokens in"),
          h("th", { scope: "col" }, "Tokens out"),
          h("th", { scope: "col", "aria-sort": sortDescending ? "descending" : "ascending" }, sortBtn),
          h("th", { scope: "col", title: "Cost divided by answers: which AI is cheap for what it gives" }, "Avg cost / answer"),
          h("th", { scope: "col" }, "Avg tokens / answer"),
          h("th", { scope: "col" }, "Share of spend"),
        ),
      ),
      h(
        "tbody",
        {},
        rows.map((r) => {
          const model = findModel(r.modelId);
          const pct = Math.round(r.share * 100);
          return h(
            "tr",
            {},
            h("td", {}, modelLabel(r.modelId), " ", model ? kindChip(model.kind) : null),
            h("td", {}, formatCount(r.answers)),
            h("td", {}, formatCount(r.inTok)),
            h("td", {}, formatCount(r.outTok)),
            h("td", {}, r.costUsd ? money(r.costUsd, r.estimated) : findModel(r.modelId)?.subscription ? "Your plan" : findModel(r.modelId)?.kind === "local" || r.modelId?.startsWith("ollama:") ? "Free" : "Price unknown"),
            h("td", {}, r.costUsd && r.answers ? formatUsd(r.costUsd / r.answers, { precise: true }) : "–"),
            h("td", { title: r.answers ? `${formatCount(r.inTok / r.answers)} in / ${formatCount(r.outTok / r.answers)} out` : null }, r.answers ? shortCount((r.inTok + r.outTok) / r.answers) : "–"),
            h("td", {}, h("div", { class: "share" }, h("div", { class: "bar", "aria-hidden": "true" }, h("span", { style: `width:${pct}%` })), `${pct}%`)),
          );
        }),
      ),
    )),
  );
}

/** Plain names for where a call came from. */
const KIND_NAMES = { chat: "Chat", compare: "Second opinions (compare)", blind: "Blind test (old)", judge: "Combine / judge", manager: "Team: manager", reviewer: "Team: plan check", agent: "Projects and Team", discussion: "Discussion", schedule: "Schedules" };

/** Calls, tokens and cost per kind of use (chat, Workspace, compare...). */
function kindTable(events) {
  const by = new Map();
  for (const e of events) {
    const k = e.kind ?? "chat";
    const r = by.get(k) ?? { kind: k, calls: 0, inTok: 0, outTok: 0, cost: 0 };
    r.calls++;
    r.inTok += e.inTok ?? 0;
    r.outTok += e.outTok ?? 0;
    r.cost += e.costUsd ?? 0;
    by.set(k, r);
  }
  const rows = [...by.values()].sort((a, b) => b.calls - a.calls);
  return h(
    "section",
    { "aria-labelledby": "usage-kinds" },
    h("h2", { id: "usage-kinds", class: "section-title" }, "Where the calls came from"),
    h("div", { class: "us-scroll" }, h("table", { class: "price-table usage-table" }, h("thead", {}, h("tr", {}, ["Use", "Calls", "Tokens in", "Tokens out", "Cost"].map((c) => h("th", { scope: "col" }, c)))), h("tbody", {}, rows.map((r) => h("tr", {}, h("td", {}, KIND_NAMES[r.kind] ?? r.kind), h("td", {}, formatCount(r.calls)), h("td", {}, formatCount(r.inTok)), h("td", {}, formatCount(r.outTok)), h("td", {}, r.cost ? formatUsd(r.cost, { precise: true }) : "Free")))))),
  );
}

/** The newest usage records, as they're saved (the full list is in the CSV export). */
function recentTable(events) {
  const rows = [...events].reverse().slice(0, 40);
  const when = (iso) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return h(
    "section",
    { "aria-labelledby": "usage-recent" },
    h("h2", { id: "usage-recent", class: "section-title" }, "Recent calls"),
    h("p", { class: "muted" }, `The newest ${rows.length} of ${formatCount(events.length)} in this period. "Save all usage as CSV" below has every record.`),
    h(
      "div",
      { class: "us-scroll" },
      h(
        "table",
        { class: "price-table usage-table" },
        h("thead", {}, h("tr", {}, ["When", "AI", "Use", "Category", "Tokens in", "Tokens out", "Cost", "Notes"].map((c) => h("th", { scope: "col" }, c)))),
        h(
          "tbody",
          {},
          rows.map((e) =>
            h(
              "tr",
              {},
              h("td", {}, when(e.at)),
              h("td", {}, modelLabel(e.servedBy ?? e.modelId)),
              h("td", {}, KIND_NAMES[e.kind] ?? e.kind ?? "Chat"),
              h("td", {}, e.category ?? ""),
              h("td", {}, formatCount(e.inTok ?? 0)),
              h("td", {}, formatCount(e.outTok ?? 0)),
              h("td", {}, e.costUsd ? money(e.costUsd, e.estimated) : e.priceUnknown ? "Price unknown" : "Free"),
              h("td", { class: "faint" }, [e.cached ? "from the answer cache" : "", e.estimated ? "estimated" : ""].filter(Boolean).join(", ")),
            ),
          ),
        ),
      ),
    ),
  );
}

/**
 * Daily spend as simple bars. Mouse over a bar, or focus the chart and use
 * the Left/Right arrow keys, to see that day's value. A hidden table gives
 * screen-reader users the same numbers.
 */
function dailyChart(days) {
  const max = Math.max(...days.map((d) => d.usd), 0);
  const label = (d) => `${new Date(`${d.day}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}: ${money(d.usd, d.estimated)}`;
  let selected = days.length - 1;
  const caption = h("p", { class: "chart-caption", "aria-live": "polite" }, days.length ? label(days[selected]) : "");

  const bars = days.map((d, i) =>
    h("div", {
      class: "chart-bar",
      title: label(d),
      style: `height:${max > 0 ? Math.max(2, Math.round((d.usd / max) * 100)) : 2}%`,
      onmouseenter: () => select(i),
    }),
  );
  function select(i) {
    selected = i;
    bars.forEach((b, j) => b.classList.toggle("selected", j === i));
    caption.textContent = label(days[i]);
  }
  const chart = h("div", { class: "chart", tabindex: "0", role: "group", "aria-label": "Daily spend chart. Use the left and right arrow keys to read each day." }, bars);
  chart.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft" && selected > 0) select(selected - 1);
    else if (e.key === "ArrowRight" && selected < days.length - 1) select(selected + 1);
    else return;
    e.preventDefault();
  });
  if (days.length) select(selected);

  return h(
    "section",
    { "aria-labelledby": "usage-daily" },
    h("h2", { id: "usage-daily", class: "section-title" }, "Spend per day"),
    chart,
    caption,
    h(
      "table",
      { class: "visually-hidden" },
      h("caption", {}, "Spend per day"),
      h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Day"), h("th", { scope: "col" }, "Spent"))),
      h("tbody", {}, days.map((d) => h("tr", {}, h("td", {}, d.day), h("td", {}, money(d.usd, d.estimated))))),
    ),
  );
}

async function reset() {
  const ok = await confirmDialog({
    title: "Reset usage?",
    message: "This deletes the usage history on this PC (totals, per-model numbers and the daily chart). Chats and keys aren't affected. Your bills with Anthropic or DeepSeek don't change.",
    confirmLabel: "Reset usage",
    danger: true,
  });
  if (!ok) return;
  await resetUsage();
  renderUsage();
  announce("Usage reset");
}

/**
 * "Your plans": for each subscription app that's turned on, the limit meter when
 * the app reported one, otherwise a plain "not available" note and a link, plus
 * Roundtable's own count for the last 7 days. Never sends anything to check.
 */
function plansSection(allEvents) {
  const on = state.settings.subscriptions ?? {};
  const found = state.cliFound ?? [];
  const plans = CLI_MODELS.filter((m) => on[m.tool] && found.includes(m.tool));
  if (!plans.length) return null;
  return h(
    "section",
    { class: "plans", "aria-labelledby": "usage-plans" },
    h("h2", { id: "usage-plans", class: "section-title" }, "Your plans"),
    plans.map((m) => {
      const meter = planMeterText(planUsage[m.tool]);
      const week = roundtableWeekCount(allEvents, m.tool);
      const page = PLAN_USAGE_PAGES[m.tool];
      return h(
        "div",
        { class: "plan-row" },
        h("strong", {}, `${m.service} (${m.plan})`),
        meter
          ? h("p", {}, meter, h("span", { class: "faint" }, ` · reported by ${m.app} after your last answer`))
          : h("p", { class: "muted" }, `Plan limits: not available from ${m.app} yet.`),
        h(
          "p",
          { class: "faint" },
          `Sent from Roundtable only, last 7 days: ${week.questions} ${week.questions === 1 ? "question" : "questions"}, about ${week.tokens.toLocaleString("en-US")} tokens.`,
        ),
        page ? h("button", { type: "button", class: "btn-text", onclick: () => openExternal(page) }, `Check on ${m.service}'s website`) : h("p", { class: "faint" }, `Check your usage on ${m.service}'s website.`),
      );
    }),
  );
}
