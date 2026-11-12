// usage.js – the Usage page: what you spent, on which models, and when.
// All numbers come from the usage log in lib/costs.js.
//
// The page opens with a short summary (four numbers). Everything else (the
// pie chart, the tables, your questions, the daily chart) sits behind the
// "More data" button, so the page stays simple until you ask for more.

import { planMeterText, roundtableWeekCount, PLAN_USAGE_PAGES } from "../lib/planLimits.js";
import { CLI_MODELS, planUsage } from "../lib/providers/index.js";
import { openExternal } from "../actions.js";
import { h, icon, render, renderKeepingFocus, kindChip, announce } from "./dom.js";
import { on, state } from "../state.js";
import { loadUsage, resetUsage, filterPeriod, summarize, perModel, perDay, formatUsd } from "../lib/costs.js";
import { findModel, modelLabel } from "../lib/providers/index.js";
import { formatCount } from "../lib/format.js";
import { confirmDialog } from "./focus.js";
import { get } from "../lib/storage.js";
import { reviewsByModel, approvalScore } from "../lib/reviews.js";
import { categoryStats } from "../lib/categories.js";
import { donutSlices } from "../lib/donut.js";
import { questionRows } from "../lib/questions.js";
import { CATEGORIES } from "../lib/categories.js";
import { REVIEWS } from "../lib/reviews.js";
import { openChat } from "./sidebar.js";
import { usageSummary } from "../lib/usageSummary.js";
import { usageToCsv, usageCsvFileName } from "../lib/usageExport.js";
import { saveTextFile } from "../actions.js";
import { showMessage } from "./banner.js";

const PERIODS = [
  { id: "month", label: "This month" },
  { id: "30d", label: "Last 30 days" },
  { id: "all", label: "All time" },
];

let viewEl;
let period = "month";
let sortDescending = true; // per-model table, by cost
let donutMetric = "tokens"; // the pie chart: "tokens" | "answers" | "cost"
let questionType = ""; // "Your questions" filter ("" = all types)
let questionLimit = 25; // rows shown before "Show more"
let showMore = false; // is "More data" open? Closed at first; remembered while the app is running.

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
  // The detailed sections are only built while "More data" is open, so the
  // default page stays quick on a slow PC (no chats are read for it).
  const details = showMore && events.length ? await moreData(events, reviews) : null;

  // renderKeepingFocus (not render): the page is rebuilt on every click, and
  // this puts keyboard focus back on the button that was just pressed.
  renderKeepingFocus(
    viewEl,
    h(
      "div",
      { class: "page" },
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
      events.length ? summaryTiles(usageSummary(events, reviews)) : h("p", { class: "page-intro muted" }, "Nothing in this period."),
      plansSection(all),
      h("div", { class: "usage-actions page-center" }, events.length ? moreButton() : null, exportButton()),
      details ? h("div", { id: "usage-more", class: "usage-more" }, details) : null,
      h(
        "div",
        { class: "page-center" },
        h("button", { type: "button", class: "btn", onclick: reset }, "Reset usage..."),
      ),
    ),
  );
}

/** One big number (or name) with a muted label underneath. */
function tile(value, label) {
  return h("div", { class: "tile" }, h("div", { class: "tile-value" }, value), h("div", { class: "tile-label" }, label));
}

/** The short summary: spent, questions asked, the AI used most and the AI rated best. */
function summaryTiles(s) {
  const spentLabel = { month: "Spent this month", "30d": "Spent in the last 30 days", all: "Spent, all time" }[period];
  return h(
    "div",
    { class: "tiles usage-summary" },
    tile(money(s.totalUsd, s.estimated), spentLabel),
    tile(formatCount(s.questions), "Questions asked"),
    s.mostUsed
      ? tile(modelLabel(s.mostUsed.modelId), `Used most (${formatCount(s.mostUsed.answers)} ${s.mostUsed.answers === 1 ? "answer" : "answers"})`)
      : tile("None yet", "Used most"),
    s.bestRated
      ? tile(modelLabel(s.bestRated.modelId), `Rated best (${s.bestRated.score}% approval, ${s.bestRated.total} reviews)`)
      : tile("Not rated yet", "Rated best: review a few answers to find out"),
  );
}

/**
 * The "More data" button. It opens and closes the detailed sections.
 * NEW CONCEPT – aria-expanded tells screen-reader users whether the part a
 * button controls is open ("true") or closed ("false"). The button's words
 * stay the same; only that state (and the little arrow) changes.
 */
function moreButton() {
  return h(
    "button",
    {
      type: "button",
      class: "btn usage-more-btn",
      "aria-expanded": String(showMore),
      "aria-controls": "usage-more",
      onclick: () => {
        showMore = !showMore;
        renderUsage();
      },
    },
    "More data",
    icon("chevron"),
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

/** Everything behind "More data": the extra numbers, charts and full tables. */
async function moreData(events, reviews) {
  const totals = summarize(events);
  const rows = perModel(events);
  if (!sortDescending) rows.reverse();
  const days = perDay(events, period);
  const questions = filterPeriod(questionRows(await loadChatsWithMessages()), period);
  return [
    moreTiles(totals, reviews),
    shareDonut(rows),
    highlights(rows, reviews, events),
    modelTable(rows),
    reviewTable(reviews),
    questionsSection(events, reviews, questions),
    dailyChart(days),
  ];
}

/** The rest of the numbers (the summary at the top already has spend and questions). */
function moreTiles(t, reviews) {
  return h(
    "div",
    { class: "tiles" },
    tile(`${formatCount(t.inTok)} / ${formatCount(t.outTok)}`, "Tokens (in / out)"),
    t.cacheCount ? tile(`${formatUsd(t.cacheSavedUsd, { precise: true })} · ${t.cacheCount}`, "Saved by answer cache") : null,
    tile(formatCount(t.freeLocal), "Free local answers"),
    tile(t.questions ? formatCount(Math.round((t.inTok + t.outTok) / t.questions)) : "0", "Average tokens per question"),
    tile(approvalScore(reviews) === null ? "No reviews" : `${approvalScore(reviews)}%`, `Approval (${formatCount(reviews.length)} reviewed)`),
  );
}

/** A few plain-English takeaways, like AI Hub's Highlights list. */
function highlights(rows, reviews, events) {
  const lines = [];
  const most = [...rows].sort((a, b) => b.answers - a.answers)[0];
  if (most) lines.push(`You use ${modelLabel(most.modelId)} most (${formatCount(most.answers)} answers).`);
  const byReview = reviewsByModel(reviews).filter((r) => r.total >= 2);
  if (byReview.length) lines.push(`Highest approval: ${modelLabel(byReview[0].modelId)} (${byReview[0].score}% over ${byReview[0].total} reviews).`);
  if (byReview.length > 1) {
    const low = byReview[byReview.length - 1];
    lines.push(`Lowest approval: ${modelLabel(low.modelId)} (${low.score}%).`);
  }
  const reworks = reviews.filter((r) => r.review === "rework").length;
  if (reworks) lines.push(`${formatCount(reworks)} ${reworks === 1 ? "answer was" : "answers were"} sent back for rework.`);
  for (const c of categoryStats(events, reviews).filter((c) => c.best && c.best.total >= 2).slice(0, 3)) {
    lines.push(`For ${c.category} questions, ${modelLabel(c.best.modelId)} gets approved most (${c.best.score}%).`);
  }
  if (!reviews.length) lines.push("Tip: review answers with Accept, Accept w/ rework or Reject to see which AI suits you best.");
  return h("section", { "aria-labelledby": "usage-highlights" }, h("h2", { id: "usage-highlights", class: "section-title" }, "Highlights"), h("ul", { class: "highlights" }, lines.map((l) => h("li", {}, l))));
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

  const switcher = h(
    "div",
    { class: "segmented", role: "group", "aria-label": "Show share of" },
    METRICS.map((m) =>
      h("button", { type: "button", "aria-pressed": String(m.id === donutMetric), onclick: () => ((donutMetric = m.id), renderUsage()) }, m.label),
    ),
  );
  const head = h("div", { class: "row-actions", style: "justify-content:space-between" }, h("h2", { id: "usage-share", class: "section-title", style: "margin:0" }, "Share by AI"), switcher);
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
      { tabindex: "0", onmouseenter: () => hot(i), onmouseleave: () => hot(-1), onfocus: () => hot(i), onblur: () => hot(-1) },
      h("span", { class: "swatch", style: `background:var(${s.color})`, "aria-hidden": "true" }),
      h("span", {}, s.label),
      h("span", { class: "faint" }, metric.format(s.value)),
      h("span", {}, `${s.pct}%`),
    );
    legendRows.push(li);
  });
  function hot(i) {
    segs.forEach((g, j) => g.classList.toggle("hot", j === i));
    legendRows.forEach((li, j) => li.classList.toggle("hot", j === i));
    caption.textContent = i >= 0 ? `${slices[i].label}: ${metric.format(slices[i].value)} (${slices[i].pct}%)` : "Point at a slice to see its numbers.";
  }
  const totalText = metric.id === "cost" ? formatUsd(total, { precise: true }) : formatCount(total);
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
      "Each question is sorted into a type on this PC. First the totals for each type, then every question with the AIs that answered and how you reviewed them. Click a question to open its chat; click the type under a question in a chat to fix a wrong guess.",
    ),
    categoryTable(events, reviews),
    questionList(questions),
  );
}

/** Per question type: how many questions, which AI answers most, which is approved most. */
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
          h("thead", {}, h("tr", {}, ["Question type", "Questions", "Used most", "Approved most"].map((t) => h("th", { scope: "col" }, t)))),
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
                h("td", {}, c.best ? `${modelLabel(c.best.modelId)} (${c.best.score}%, ${c.best.total} ${c.best.total === 1 ? "review" : "reviews"})` : "No reviews yet"),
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
      ? h(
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
        )
      : h("p", { class: "muted" }, "No questions in this period."),
    shown.length > questionLimit
      ? h("div", { class: "page-center" }, h("button", { type: "button", class: "btn", onclick: () => ((questionLimit += 25), renderUsage()) }, `Show more (${shown.length - questionLimit} left)`))
      : null,
  );
}

/** Accept / rework / reject per AI, best approval first. */
function reviewTable(reviews) {
  const rows = reviewsByModel(reviews);
  return h(
    "section",
    { "aria-labelledby": "usage-reviews" },
    h("h2", { id: "usage-reviews", class: "section-title" }, "Reviews by AI"),
    rows.length
      ? h(
          "table",
          { class: "price-table usage-table" },
          h(
            "thead",
            {},
            h(
              "tr",
              {},
              ["AI", "Accept", "Accept w/ rework", "Reject", "Approval"].map((t) => h("th", { scope: "col" }, t)),
            ),
          ),
          h(
            "tbody",
            {},
            rows.map((r) =>
              h(
                "tr",
                {},
                h("td", {}, modelLabel(r.modelId)),
                h("td", {}, formatCount(r.accept)),
                h("td", {}, formatCount(r.rework)),
                h("td", {}, formatCount(r.reject)),
                h("td", {}, h("div", { class: "share" }, h("div", { class: "bar", "aria-hidden": "true" }, h("span", { style: `width:${r.score}%` })), `${r.score}%`)),
              ),
            ),
          ),
        )
      : h("p", { class: "muted" }, "No reviews in this period yet. Use the Review buttons under each answer."),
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
    h("h2", { id: "usage-models", class: "section-title" }, "By model"),
    h(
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
            h("td", {}, r.costUsd ? money(r.costUsd, r.estimated) : findModel(r.modelId)?.subscription ? "Your plan" : "Free"),
            h("td", {}, h("div", { class: "share" }, h("div", { class: "bar", "aria-hidden": "true" }, h("span", { style: `width:${pct}%` })), `${pct}%`)),
          );
        }),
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
    message: "This deletes the usage history on this PC (totals, per-model numbers and the daily chart). Chats, votes and keys aren't affected. Your bills with Anthropic or DeepSeek don't change.",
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
  const plans = CLI_MODELS.filter((m) => on[m.tool] && state.cliFound.includes(m.tool));
  if (!plans.length) return null;
  return h(
    "section",
    { class: "plans page-center", "aria-labelledby": "usage-plans" },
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
