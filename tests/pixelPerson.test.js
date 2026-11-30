import { test } from "node:test";
import assert from "node:assert/strict";
import { pixelPersonSvg, agentPixelSvg, PIXEL_LOOKS, SKIN_TONES } from "../src/lib/pixelPerson.js";
import { AGENT_ICONS } from "../src/lib/agentLook.js";

test("a pixel person is plain SVG squares at the asked size", () => {
  const svg = pixelPersonSvg({ skin: "#f1c27d", hair: "#141414", shirt: "#d97757" }, 36);
  assert.match(svg, /^<svg viewBox="1.5 1 13 13" width="36" height="36" shape-rendering="crispEdges">/);
  assert.match(svg, /fill="#f1c27d"/);
  assert.match(svg, /fill="#d97757"/);
  assert.doesNotMatch(svg, /<script|on\w+=|href/i);
});

test("only colors go into the SVG; anything else falls back", () => {
  const svg = pixelPersonSvg({ skin: '"><script>', hair: "red", shirt: "url(x)" });
  assert.doesNotMatch(svg, /script|url\(|"red"/);
});

test("glasses, headphones, a suit, a cap and a beanie each change the picture", () => {
  const plain = pixelPersonSvg({ look: "" });
  for (const look of ["glasses", "headphones", "suit", "cap", "beanie"]) assert.notEqual(pixelPersonSvg({ look }), plain, look);
});

test("every agent picture has a pixel look, with light and dark skin both used", () => {
  for (const i of AGENT_ICONS) assert.ok(PIXEL_LOOKS[i.id], i.id);
  const skins = Object.values(PIXEL_LOOKS).map((l) => SKIN_TONES.indexOf(l.skin));
  assert.ok(skins.every((s) => s >= 0));
  assert.ok(skins.filter((s) => s <= 2).length >= 3, "at least 3 light skin tones");
  assert.ok(skins.filter((s) => s >= 4).length >= 3, "at least 3 darker skin tones");
  assert.equal(agentPixelSvg("nobody"), agentPixelSvg("scribe"));
});

// ---------- 2026-11-30: 14 people ----------

test("14 different people: every one renders plain SVG, no two look the same, and the first 8 are unchanged", () => {
  const ids = Object.keys(PIXEL_LOOKS);
  assert.equal(ids.length, 14);
  assert.deepEqual(ids.slice(0, 8), ["king", "knight", "mage", "scout", "advisor", "guardian", "scribe", "cartographer"]);
  const pics = ids.map((id) => agentPixelSvg(id));
  for (const svg of pics) {
    assert.match(svg, /^<svg [^>]*shape-rendering="crispEdges">(<rect [^>]+\/>)+<\/svg>$/);
    assert.doesNotMatch(svg, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u, "no emoji");
  }
  assert.equal(new Set(pics).size, 14);
  assert.equal(SKIN_TONES[0], "#f6d3b3", "old skin numbers keep their color");
  assert.equal(SKIN_TONES[6], "#5c3a21");
});
