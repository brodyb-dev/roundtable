// kinks-2026-12-01.test.js - unit tests for the 6 kink fixes (Gemini pricing, 3D Z-buffer
// occlusion and material swatches, Geordi front-only VISOR, responsive/expandable office,
// Battlestar Galactica arcade cabinet, and enlarged wall clock).

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { PRICES, PRICES_UPDATED, priceFor, costFor, cacheRates } from "../src/lib/pricing.js";
import { RECOMMENDED } from "../src/lib/recommended.js";
import { MATERIALS, rasterizeModel } from "../src/lib/print3d.js";
import { OFFICE_NODS } from "../src/lib/workspace/office.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

test("Gemini API paid-tier pricing and prompt-cache rates are built in", () => {
  assert.equal(PRICES_UPDATED, "2026-12-01");
  const expected = [
    "api:gemini/gemini-4-argon",
    "api:gemini/gemini-4-carbon",
    "api:gemini/gemini-4-neon",
    "api:gemini/gemini-4-hydrogen",
    "api:gemini/gemini-3.8-flash",
    "api:gemini/gemini-3.6-flash",
    "api:gemini/gemini-3.5-flash-lite",
    "api:gemini/gemini-3.1-flash-lite",
    "api:gemini/gemini-3.1-pro",
    "api:gemini/gemini-3.1-pro-preview",
    "api:gemini/gemini-2.5-pro",
    "api:gemini/gemini-2.5-flash",
    "api:gemini/gemini-2.5-flash-lite",
  ];
  for (const id of expected) {
    const p = priceFor(id);
    assert.ok(p, `missing built-in price for ${id}`);
    assert.ok(p.input > 0 && p.output > 0, `invalid price for ${id}`);
    assert.ok(PRICES[id], `missing PRICES entry for ${id}`);
  }
  assert.equal(costFor("api:gemini/gemini-3.8-flash", 1_000_000, 1_000_000), 4.5);
  assert.deepEqual(cacheRates("api:gemini/gemini-3.8-flash"), { read: 0.1, write: 1 });
  assert.ok(RECOMMENDED.gemini.length > 0 && RECOMMENDED.gemini.length <= 4);
  for (const r of RECOMMENDED.gemini) {
    assert.ok(r.price && r.price.input > 0 && r.price.output > 0, `missing price on recommended ${r.model}`);
  }
});

test("3D preview exposes high-contrast material swatches with Slate Grey default", () => {
  assert.equal(MATERIALS[0].id, "slate");
  assert.ok(MATERIALS.length >= 5);
  for (const m of MATERIALS) {
    assert.ok(m.id && m.label);
    assert.equal(m.rgb.length, 3);
    assert.ok(m.rgb.every((v) => Number.isInteger(v) && v >= 0 && v <= 255));
  }
});

test("rasterizeModel Z-buffer prevents inner cutout walls from bleeding through a solid slanted outer wall", () => {
  // Exact laptop-stand failure mode for painter's sort:
  // A large slanted solid outer wall spans x=[10..90], sloping from depth 5 (at x=10) to depth 35 (at x=90)
  // so its centroid average depth is ~20.
  // A small inner cutout wall sits behind the left half at x=[20..35], constant depth 14 (centroid 14 < 20!),
  // yet at x=25 the outer wall is at depth ~10.6 < 14, so the outer wall MUST occlude the inner cutout.
  const tris = Float32Array.from([
    // Outer solid slanted wall (2 triangles)
    10, 10, 5,   90, 10, 35,  90, 90, 35,
    10, 10, 5,   90, 90, 35,  10, 90, 5,
    // Inner cutout wall behind the left half at depth 14 (flat face, different normal/shade)
    20, 30, 14,  35, 30, 14,  35, 70, 14,
    20, 30, 14,  35, 70, 14,  20, 70, 14,
  ]);
  const identity = (x, y, z) => [x, y, z];

  // Render outer wall alone to know its exact shaded color at (25, 50).
  const outerOnly = rasterizeModel(tris.subarray(0, 18), 2, 100, 100, identity, MATERIALS[0].rgb, { depthScale: 1 });
  // Render inner cutout alone to verify it would have a different color at (25, 50).
  const innerOnly = rasterizeModel(tris.subarray(18, 36), 2, 100, 100, identity, MATERIALS[0].rgb, { depthScale: 1 });
  // Render both together (outer first, inner second) and reversed (inner first, outer second).
  const both = rasterizeModel(tris, 4, 100, 100, identity, MATERIALS[0].rgb, { depthScale: 1 });
  const reversed = Float32Array.from([...tris.subarray(18, 36), ...tris.subarray(0, 18)]);
  const bothRev = rasterizeModel(reversed, 4, 100, 100, identity, MATERIALS[0].rgb, { depthScale: 1 });

  const idx = 50 * 100 + 25;
  const p = idx * 4;
  // Sanity: outer and inner have distinct shading at (25, 50).
  assert.notEqual(outerOnly.rgba[p], innerOnly.rgba[p], "test geometry should have distinct wall shading");
  // Z-buffer must pick the nearer outer wall regardless of triangle draw order.
  assert.ok(both.zbuf[idx] < 14, `expected outer wall depth < 14, got ${both.zbuf[idx]}`);
  assert.equal(both.rgba[p], outerOnly.rgba[p]);
  assert.equal(both.rgba[p + 1], outerOnly.rgba[p + 1]);
  assert.equal(both.rgba[p + 2], outerOnly.rgba[p + 2]);
  assert.equal(both.rgba[p + 3], 255);
  assert.equal(bothRev.rgba[p], outerOnly.rgba[p]);
  // Outside the model stays transparent so the print bed grid shows cleanly.
  assert.equal(both.rgba[(2 * 100 + 2) * 4 + 3], 0);
});

test("rasterizeModel handles reversed triangle winding and empty inputs cleanly", () => {
  const cw = Float32Array.from([10, 10, 5, 50, 10, 5, 50, 50, 5]);
  const ccw = Float32Array.from([10, 10, 5, 50, 50, 5, 50, 10, 5]);
  const id = (x, y, z) => [x, y, z];
  const a = rasterizeModel(cw, 1, 64, 64, id, MATERIALS[0].rgb);
  const b = rasterizeModel(ccw, 1, 64, 64, id, MATERIALS[0].rgb);
  const p = (20 * 64 + 40) * 4;
  assert.equal(a.rgba[p + 3], 255);
  assert.equal(a.rgba[p], b.rgba[p]);
  assert.equal(a.rgba[p + 1], b.rgba[p + 1]);
  assert.equal(a.rgba[p + 2], b.rgba[p + 2]);

  const empty = rasterizeModel(new Float32Array(0), 0, 0, 0, id);
  assert.equal(empty.drawn, 0);
  assert.equal(empty.rgba.length, 0);
});

test("office kink fixes preserve OFFICE_NODS contract and clean up expand state on destroy", () => {
  assert.deepEqual(OFFICE_NODS.map((n) => n.id).sort(), ["brain-shelf", "cube", "dinos", "terminal", "towel"]);
  const src = readFileSync(join(ROOT, "src/ui/officeView.js"), "utf8");
  // Kink 1: front-only VISOR (no full-head 5.6x5.6 wrap).
  assert.doesNotMatch(src, /5\.6,\s*5\.6,\s*1\.1,\s*"#d4af37"/);
  assert.match(src, /look\.look === "visor" && !away/);
  // Kink 3: Expand button + Escape cleanup on destroy.
  assert.match(src, /\["expand",\s*"Expand office to full window",\s*"Expand"\]/);
  assert.match(src, /removeEventListener\("keydown",\s*this\.onKey\)/);
  assert.match(src, /if \(this\.expanded\) this\.setExpanded\(false\)/);
  // Kink 4: BSG arcade cabinet with Cylon visor + Viper CRT + tooltip.
  assert.match(src, /ARCADE_NOD/);
  assert.match(src, /Colonial Viper/);
  // Kink 5: Enlarged wall clock with trimmed window, clear of monitor tops.
  assert.match(src, /const cx = 126\.5,\s*cz = 25,\s*r = 5\.4/);
  // Preview pop-out modal exists for website + 3D previews and cleans up on project/mode switch.
  const wsSrc = readFileSync(join(ROOT, "src/ui/workspaceView.js"), "utf8");
  assert.match(wsSrc, /function openPreviewPopout\(/);
  assert.match(wsSrc, /closePreviewPop\?\.\(\)/);
});
