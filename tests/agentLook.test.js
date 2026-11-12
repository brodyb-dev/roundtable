// Tests for agent looks (v0.99.6): icons, accent colors and their contrast.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AGENT_ICONS, ACCENTS, BACKGROUNDS, DEFAULT_LOOKS, lookOf, accentHex, iconSvg, contrastRatio } from "../src/lib/agentLook.js";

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
