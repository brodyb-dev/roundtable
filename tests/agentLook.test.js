// Tests for agent looks (v0.99.6): icons, accent colors and their contrast.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AGENT_ICONS, ACCENTS, BACKGROUNDS, DEFAULT_LOOKS, lookOf, accentHex, iconSvg, contrastRatio, AGENT_PORTRAITS, portraitSvg, boardColumns, layoutForWidth, cardTone, arrowStyle, ARROW_COLORS } from "../src/lib/agentLook.js";
import { readFileSync } from "node:fs";

test("14 icons (the first 8 unchanged) and 6 colors, with unique ids", () => {
  // The first 8 ids never change (saved agents keep their picture); 6 more were added on 2026-11-30.
  assert.deepEqual(AGENT_ICONS.map((i) => i.id), ["king", "knight", "mage", "scout", "advisor", "guardian", "scribe", "cartographer", "architect", "systems", "designer", "analyst", "editor", "planner"]);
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
  assert.match(iconSvg("king"), /^<svg viewBox="1.5 1 13 13" width="20" height="20"/); // a small pixel person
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

// ---------- The board's width rules (the layout itself: tests/loopLayout.test.js) ----------

test("boardColumns: 2 columns from 760 px", () => {
  assert.equal(boardColumns(1000), 2);
  assert.equal(boardColumns(760), 2);
  assert.equal(boardColumns(759), 1);
});

test("layoutForWidth: one threshold for Board and List (List below 520 px)", () => {
  assert.equal(layoutForWidth(519), "list");
  assert.equal(layoutForWidth(520), "board");
  assert.equal(layoutForWidth(0), "board"); // not on screen yet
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

// ---------- v0.99.8: detailed portraits ----------

test("every sketch has a detailed portrait; portraitSvg sizes it and thickens the line when small", () => {
  for (const i of AGENT_ICONS.filter((x) => AGENT_PORTRAITS[x.id])) { // the 8 original sketches (the 6 newer ones are pixel people only)
    assert.ok(AGENT_PORTRAITS[i.id], `${i.id} has a portrait`);
    assert.ok((AGENT_PORTRAITS[i.id].match(/M[\d.]|<circle/g) ?? []).length >= 15, `${i.id} is detailed (15+ strokes)`);
    assert.doesNotMatch(AGENT_PORTRAITS[i.id], /<script|on\w+=|href/i, `${i.id} is plain drawing commands`);
  }
  // Since 2026-11-29 the pictures are pixel people (lib/pixelPerson.js), sized to fit.
  const at = (size) => portraitSvg("king", size);
  assert.match(at(48), /width="48" height="48"/);
  assert.match(at(), /viewBox="1.5 1 13 13"/);
  assert.match(at(28), /shape-rendering="crispEdges"/);
  assert.notEqual(portraitSvg("king", 36), portraitSvg("knight", 36), "each agent picture looks different");
  assert.equal(portraitSvg("nobody", 36), portraitSvg("scribe", 36)); // unknown ids get the scribe
});

test("a step paused by the spending limit says so, in amber, not Failed", () => {
  const t = cardTone("paused");
  assert.equal(t.pill.text, "Paused at limit");
  assert.equal(t.pill.kind, "amber");
});
