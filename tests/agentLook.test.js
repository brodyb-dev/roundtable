// Tests for agent looks (v0.99.6): icons, accent colors and their contrast.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AGENT_ICONS, ACCENTS, BACKGROUNDS, DEFAULT_LOOKS, lookOf, accentHex, iconSvg, contrastRatio, boardLayout, linkWords, boardColumns, layoutForWidth, cardTone, arrowStyle, ARROW_COLORS } from "../src/lib/agentLook.js";
import { readFileSync } from "node:fs";

test("8 icons and 6 colors, with unique ids", () => {
  assert.deepEqual(AGENT_ICONS.map((i) => i.id), ["king", "knight", "mage", "scout", "advisor", "guardian", "scribe", "cartographer"]);
  assert.deepEqual(ACCENTS.map((c) => c.id), ["sky", "amber", "emerald", "rose", "violet", "slate"]);
  for (const i of AGENT_ICONS) assert.ok(i.label && i.body.includes("<"), i.id);
});

test("lookOf: an agent's own look, else its default by id, else scribe/slate", () => {
  assert.deepEqual(lookOf({ id: "manager" }), { icon: "king", color: "sky" });
  assert.deepEqual(lookOf({ id: "researcher" }), { icon: "scout", color: "sky" });
  assert.deepEqual(lookOf({ id: "reviewer" }), { icon: "guardian", color: "amber" });
  assert.deepEqual(lookOf({ id: "code-gis-architect" }), { icon: "cartographer", color: "violet" });
  assert.deepEqual(lookOf({ id: "career-coach" }), { icon: "advisor", color: "emerald" });
  assert.deepEqual(lookOf({ id: "editor" }), { icon: "scribe", color: "slate" });
  assert.deepEqual(lookOf({ id: "reviewer", icon: "mage", color: "rose" }), { icon: "mage", color: "rose" });
  // Unknown values fall back one by one.
  assert.deepEqual(lookOf({ id: "reviewer", icon: "dragon", color: "teal" }), DEFAULT_LOOKS.reviewer);
  assert.deepEqual(lookOf(null), { icon: "scribe", color: "slate" });
});

test("accentHex picks the theme's version; iconSvg always gives an SVG", () => {
  assert.equal(accentHex("sky", "dark"), "#38bdf8"); // Gemini's own color
  assert.equal(accentHex("sky", "light"), "#0369a1");
  assert.equal(accentHex("nope", "dark"), accentHex("slate", "dark"));
  assert.match(iconSvg("king"), /^<svg viewBox="0 0 24 24"/);
  assert.equal(iconSvg("nope"), iconSvg("scribe"));
});

test("contrastRatio matches known values", () => {
  assert.ok(Math.abs(contrastRatio("#000000", "#ffffff") - 21) < 1e-9);
  assert.equal(contrastRatio("#777777", "#777777"), 1);
  assert.equal(contrastRatio("#ffffff", "#000000"), contrastRatio("#000000", "#ffffff"));
});

test("every accent reaches 3:1 (borders and arrows, WCAG 1.4.11) on every card background, in both themes", () => {
  for (const c of ACCENTS) {
    for (const bg of BACKGROUNDS.dark) assert.ok(contrastRatio(c.dark, bg) >= 3, `${c.id} dark on ${bg}: ${contrastRatio(c.dark, bg).toFixed(2)}`);
    for (const bg of BACKGROUNDS.light) assert.ok(contrastRatio(c.light, bg) >= 3, `${c.id} light on ${bg}: ${contrastRatio(c.light, bg).toFixed(2)}`);
  }
  // Gemini's slate (#475569) was the one that failed on dark, so it was lightened.
  assert.ok(contrastRatio("#475569", "#171a21") < 3);
});

// ---------- The board's layout ----------
const steps4 = [{ id: "a" }, { id: "b" }, { id: "c", checks: "a" }, { id: "d" }];

test("boardLayout: 2 columns snake (row 1 left to right, row 2 right to left)", () => {
  const { cells, rows } = boardLayout(steps4, 2);
  assert.deepEqual(cells.map((c) => [c.id, c.row, c.col]), [["a", 0, 0], ["b", 0, 1], ["c", 1, 1], ["d", 1, 0]]);
  assert.equal(rows, 2);
});

test("boardLayout: 1 column is a straight list; no steps, no arrows", () => {
  assert.deepEqual(boardLayout(steps4, 1).cells.map((c) => [c.row, c.col]), [[0, 0], [1, 0], [2, 0], [3, 0]]);
  assert.deepEqual(boardLayout([], 2), { cells: [], rows: 0, edges: [] });
});

test("boardLayout: handoff, review and feedback arrows", () => {
  const { edges } = boardLayout(steps4, 2);
  assert.deepEqual(edges, [
    { from: "manager", to: "a", kind: "handoff" },
    { from: "a", to: "b", kind: "handoff" },
    { from: "b", to: "c", kind: "review" },
    { from: "c", to: "d", kind: "handoff" },
    { from: "c", to: "a", kind: "feedback", used: false },
  ]);
  // Once the loop was used, the feedback arrow is marked used (drawn solid).
  const used = boardLayout([{ id: "a", revisedAfterReview: true }, { id: "c", checks: "a" }], 2).edges.at(-1);
  assert.deepEqual(used, { from: "c", to: "a", kind: "feedback", used: true });
  // A step can't check itself or a later step.
  assert.equal(boardLayout([{ id: "a", checks: "b" }, { id: "b", checks: "b" }], 2).edges.filter((e) => e.kind === "feedback").length, 0);
});

test("linkWords: each card says its arrows in words", () => {
  const { edges } = boardLayout(steps4, 2);
  const name = (id) => ({ manager: "Manager", a: "Research Agent", b: "Architect", c: "Reviewer Agent", d: "Coach" })[id];
  assert.equal(linkWords("a", edges, name), "Gets work from Manager · Hands off to Architect · Checked by Reviewer Agent");
  assert.equal(linkWords("c", edges, name), "Gets work from Architect · Hands off to Coach · Checks Research Agent");
  assert.equal(linkWords("d", edges, name), "Gets work from Reviewer Agent · Hands off to the Manager");
});

test("boardColumns: 2 columns from 760 px", () => {
  assert.equal(boardColumns(1000), 2);
  assert.equal(boardColumns(760), 2);
  assert.equal(boardColumns(759), 1);
});

test("layoutForWidth: one threshold for Board and List (List below 520 px)", () => {
  assert.equal(layoutForWidth(519), "list");
  assert.equal(layoutForWidth(520), "board");
  assert.equal(layoutForWidth(0), "board"); // not on screen yet
  // A step only gets a "review" arrow when the step it checks really comes earlier.
  const { edges } = boardLayout([{ id: "a" }, { id: "b", checks: "gone" }], 2);
  assert.equal(edges[1].kind, "handoff");
});

// ---------- v0.99.7: card tones and arrow styles ----------

test("cardTone: the agent's own color, at a strength set by the status", () => {
  assert.deepEqual(cardTone("running"), { tone: "active", border: 1, tint: 0.1, glow: true, pill: { text: "Active", kind: "blue" } });
  assert.equal(cardTone("revising").pill.text, "Revising");
  assert.deepEqual(cardTone("waiting"), { tone: "awaiting", border: 0.45, tint: 0.05, glow: false, pill: { text: "Awaiting", kind: "amber" } });
  assert.deepEqual(cardTone("done", "agree").pill, { text: "Agreed", kind: "agreed" });
  assert.deepEqual(cardTone("done", "revise").pill, { text: "Asked for changes", kind: "amber" });
  assert.deepEqual(cardTone("done").pill, { text: "Done", kind: "green" });
  assert.equal(cardTone("done").border, 0.7);
  assert.equal(cardTone("failed").border, "red");
  assert.equal(cardTone("skipped").border, 0.3);
  assert.equal(cardTone("stopped").pill.kind, "grey");
  assert.equal(cardTone(undefined).tone, "awaiting"); // a plan not run yet
});

test("arrowStyle: blue into the agent that's working, grey everywhere else; dashes only for review and feedback", () => {
  for (const status of ["running", "revising"]) {
    assert.deepEqual(arrowStyle("handoff", status), { color: "active", dashed: false });
    assert.deepEqual(arrowStyle("feedback", status), { color: "active", dashed: true }); // a target re-running
  }
  for (const status of ["waiting", "done", "skipped", "stopped", "failed", undefined]) {
    assert.deepEqual(arrowStyle("handoff", status), { color: "idle", dashed: false }, String(status));
    assert.deepEqual(arrowStyle("review", status), { color: "idle", dashed: true }, String(status));
    assert.deepEqual(arrowStyle("feedback", status), { color: "idle", dashed: true }, String(status));
  }
});

test("the arrow colors in team.css match ARROW_COLORS, and reach 3:1 on the board in both themes", () => {
  const css = readFileSync(new URL("../src/styles/team.css", import.meta.url), "utf-8");
  const darkStart = css.indexOf(".board-arrows {");
  const lightStart = css.indexOf(':root[data-theme="light"] .board-arrows');
  const dark = css.slice(darkStart, lightStart);
  const light = css.slice(lightStart, css.indexOf("}", lightStart));
  for (const key of ["active", "idle"]) {
    assert.match(dark, new RegExp(`--ac-${key}: ${ARROW_COLORS[key].dark};`), `dark ${key}`);
    assert.match(light, new RegExp(`--ac-${key}: ${ARROW_COLORS[key].light};`), `light ${key}`);
    for (const bg of BACKGROUNDS.dark) assert.ok(contrastRatio(ARROW_COLORS[key].dark, bg) >= 3, `${key} dark on ${bg}`);
    for (const bg of BACKGROUNDS.light) assert.ok(contrastRatio(ARROW_COLORS[key].light, bg) >= 3, `${key} light on ${bg}`);
  }
  assert.equal(ARROW_COLORS.active.dark, "#38bdf8");
  assert.equal(ARROW_COLORS.idle.dark, "#94a3b8");
  // #94A3B8 itself is too light for a white page, so the light theme uses a darker grey.
  assert.ok(contrastRatio("#94a3b8", "#ffffff") < 3);
});

test("the Agreed badge text reaches 4.5:1 on its own green tint, in both themes", () => {
  // Emerald (#34d399) at 20% over the dark card, and 25% over white, worked out by hand-mixing.
  const mix = (fg, bg, a) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(fg.slice(i, i + 2), 16) * a + parseInt(bg.slice(i, i + 2), 16) * (1 - a)).toString(16).padStart(2, "0")).join("");
  assert.ok(contrastRatio("#6ee7b7", mix("#34d399", "#171a21", 0.2)) >= 4.5);
  assert.ok(contrastRatio("#14532d", mix("#34d399", "#ffffff", 0.25)) >= 4.5);
});
