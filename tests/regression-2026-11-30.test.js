// Regression tests for the owner's 2026-11-30 audit (office, Home, team lines, Markdown tables, Train page).
// Adapted from the audit's suggested vitest file to this project's node:test, and pointed at the real code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderMarkdown } from "../src/ui/markdown.js";
import { BREAK_SPOTS, COUCH_BACK, COUCH_FRONT } from "../src/lib/workspace/office.js";
import { teamRoutes, cardRows } from "../src/lib/workspace/teamRoutes.js";
import { ollamaStep, usageChanged } from "../src/lib/homeStats.js";
import { TRAINING_INSIGHTS } from "../src/lib/brain/trainingGuide.js";
import { CAPTURE_KINDS, captureAllowed, processLearnings, seatSystem } from "../src/lib/workspace/seatBrain.js";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// ---------- Markdown ----------

test("a GFM pipe table becomes a table, with its alignment and inline formatting", () => {
  const out = renderMarkdown(["| Item (est.) | 12% down | 20% down |", "|---|---:|:---:|", "| Down payment | $21,600 | $40,000 |", "| **All-in monthly** | **$1,892** | **$1,886** |"].join("\n"));
  assert.match(out, /<table class="md-table"><thead><tr><th>Item \(est\.\)<\/th><th style="text-align:right">12% down<\/th><th style="text-align:center">/);
  assert.match(out, /<td style="text-align:right">\$21,600<\/td>/);
  assert.match(out, /<strong>All-in monthly<\/strong>/);
  assert.ok(!out.includes("|---"));
});

test("HTML in a table cell stays text", () => {
  const out = renderMarkdown("| Col | Val |\n|---|---|\n| <img src=x onerror=alert(1)> | ok |");
  assert.ok(!out.includes("<img"));
  assert.match(out, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test("a half-streamed table line without its --- line stays plain text (no flicker)", () => {
  const out = renderMarkdown("| Item | Cost |");
  assert.ok(!out.includes("<table"));
  assert.equal(out, "<p>| Item | Cost |</p>");
});

test("rows with fewer or more cells than the header still line up; a blank line ends the table", () => {
  const out = renderMarkdown("| a | b |\n| --- | --- |\n| 1 |\n| 2 | 3 | 4 |\n\nafter");
  assert.equal((out.match(/<td>/g) ?? []).length, 4); // 2 rows x 2 columns, the extra cell dropped
  assert.match(out, /<\/div><p>after<\/p>$/);
});

test("> quotes and --- lines", () => {
  assert.equal(renderMarkdown("> one\n> two"), "<blockquote><p>one<br>two</p></blockquote>");
  assert.equal(renderMarkdown("above\n\n---\n\nbelow"), "<p>above</p><hr><p>below</p>");
  assert.match(renderMarkdown("- item"), /<ul><li>item<\/li><\/ul>/); // a bullet is still a bullet
});

// ---------- Office ----------

test("couch spots are drawn after the couch's back and before its near arm", () => {
  const couch = BREAK_SPOTS.filter((s) => s.pose === "sit" && s.face === "r");
  assert.equal(couch.length, 2);
  for (const s of couch) {
    assert.ok(s.x + s.y > COUCH_BACK && s.x + s.y < COUCH_FRONT, `${s.x},${s.y}`);
  }
});

test("the office draws the couch in two parts, the near arm at COUCH_FRONT", () => {
  const src = read("src/ui/officeView.js");
  assert.match(src, /, COUCH_BACK\);/);
  assert.match(src, /isoBox\(c, 193, 67, 0, 10, 3, 9, [^)]*\), COUCH_FRONT\);/);
  assert.ok(!/spot\.pose === "sit" && !atTable \? 12/.test(src), "no more +12 depth for couch sitters");
});

test("the token board's five lines fit its 15-unit-tall screen", () => {
  const css = read("src/styles/workspace.css");
  const size = (cls) => Number(css.match(new RegExp(`\\.${cls} \\{[^}]*font-size: calc\\(var\\(--s\\) \\* ([\\d.]+)px\\)`))[1]);
  const board = css.match(/\.ws-office-board \{[^}]*\}/)[0];
  const lh = Number(board.match(/line-height: ([\d.]+)/)[1]);
  const padY = Number(board.match(/padding: calc\(var\(--s\) \* ([\d.]+)px\)/)[1]);
  const lines = ["ws-board-title", "ws-board-big", "ws-board-delta", "ws-board-cost", "ws-board-ticker"].map(size);
  assert.match(board, /box-sizing: border-box/);
  assert.ok(lines.reduce((a, b) => a + b, 0) * lh + 2 * padY <= 15, "the text fits the screen");
});

// ---------- Home ----------

test("Home's Ollama check: changes redraw, coming up reloads the AI list, no change does nothing", () => {
  assert.equal(ollamaStep(true, true), null);
  assert.equal(ollamaStep(false, false), null);
  assert.deepEqual(ollamaStep(false, true), { refreshModels: true, redraw: true });
  assert.deepEqual(ollamaStep(true, false), { refreshModels: true, redraw: true }); // local models go away from the pickers
  assert.deepEqual(ollamaStep("checking", false), { refreshModels: true, redraw: true });
});

test("the token chart redraws only when the usage log changed", () => {
  const a = [{ at: "2026-11-30T10:00:00Z" }];
  assert.equal(usageChanged(a, [{ at: "2026-11-30T10:00:00Z" }]), false);
  assert.equal(usageChanged(a, [...a, { at: "2026-11-30T11:00:00Z" }]), true);
  assert.equal(usageChanged(a, [{ at: "2026-11-30T12:00:00Z" }]), true);
});

test("Home keeps the chart while re-reading usage, and cards keep their size between redraws", () => {
  const src = read("src/ui/todayView.js");
  assert.match(src, /if \(tokens\.state === "ready"\) refreshTokens\(\);/);
  assert.ok(!/tv\.ollama = undefined; \/\/ checked again/.test(src), "Home no longer goes back to Checking... on each open");
  assert.match(src, /packObserver\?\.disconnect\(\);/);
  assert.match(src, /cardRows\.get\(el\.dataset\.widget\)/);
});

// ---------- Team lines ----------

const R = (left, top, w = 240, h = 90) => ({ left, right: left + w, top, bottom: top + h });

/** The straight pieces of a path made only of M, V and H. */
function segments(d) {
  const out = [];
  let x = 0, y = 0;
  for (const [, cmd, a, b] of d.matchAll(/([MVH])(-?[\d.]+)(?:,(-?[\d.]+))?/g)) {
    if (cmd === "M") (x = Number(a)), (y = Number(b));
    else if (cmd === "V") out.push({ x1: x, y1: y, x2: x, y2: (y = Number(a)) });
    else out.push({ x1: x, y1: y, x2: (x = Number(a)), y2: y });
  }
  return out;
}
/** Does a straight piece run through a card's inside (touching its edge is fine: that's where lines start and end)? */
const crosses = (s, r) => Math.max(s.x1, s.x2) > r.left + 1 && Math.min(s.x1, s.x2) < r.right - 1 && Math.max(s.y1, s.y2) > r.top + 1 && Math.min(s.y1, s.y2) < r.bottom - 1;

function noCardCrossed(routes, cards) {
  for (const r of routes) for (const s of segments(r.d)) for (const [k, c] of Object.entries(cards)) assert.ok(!crosses(s, c), `${r.kind} ${r.d} runs through ${k}`);
}

test("team lines: square corners, arrows, and never through a card (one row)", () => {
  const rects = { builder: R(0, 200), reviewer: R(280, 200), researcher: R(560, 200), you: R(840, 200) };
  const lead = R(420, 40), end = R(420, 400, 240, 60);
  const routes = teamRoutes({
    rects, lead, leadKey: "lead", doers: ["builder", "researcher", "you"], end, lastKey: "researcher",
    links: [{ a: "builder", b: "reviewer", kind: "checks" }, { a: "builder", b: "researcher", kind: "hands" }, { a: "reviewer", b: "you", kind: "talks" }, { a: "builder", b: "you", kind: "hands" }],
    live: new Set(["lead", "builder"]),
  });
  for (const r of routes) assert.match(r.d, /^M[\d.,-]+( [VH]-?[\d.]+)+$/, "only straight pieces");
  noCardCrossed(routes, { ...rects, lead, end });
  assert.equal(routes.filter((r) => r.kind === "lead").length, 3);
  assert.equal(routes.find((r) => r.kind === "talks").arrow, false, "talks to goes both ways: no arrow");
  assert.ok(routes.find((r) => r.kind === "checks").d.startsWith("M280,"), "checks points from the Reviewer to the one checked");
  assert.ok(routes.some((r) => r.d.endsWith(`V${end.top}`) && r.kind === "hands"), "a line into Result");
  const finished = teamRoutes({ rects, lead, leadKey: "lead", doers: [], end, lastKey: "researcher", done: true });
  assert.deepEqual(finished.map((r) => [r.kind, r.on]), [["done", false]], "a finished run's Result line is green (done), not blue (working)");
  assert.ok(routes.at(-1).on, "the line for the work happening now is drawn last (on top)");
  // the two longer same-row links use different lanes
  const lanes = routes.filter((r) => /V2\d\d H/.test(r.d) && r.kind !== "lead").map((r) => r.d.match(/V(\d+) H/)[1]);
  assert.equal(new Set(lanes).size, lanes.length);
});

test("team lines: a wrapped second row is reached without running through the first", () => {
  const rects = { builder: R(0, 200), reviewer: R(280, 200), researcher: R(140, 340) };
  const lead = R(140, 40), end = R(140, 500, 240, 60);
  assert.deepEqual(cardRows(rects).map((r) => r.keys), [["builder", "reviewer"], ["researcher"]]);
  const routes = teamRoutes({ rects, lead, leadKey: "lead", doers: ["builder", "researcher"], end, lastKey: "researcher", links: [{ a: "builder", b: "researcher", kind: "talks" }, { a: "lead", b: "reviewer", kind: "talks" }] });
  noCardCrossed(routes, { ...rects, lead, end });
  const intoResearcher = routes.filter((r) => r.d.endsWith(`V${rects.researcher.top}`)).map((r) => r.d.match(/H(-?\d+) V\d+$/)[1]);
  assert.equal(new Set(intoResearcher).size, intoResearcher.length, "lines into the same card land at different points");
});

// ---------- Train ----------

test("seven training principles, sourced, with a rule each and no emoji", () => {
  assert.equal(TRAINING_INSIGHTS.length, 7);
  assert.equal(new Set(TRAINING_INSIGHTS.map((t) => t.id)).size, 7);
  const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  for (const t of TRAINING_INSIGHTS) {
    assert.match(t.url, /^https:\/\//);
    for (const k of ["title", "summary", "rule", "who", "source"]) assert.ok(t[k] && !emoji.test(t[k]), `${t.id}.${k}`);
  }
});

test("What agents may record: a kind turned off is dropped, and with all off the how-to isn't sent", async () => {
  assert.deepEqual(CAPTURE_KINDS.map((k) => k.folder), ["sources", "assets", "learnings"]);
  assert.equal(captureAllowed("assets", undefined), true);
  assert.equal(captureAllowed("assets", { assets: false }), false);
  const queued = [];
  const deps = { growthMode: () => "manual", captureFolders: () => ({ assets: false }), queueSuggestions: async (s) => (queued.push(s[0].file), [{ ok: true }]) };
  const items = [{ path: "assets/ramp.md", folder: "assets", tags: [], links: [], content: "A" }, { path: "sources/usgs.md", folder: "sources", tags: [], links: [], content: "B" }];
  assert.deepEqual(await processLearnings({ name: "P" }, deps, { name: "Researcher", role: "researcher" }, items), { saved: [], queued: ["sources/usgs.md"] });
  const sys = (folders) => seatSystem("BASE", { deps: { queueSuggestions: async () => [], captureFolders: () => folders }, seat: { name: "Builder", role: "builder" }, question: "q", systemWithBrain: (b) => b, lookups: false });
  assert.match(await sys({}), /rt-brain-learn/);
  const some = await sys({ sources: false });
  assert.match(some, /Folders: assets, learnings\./);
  assert.ok(!/sources/.test(some.split("BASE")[1]), "a kind that's off isn't offered");
  assert.equal(await sys({ sources: false, assets: false, learnings: false }), "BASE");
});

test("Train is its own place: rail button, Go to, view and lazy loader", () => {
  assert.match(read("src/ui/sidebar.js"), /railBtn\("train", "train", "Train"\)/);
  assert.match(read("src/ui/goTo.js"), /\["Train", "train", "train"\]/);
  assert.match(read("index.html"), /id="view-train"/);
  assert.match(read("src/main.js"), /import\("\.\/ui\/trainView\.js"\)/);
  assert.match(read("src/ui/brainView.js"), /if \(id === "train"\) return setMode\("train"\)/);
});
