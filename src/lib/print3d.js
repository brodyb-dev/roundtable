// print3d.js – reading 3D-print files for the Preview tab (no extra packages).
//
// Pure functions only (no screen), so each one is tested in tests/print3d.test.js:
//   parseStl(bytes)    a 3D model (.stl, binary or text) -> triangles, size, "is it closed?"
//   parseGcode(text)   printer instructions (.gcode) -> the lines it prints, layer by layer,
//                      plus the time and filament the slicer wrote at the top
//   toView(...)        turn a 3D point into a point on the screen for a given angle
//   fitOnBed(...)      will a model really print on a printer (area, height, blocked corner, margin)?
//                      Used by the Preview tab and the free fit check before review (workspace/fitGate.js).
// src/ui/preview3d.js draws them on a <canvas>.
//
// New idea used here: typed arrays (Float32Array, DataView). They hold plain numbers in one
// block of memory, which is how binary files are laid out, and they use far less memory
// than a normal array of numbers (a 25 MB model would otherwise slow a small laptop down).

/**
 * Print beds and printers (millimetres). w x d is the printable area of the plate, h the most height.
 * Plate positions are the slicer's: x to the right, y toward the back, 0,0 at the plate's FRONT-LEFT corner.
 * blocked: areas of the plate the printer can't print on, as { x0, y0, x1, y1, where }.
 * reach (optional): the x ranges one nozzle can print, as { nozzle, x0, x1 } (a two-nozzle printer); else the whole width.
 * place (optional): where the slicer first puts a part, as fractions of the plate [x, y]; else [0.5, 0.5] (centred).
 * match: words in a project's text that name the printer (fitGate.js detectPrinter); the generic beds have none.
 *
 * Where the numbers come from: Bambu Studio's own printer profiles (version 02.09.00.89, in
 * C:\Program Files\Bambu Studio\resources\profiles\BBL\machine):
 *   "Bambu Lab P1S / P1P / X1 Carbon / X1E 0.4 nozzle.json" set bed_exclude_area 0x0, 18x0, 18x28, 0x28 (an
 *     18 x 28 mm box at the front-left) and inherit fdm_bbl_3dp_001_common.json (printable_area 0..256 x 0..256),
 *     which inherits fdm_machine_common.json (printable_height 250). So the slicer allows 250 mm high on these,
 *     not the 256 in the brochure.
 *   "Bambu Lab A1 0.4 nozzle.json": printable_height 256, bed_exclude_area empty, area 256 x 256 (inherited).
 *   "Bambu Lab A1 mini 0.4 nozzle.json": printable_area 0..180 x 0..180, printable_height 180, no blocked area.
 *   "Bambu Lab P2S 0.4 nozzle.json": printable_height 256, bed_exclude_area empty, area 256 x 256 (inherited from 001 common).
 *   "Bambu Lab H2S 0.4 nozzle.json": printable_area 0..340 x 0..320, printable_height 340, bed_exclude_area empty.
 *   "Bambu Lab H2C 0.4 nozzle.json": printable_area 0..330 x 0..320, extruder_printable_area left 0..325 / right 25..330,
 *     extruder_printable_height 320 / 325 (320 used), best_object_pos 0.3x0.5.
 *   "Bambu Lab A2L 0.4 nozzle.json": printable_area 0..330 x 0..320, printable_height 325, bed_exclude_area empty.
 *   "Bambu Lab H2D 0.4 nozzle.json" (and "H2D Pro", same numbers): printable_area 0..350 x 0..320, but each of its two
 *     nozzles reaches only part of it (extruder_printable_area: left 0..325, right 25..350), so `reach` lists them and a
 *     one-nozzle part must sit inside one of them. fdm_bbl_3dp_002_common.json gives extruder_printable_height 320 / 325
 *     (320 used, the smaller) and best_object_pos 0.3x0.5 (where the slicer first puts a part: `place`).
 *   best_object_pos is 0.5x0.5 (the plate's centre) in fdm_machine_common.json; the A1 mini profile sets 0.7x0.5.
 *   Other verified profiles from Bambu Studio 02.09.00.89 (Prusa, Creality, Elegoo, Voron):
 *     Prusa MK3S 250 x 210 x 210, Prusa MINI 180 x 180 x 180, Creality Ender-3 V3 / K1 / K1C 220 x 220 x 250,
 *     Creality K1 Max 300 x 300 x 300, Elegoo Neptune 4 225 x 225 x 265, Voron 2.4 300 (300 x 300 x 275) & 350 (350 x 350 x 325).
 * Prusa MK4 / MK4S: not in this Bambu Studio install; 250 x 210 x 220 mm is Prusa's published build volume.
 * The first two ids ("220", "256") are the older generic beds; keep them (the Preview tab saves the id).
 * A1 and X1 are short, common words ("cell A1", "Grade A1 steel"), so on their own they only count next to "Bambu"
 * or "printer"; "A1 mini", "X1C", "X1 Carbon" and the other model names count anywhere.
 */
export const BEDS = [
  { id: "220", label: "220 x 220 mm", name: "a generic 220 x 220 mm bed", w: 220, d: 220, h: 250, blocked: [] },
  { id: "256", label: "256 x 256 mm", name: "a generic 256 x 256 mm bed", w: 256, d: 256, h: 256, blocked: [] },
  { id: "bambu-p1s", label: "Bambu Lab P1S (256 x 256 mm)", name: "Bambu Lab P1S", w: 256, d: 256, h: 250, blocked: [{ x0: 0, y0: 0, x1: 18, y1: 28, where: "front-left" }], match: /\bp1s\b/i },
  { id: "bambu-p1p", label: "Bambu Lab P1P (256 x 256 mm)", name: "Bambu Lab P1P", w: 256, d: 256, h: 250, blocked: [{ x0: 0, y0: 0, x1: 18, y1: 28, where: "front-left" }], match: /\bp1p\b/i },
  { id: "bambu-x1e", label: "Bambu Lab X1E (256 x 256 mm)", name: "Bambu Lab X1E", w: 256, d: 256, h: 250, blocked: [{ x0: 0, y0: 0, x1: 18, y1: 28, where: "front-left" }], match: /\bx1e\b/i },
  { id: "bambu-x1c", label: "Bambu Lab X1 Carbon (256 x 256 mm)", name: "Bambu Lab X1 Carbon", w: 256, d: 256, h: 250, blocked: [{ x0: 0, y0: 0, x1: 18, y1: 28, where: "front-left" }], match: /\bx1c\b|\bx1[\s-]*carbon\b|(?:\bbambu(?:\s*lab)?|\bprinter\b[^.\n]{0,20}?)\s*\bx1\b(?![\s-]*e\b)|\bx1\s+printer\b/i },
  { id: "bambu-a1-mini", label: "Bambu Lab A1 mini (180 x 180 mm)", name: "Bambu Lab A1 mini", w: 180, d: 180, h: 180, blocked: [], place: [0.7, 0.5], match: /\ba1[\s-]*mini\b/i },
  { id: "bambu-a1", label: "Bambu Lab A1 (256 x 256 mm)", name: "Bambu Lab A1", w: 256, d: 256, h: 256, blocked: [], match: /(?:\bbambu(?:\s*lab)?|\bprinter\b[^.\n]{0,20}?)\s*\ba1\b(?![\s-]*mini)|\ba1\s+(?:printer|combo)\b/i },
  { id: "bambu-p2s", label: "Bambu Lab P2S (256 x 256 mm)", name: "Bambu Lab P2S", w: 256, d: 256, h: 256, blocked: [], match: /\bp2s\b/i },
  { id: "bambu-h2s", label: "Bambu Lab H2S (340 x 320 mm)", name: "Bambu Lab H2S", w: 340, d: 320, h: 340, blocked: [], match: /\bh2s\b/i },
  { id: "bambu-h2d", label: "Bambu Lab H2D (350 x 320 mm)", name: "Bambu Lab H2D", w: 350, d: 320, h: 320, blocked: [], reach: [{ nozzle: "left", x0: 0, x1: 325 }, { nozzle: "right", x0: 25, x1: 350 }], place: [0.3, 0.5], match: /\bh2d\b/i },
  { id: "bambu-h2c", label: "Bambu Lab H2C (330 x 320 mm)", name: "Bambu Lab H2C", w: 330, d: 320, h: 320, blocked: [], reach: [{ nozzle: "left", x0: 0, x1: 325 }, { nozzle: "right", x0: 25, x1: 330 }], place: [0.3, 0.5], match: /\bh2c\b/i },
  { id: "bambu-a2l", label: "Bambu Lab A2L (330 x 320 mm)", name: "Bambu Lab A2L", w: 330, d: 320, h: 325, blocked: [], match: /\ba2l\b/i },
  { id: "prusa-mk4", label: "Prusa MK4 (250 x 210 mm)", name: "Prusa MK4", w: 250, d: 210, h: 220, blocked: [], match: /\bmk4s?\b/i },
  { id: "prusa-mk3s", label: "Prusa MK3S (250 x 210 mm)", name: "Prusa MK3S", w: 250, d: 210, h: 210, blocked: [], match: /\bmk3s?\+?\b/i },
  { id: "prusa-mini", label: "Prusa MINI (180 x 180 mm)", name: "Prusa MINI", w: 180, d: 180, h: 180, blocked: [], match: /\bprusa[\s-]*mini\+?\b/i },
  { id: "creality-ender3", label: "Creality Ender-3 / V3 (220 x 220 mm)", name: "Creality Ender-3", w: 220, d: 220, h: 250, blocked: [], match: /\bender[\s-]*3\b/i },
  { id: "creality-k1-max", label: "Creality K1 Max (300 x 300 mm)", name: "Creality K1 Max", w: 300, d: 300, h: 300, blocked: [], match: /\bk1[\s-]*max\b/i },
  { id: "creality-k1", label: "Creality K1 / K1C (220 x 220 mm)", name: "Creality K1", w: 220, d: 220, h: 250, blocked: [], match: /\bcreality[\s-]*k1c?\b|\bk1c\b/i },
  { id: "elegoo-neptune4", label: "Elegoo Neptune 4 (225 x 225 mm)", name: "Elegoo Neptune 4", w: 225, d: 225, h: 265, blocked: [], match: /\bneptune[\s-]*4\b/i },
  { id: "voron-24-300", label: "Voron 2.4 300 (300 x 300 mm)", name: "Voron 2.4 300", w: 300, d: 300, h: 275, blocked: [], match: /\bvoron(?:\s*2\.?4)?[\s-]*300\b/i },
  { id: "voron-24-350", label: "Voron 2.4 350 (350 x 350 mm)", name: "Voron 2.4 350", w: 350, d: 350, h: 325, blocked: [], match: /\bvoron(?:\s*2\.?4)?[\s-]*350\b/i },
];

/** Id and safe dimension limits (mm) for a user-customized build table. */
export const CUSTOM_BED_ID = "custom";
export const CUSTOM_BED_LIMITS = { min: 50, max: 2000 };

/** Clean one custom dimension (mm), clamped into [50, 2000], rounded to 0.1 mm. */
function cleanBedDim(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  const clamped = Math.min(CUSTOM_BED_LIMITS.max, Math.max(CUSTOM_BED_LIMITS.min, n));
  return Math.round(clamped * 10) / 10;
}

/**
 * Build a custom print-bed object with validated W x D x H mm dimensions.
 * Works everywhere a preset from BEDS works (3D Preview, fitOnBed, fitGate, and agent boundaries).
 */
export function customBed({ w = 220, d = 220, h = 250, name = "" } = {}) {
  const cw = cleanBedDim(w, 220);
  const cd = cleanBedDim(d, 220);
  const ch = cleanBedDim(h, 250);
  const dims = `${cw} x ${cd} x ${ch} mm`;
  const cleanName = String(name ?? "").trim();
  return {
    id: CUSTOM_BED_ID,
    label: cleanName ? `${cleanName} (${dims})` : `Custom (${dims})`,
    name: cleanName || `Custom build table (${dims})`,
    w: cw,
    d: cd,
    h: ch,
    blocked: [],
    custom: true,
  };
}

/**
 * Resolve a bed specification (preset id string, saved `{ id: "custom", w, d, h }` object,
 * or full bed object) into a verified bed object. Returns `fallback` when empty/unknown.
 */
export function resolveBed(spec, fallback = BEDS[0]) {
  if (!spec) return fallback;
  if (typeof spec === "string") return BEDS.find((b) => b.id === spec) ?? fallback;
  if (typeof spec === "object") {
    if (spec.id === CUSTOM_BED_ID || spec.custom) return customBed(spec);
    if (spec.id) {
      const preset = BEDS.find((b) => b.id === spec.id);
      if (preset) return preset;
    }
    if (Number.isFinite(Number(spec.w)) && Number.isFinite(Number(spec.d))) return customBed(spec);
  }
  return fallback;
}

/** Dropdown label that shows the full 3D build volume (W x D x H mm). */
export function bedVolumeLabel(bed) {
  if (!bed) return "";
  if (bed.custom) return bed.label;
  const dims = `${bed.w} x ${bed.d} x ${bed.h} mm`;
  return bed.match ? `${bed.name} (${dims})` : `Bed ${dims}`;
}

/**
 * Camera center and framing radius for the 3D preview canvas.
 * When `popout` or `fitToBed` is true, frames the full measured printer build table (W x D x H)
 * so the build plate stays cleanly sized to the printer's real dimensions instead of blowing up
 * around a small part, while still expanding if a model overhangs the plate.
 */
export function cameraFrame(bounds, bed, { popout = false, fitToBed = false, isGcode = false } = {}) {
  const min = bounds?.min ?? [0, 0, 0];
  const max = bounds?.max ?? [0, 0, 0];
  const size = bounds?.size ?? [0, 0, 0];
  const modelCx = (min[0] + max[0]) / 2;
  const modelCy = (min[1] + max[1]) / 2;
  const modelCz = (min[2] + max[2]) / 2;
  const b = resolveBed(bed, BEDS[0]);
  const x0 = isGcode ? 0 : modelCx - b.w / 2;
  const y0 = isGcode ? 0 : modelCy - b.d / 2;
  const modelRadius = Math.max(1, Math.hypot(size[0], size[1], size[2]) / 2);

  if (popout || fitToBed) {
    const cx = x0 + b.w / 2;
    const cy = y0 + b.d / 2;
    // Frame the bed footprint plus a comfortable share of build height (or full model height if taller).
    const spanX = Math.max(b.w, size[0]);
    const spanY = Math.max(b.d, size[1]);
    const frameH = Math.max(size[2], Math.min(b.h * 0.45, 130));
    const cz = min[2] + Math.min(Math.max(size[2], 20), b.h) * 0.45;
    const radius = Math.max(modelRadius, Math.hypot(spanX, spanY, frameH) / 2);
    return { cx, cy, cz, radius, x0, y0, framedToBed: true };
  }
  return { cx: modelCx, cy: modelCy, cz: modelCz, radius: modelRadius, x0, y0, framedToBed: false };
}

/** Room to leave between the part and every plate edge or blocked area (mm), for a brim, skirt or a slightly-off plate. */
export const FIT_MARGIN = 5;

/** High-contrast filament/material swatches for the 3D STL preview (Slate Grey is default). */
export const MATERIALS = [
  { id: "slate", label: "Slate Grey", rgb: [158, 168, 182] },
  { id: "charcoal", label: "Matte Charcoal", rgb: [96, 104, 118] },
  { id: "orange", label: "Bambu Orange", rgb: [232, 128, 56] },
  { id: "green", label: "Bambu Green", rgb: [78, 184, 118] },
  { id: "ivory", label: "Warm Ivory", rgb: [220, 214, 198] },
  { id: "teal", label: "Teal", rgb: [95, 212, 208] },
];

/** Models with more triangles than this aren't checked for holes (it would take too long). */
export const EDGE_CHECK_LIMIT = 200000;
/** Most G-code line pieces kept (bigger prints show their first part, and say so). */
export const MAX_SEGMENTS = 1500000;

const asBytes = (data) => (data instanceof Uint8Array ? data : new Uint8Array(data ?? new ArrayBuffer(0)));

/** The box around a list of x,y,z numbers: { min: [x,y,z], max: [x,y,z], size: [x,y,z] }. */
export function boundsOf(xyz, stride = 3) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < xyz.length; i += stride) {
    for (let k = 0; k < 3; k++) {
      const v = xyz[i + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  if (min[0] === Infinity) return { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0] };
  return { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
}

/**
 * True when the bytes look like a binary STL: an 80-byte header, a triangle count, then
 * exactly 50 bytes per triangle. (Some binary files start with the word "solid" too, so
 * the size is what decides.)
 */
export function isBinaryStl(bytes) {
  const b = asBytes(bytes);
  if (b.length < 84) return false;
  const count = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(80, true);
  return 84 + count * 50 === b.length;
}

/**
 * Read an STL model.
 * @param {ArrayBuffer|Uint8Array} data  the file's bytes
 * @returns {{ format: "binary"|"text", count: number, triangles: Float32Array, bounds, problems: string[] }}
 *   triangles: 9 numbers per triangle (x,y,z of its three corners), in millimetres
 *   problems: plain-English notes ("It has no triangles.")
 */
export function parseStl(data) {
  const b = asBytes(data);
  const problems = [];
  let format = "binary";
  let numbers;
  if (isBinaryStl(b)) {
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const count = view.getUint32(80, true);
    numbers = new Float32Array(count * 9);
    for (let t = 0; t < count; t++) {
      const at = 84 + t * 50 + 12; // skip the 12-byte normal: it's worked out again when drawing
      for (let k = 0; k < 9; k++) numbers[t * 9 + k] = view.getFloat32(at + k * 4, true);
    }
  } else {
    format = "text";
    const text = new TextDecoder().decode(b);
    if (!/^\s*solid/i.test(text)) problems.push("This doesn't look like an STL file (it isn't binary STL and doesn't start with \"solid\").");
    const found = [];
    const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi;
    for (let m = re.exec(text); m; m = re.exec(text)) found.push(Number(m[1]), Number(m[2]), Number(m[3]));
    const whole = found.length - (found.length % 9); // a cut-off last triangle is dropped
    if (whole !== found.length) problems.push("The file ends part-way through a triangle (it may be cut short).");
    numbers = Float32Array.from(found.slice(0, whole));
  }
  // Triangles with a missing or broken number are dropped (and counted).
  let bad = 0;
  let kept = 0;
  for (let t = 0; t < numbers.length / 9; t++) {
    let ok = true;
    for (let k = 0; k < 9; k++) if (!Number.isFinite(numbers[t * 9 + k])) ok = false;
    if (!ok) {
      bad++;
      continue;
    }
    if (kept !== t) numbers.copyWithin(kept * 9, t * 9, t * 9 + 9);
    kept++;
  }
  const triangles = numbers.subarray(0, kept * 9);
  if (bad) problems.push(`${bad} ${bad === 1 ? "triangle has" : "triangles have"} numbers that can't be read, so ${bad === 1 ? "it was" : "they were"} left out.`);
  if (!kept) problems.push("It has no triangles, so there's nothing to print. Export the model again.");
  return { format, count: kept, triangles, bounds: boundsOf(triangles), problems };
}

/**
 * Is the model closed (watertight)? In a closed model every edge is shared by exactly two
 * triangles. Slicers struggle with open ones (holes) and may print them wrong.
 * @returns {{ checked: boolean, openEdges: number }}  checked is false for very big models
 */
export function edgeCheck(triangles) {
  const count = Math.floor((triangles?.length ?? 0) / 9);
  if (!count || count > EDGE_CHECK_LIMIT) return { checked: false, openEdges: 0 };
  // Each corner becomes a short text key (rounded to 1/1000 mm, so tiny float noise matches).
  const key = (i) => `${Math.round(triangles[i] * 1000)},${Math.round(triangles[i + 1] * 1000)},${Math.round(triangles[i + 2] * 1000)}`;
  const edges = new Map();
  for (let t = 0; t < count; t++) {
    const c = [key(t * 9), key(t * 9 + 3), key(t * 9 + 6)];
    for (const [a, b] of [[c[0], c[1]], [c[1], c[2]], [c[2], c[0]]]) {
      if (a === b) continue; // a squashed triangle: its zero-length edge doesn't count
      const e = a < b ? `${a}|${b}` : `${b}|${a}`;
      edges.set(e, (edges.get(e) ?? 0) + 1);
    }
  }
  let openEdges = 0;
  for (const n of edges.values()) if (n !== 2) openEdges++;
  return { checked: true, openEdges };
}

/** Does a model of this size (mm) fit the bed? Returns "" when it fits, else what's too big. */
export function bedProblem(size, bed) {
  const [x, y, z] = size ?? [0, 0, 0];
  const flat = (x <= bed.w && y <= bed.d) || (y <= bed.w && x <= bed.d); // turning it 90 degrees counts
  if (!flat) return `It's wider than the ${bed.label} bed.`;
  if (z > bed.h) return `It's taller than this printer can print (${bed.h} mm).`;
  return "";
}

// ---- Will a model really fit the plate? (fitOnBed: used by the free fit check before review and the Preview tab) ----
//
// New idea used here: a "convex hull". Picture pins at every corner of the model seen from above, and a
// rubber band snapped around them: the band is the hull. The model's footprint always lies inside it, so
// a hull that stays clear of a blocked area means the model does too. The plain box around the model is
// a cruder outline: a tapered part (wide front, narrow back) can clear a corner that its box can't.
//
// The plate check then tries the places a person would put the part in the slicer: centred as the slicer
// places it, turned 180/90/270 degrees and centred, then moved (in 1 mm steps, nearest to the centre first).

/** Float noise, not a real overlap (a hundredth of a millimetre). */
const FIT_EPS = 0.01;
/** Turns to try, in the order they're suggested (180 first: it keeps the long side along the same axis). */
const TURNS = [0, 180, 90, 270];

/** The convex hull of 2D points [[x, y], ...]: its corners in order around the outline (Andrew's monotone chain). */
export function convexHull(points) {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  // cross > 0: going o -> a -> b turns left. A corner that turns right (or goes straight) isn't on the hull.
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => {
    const out = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
      out.push(p);
    }
    out.pop(); // the last point starts the other half
    return out;
  };
  return [...half(pts), ...half([...pts].reverse())];
}

/** Most corners the outline is worked out from; past this the outermost corner in each of FOOTPRINT_BINS directions is kept (and the result says so). */
export const FOOTPRINT_POINT_LIMIT = 100000;
/** How many slices of a full turn the sample keeps one corner from (the furthest out in each). */
export const FOOTPRINT_BINS = 4096;

// The 8 compass directions (E, NE, N, NW, W, SW, S, SE), in counterclockwise order.
const COMPASS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

/**
 * The model's outline seen from above: { hull, sampled }.
 * Speed-up (exact): the corners furthest out in the 8 compass directions are on the hull, and any corner strictly
 * inside the 8-sided shape they make can't be, so it's skipped before the (slower) sort. Most corners of a big
 * mesh are skipped this way. If still more than FOOTPRINT_POINT_LIMIT are left, the turn around the middle is cut into
 * FOOTPRINT_BINS thin slices and only the corner furthest out in each slice is kept (with the 8 outermost corners), so
 * no corner that sticks out is lost; `sampled` is true, as the outline may be a hair (under 0.2 mm on a 256 mm plate)
 * smaller than the real one between two kept corners.
 * @param {Float32Array|number[]} xyz  x,y,z numbers
 */
export function footprint(xyz) {
  const n = Math.floor((xyz?.length ?? 0) / 3);
  if (!n) return { hull: [], sampled: false };
  const best = COMPASS.map(() => -Infinity);
  const ext = COMPASS.map(() => null);
  for (let i = 0; i < n; i++) {
    const x = xyz[i * 3];
    const y = xyz[i * 3 + 1];
    for (let k = 0; k < 8; k++) {
      const v = COMPASS[k][0] * x + COMPASS[k][1] * y;
      if (v > best[k]) (best[k] = v), (ext[k] = [x, y]);
    }
  }
  // The 8 outermost corners, without repeats (one corner can be outermost in two directions).
  const ring = [];
  for (const p of ext) if (!ring.length || p[0] !== ring[ring.length - 1][0] || p[1] !== ring[ring.length - 1][1]) ring.push(p);
  if (ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]) ring.pop();
  const strictlyInside = (x, y) => {
    if (ring.length < 3) return false;
    for (let k = 0; k < ring.length; k++) {
      const a = ring[k];
      const b = ring[(k + 1) % ring.length];
      if ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) <= FIT_EPS) return false;
    }
    return true;
  };
  let pts = [...ring];
  for (let i = 0; i < n; i++) if (!strictlyInside(xyz[i * 3], xyz[i * 3 + 1])) pts.push([xyz[i * 3], xyz[i * 3 + 1]]);
  let sampled = false;
  if (pts.length > FOOTPRINT_POINT_LIMIT) {
    let cx = 0, cy = 0;
    for (const [x, y] of ring) (cx += x / ring.length), (cy += y / ring.length);
    const far = new Array(FOOTPRINT_BINS).fill(null);
    const dist = new Float64Array(FOOTPRINT_BINS).fill(-1);
    for (const [x, y] of pts) {
      // Math.atan2 gives the direction from the middle (-pi..pi); it picks the slice.
      const bin = Math.min(FOOTPRINT_BINS - 1, Math.floor(((Math.atan2(y - cy, x - cx) + Math.PI) / (2 * Math.PI)) * FOOTPRINT_BINS));
      const d = (x - cx) ** 2 + (y - cy) ** 2;
      if (d > dist[bin]) (dist[bin] = d), (far[bin] = [x, y]);
    }
    pts = [...ring, ...far.filter(Boolean)];
    sampled = true;
  }
  return { hull: convexHull(pts), sampled };
}

/** The model's outline seen from above (the hull's corners only). */
export const footprintOf = (xyz) => footprint(xyz).hull;

/** Points turned about Z by 0, 90, 180 or 270 degrees counterclockwise (seen from above). */
function turnPoints(pts, turn) {
  const t = { 0: ([x, y]) => [x, y], 90: ([x, y]) => [-y, x], 180: ([x, y]) => [-x, -y], 270: ([x, y]) => [y, -x] }[turn];
  return pts.map(t);
}

/** An outline turned and moved so its box is centred on 0,0, with half its width and depth. */
function centredShape(outline, turn) {
  const pts = turnPoints(outline, turn);
  // A plain loop, not Math.min(...list): spreading a very long list into a call can overflow the stack.
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of pts) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const moved = pts.map(([x, y]) => [x - cx, y - cy]);
  return { turn, pts: moved, halfW: (x1 - x0) / 2, halfD: (y1 - y0) / 2 };
}

/**
 * Does a convex outline (centred on 0,0, placed with its centre at px, py) overlap a rectangle?
 * Two convex shapes don't touch when a straight line can be drawn between them ("separating axis" test):
 * the lines worth trying are the rectangle's sides and each edge of the outline.
 */
function overlapsRect(shape, px, py, r) {
  // Move the rectangle instead of every point of the outline (same answer, less work).
  const x0 = r.x0 - px, x1 = r.x1 - px, y0 = r.y0 - py, y1 = r.y1 - py;
  if (shape.halfW <= x0 + FIT_EPS || -shape.halfW >= x1 - FIT_EPS || shape.halfD <= y0 + FIT_EPS || -shape.halfD >= y1 - FIT_EPS) return false;
  const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const pts = shape.pts;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const nx = a[1] - b[1]; // the edge's normal: at right angles to it
    const ny = b[0] - a[0];
    const len = Math.hypot(nx, ny);
    if (len < 1e-9) continue;
    let pMin = Infinity, pMax = -Infinity, rMin = Infinity, rMax = -Infinity;
    for (const p of pts) (pMin = Math.min(pMin, p[0] * nx + p[1] * ny)), (pMax = Math.max(pMax, p[0] * nx + p[1] * ny));
    for (const c of corners) (rMin = Math.min(rMin, c[0] * nx + c[1] * ny)), (rMax = Math.max(rMax, c[0] * nx + c[1] * ny));
    if (pMax <= rMin + FIT_EPS * len || rMax <= pMin + FIT_EPS * len) return false;
  }
  return true;
}

/** True when the shape, with its centre at px, py, stays `margin` mm clear of every blocked area. */
function clearOfBlocked(shape, px, py, bed, margin) {
  return (bed.blocked ?? []).every((b) => !overlapsRect(shape, px, py, { x0: b.x0 - margin, y0: b.y0 - margin, x1: b.x1 + margin, y1: b.y1 + margin }));
}

/** The x ranges one nozzle can print (two-nozzle printers), else the whole plate width. */
const reachesOf = (bed) => bed.reach ?? [{ nozzle: "", x0: 0, x1: bed.w }];
/** Where the slicer first puts a part (the plate's centre unless the profile's best_object_pos says otherwise). */
const startOf = (bed) => [bed.w * (bed.place?.[0] ?? 0.5), bed.d * (bed.place?.[1] ?? 0.5)];
/** A plain printer: one reach over the whole plate and parts start centred (then "centred" is the right word). */
export const isPlainBed = (bed) => !bed.reach && (bed.place?.[0] ?? 0.5) === 0.5 && (bed.place?.[1] ?? 0.5) === 0.5;

/** Where the centre can go so the box stays `margin` mm inside one reach of the plate: { lo: [x, y], hi: [x, y] }, or null. */
function centreRange(shape, bed, margin, reach = reachesOf(bed)[0]) {
  const lo = [reach.x0 + margin + shape.halfW, margin + shape.halfD];
  const hi = [reach.x1 - margin - shape.halfW, bed.d - margin - shape.halfD];
  return lo[0] <= hi[0] + FIT_EPS && lo[1] <= hi[1] + FIT_EPS ? { lo, hi } : null;
}

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

/** Steps of 1 mm out from `from` (moved inside lo..hi first) to lo and hi, both ends included. */
function stepsAround(from, lo, hi) {
  const c = clamp(from, lo, hi);
  const out = [c];
  for (let k = 1; c - k > lo || c + k < hi; k++) {
    if (c + k < hi) out.push(c + k);
    if (c - k > lo) out.push(c - k);
  }
  if (!out.includes(lo)) out.push(lo);
  if (!out.includes(hi)) out.push(hi);
  return out;
}

/** The first place the shape fits (where the slicer starts it first, then moved, nearest to that spot), or null. */
function findSpot(shapes, bed, margin, { moves = true } = {}) {
  const [sx, sy] = startOf(bed);
  const ok = (s, x, y) => clearOfBlocked(s, x, y, bed, margin);
  const inside = (r, x, y) => x >= r.lo[0] - FIT_EPS && x <= r.hi[0] + FIT_EPS && y >= r.lo[1] - FIT_EPS && y <= r.hi[1] + FIT_EPS;
  // A plain bed: every turn at the slicer's own spot first ("just turn it"). On other beds the note gives an exact
  // position anyway, so turning isn't worth it when moving the part unturned works.
  if (isPlainBed(bed)) {
    for (const s of shapes) {
      for (const reach of reachesOf(bed)) {
        const r = centreRange(s, bed, margin, reach);
        if (r && inside(r, sx, sy) && ok(s, sx, sy)) return { shape: s, x: sx, y: sy, reach };
      }
    }
  }
  if (!moves) return null;
  for (const s of shapes) {
    for (const reach of reachesOf(bed)) {
      const range = centreRange(s, bed, margin, reach);
      if (!range) continue;
      const xs = stepsAround(sx, range.lo[0], range.hi[0]);
      const ys = stepsAround(sy, range.lo[1], range.hi[1]);
      const spots = [];
      for (const x of xs) for (const y of ys) spots.push([x, y, (x - sx) ** 2 + (y - sy) ** 2]);
      spots.sort((a, b) => a[2] - b[2]);
      for (const [x, y] of spots) if (ok(s, x, y)) return { shape: s, x, y, reach };
    }
  }
  return null;
}

const mm = (n) => `${(Math.round(n * 10) / 10).toFixed(1)}`;

/** "the front-left 18 x 28 mm area" for each blocked area of a bed, joined with "and". */
export function blockedText(bed) {
  return (bed.blocked ?? []).map((b) => `the ${b.where ? `${b.where} ` : ""}${b.x1 - b.x0} x ${b.y1 - b.y0} mm area`).join(" and ");
}

/** True when the front of the placed shape is clearly narrower than its back (a tapered part's narrow end). */
function narrowEndAtFront(shape) {
  const widthNear = (atY) => {
    let lo = Infinity, hi = -Infinity;
    for (const p of shape.pts) if (Math.abs(p[1] - atY) <= 1) (lo = Math.min(lo, p[0])), (hi = Math.max(hi, p[0]));
    return hi > lo ? hi - lo : 0;
  };
  return widthNear(-shape.halfD) < widthNear(shape.halfD) - 1;
}

/** What to do in the slicer to place the part like `spot`, in plain words ("" when the slicer's own placement is fine). */
function placementText(spot, bed, margin) {
  const s = spot.shape;
  const steps = [];
  if (s.turn === 180) steps.push(`turn it 180 degrees about Z${narrowEndAtFront(s) ? " so the narrow end faces the front" : " so the back faces the front"}`);
  else if (s.turn) steps.push(`turn it ${s.turn} degrees counterclockwise about Z (seen from above)`);
  if (!isPlainBed(bed)) {
    // Where the slicer puts it by itself, unturned: nothing to do (the slicer also picks the nozzle).
    const [sx, sy] = startOf(bed);
    if (!s.turn && Math.abs(spot.x - sx) <= FIT_EPS && Math.abs(spot.y - sy) <= FIT_EPS) return "";
    // The slicer doesn't simply centre parts here (or one nozzle can't reach the whole plate): say exactly where.
    steps.push(`place it so its left edge is ${mm(spot.x - s.halfW)} mm from the left side of the plate and its front edge ${mm(spot.y - s.halfD)} mm from the front`);
    const nozzle = spot.reach?.nozzle ? `, and print it with the ${spot.reach.nozzle} nozzle (it reaches ${spot.reach.x0} to ${spot.reach.x1} mm across)` : "";
    return `In the slicer, ${steps.join(", then ")}${nozzle}.`;
  }
  const dx = spot.x - bed.w / 2;
  const dy = spot.y - bed.d / 2;
  if (dy > FIT_EPS) steps.push(`move it back ${mm(dy)} mm so its front edge is at least ${mm(spot.y - s.halfD)} mm from the front of the plate`);
  if (dy < -FIT_EPS) steps.push(`move it forward ${mm(-dy)} mm so its back edge is at least ${mm(bed.d - spot.y - s.halfD)} mm from the back of the plate`);
  if (dx > FIT_EPS) steps.push(`move it right ${mm(dx)} mm so its left edge is at least ${mm(spot.x - s.halfW)} mm from the left side of the plate`);
  if (dx < -FIT_EPS) steps.push(`move it left ${mm(-dx)} mm so its right edge is at least ${mm(bed.w - spot.x - s.halfW)} mm from the right side of the plate`);
  if (!steps.length) return "";
  const text = steps.join(", then ");
  const centred = Math.abs(dx) <= FIT_EPS && Math.abs(dy) <= FIT_EPS;
  // Moved: say how far it stays from the blocked area too (with no margin left, it only just clears it).
  const clear = !centred && bed.blocked?.length ? `; that keeps it clear of ${blockedText(bed)}${margin > 0 ? ` by at least ${margin} mm` : ", with no room to spare"}` : "";
  return `In the slicer, ${text}${centred ? " (keep it centred on the plate)" : ""}${clear}.`;
}

/**
 * Will this model print on this bed? Measures the real triangles (not anyone's notes).
 * @param {Float32Array|number[]} xyz  x,y,z numbers (parseStl's triangles, or a model's corners)
 * @param {object} bed  an entry of BEDS
 * @param {{ margin?: number, outline?: number[][], sampled?: boolean }} [o]  margin: mm to keep clear (FIT_MARGIN);
 *   outline + sampled: a footprint() already worked out (the Preview tab keeps it while the bed changes)
 * @returns {{ fits: boolean, size: number[], bed: object, margin: number, reason?: "empty"|"tall"|"big"|"blocked",
 *   problem?: string, turn?: number, moved?: boolean, tight?: boolean, spare?: number, note?: string, alternative?: string }}
 *   note: what to do in the slicer ("" when the slicer's own centred placement is fine)
 *   tight: it only fits with less than `margin` to spare; spare: mm to the nearest plate edge where it's placed
 *   sampled: the model has so many corners that its outline came from a sample (see footprint)
 *   unsure: sampled and tight together: it may not fit, so it isn't a pass (a person checks it in the slicer)
 *   nozzle: on a two-nozzle printer, the nozzle that can reach it ("left" / "right")
 */
export function fitOnBed(xyz, bed, { margin = FIT_MARGIN, outline = null, sampled = false } = {}) {
  const size = boundsOf(xyz ?? []).size;
  let hull = outline;
  if (!hull && xyz?.length) ({ hull, sampled } = footprint(xyz));
  const base = { size, bed, margin, sampled };
  if (!xyz?.length) return { ...base, fits: false, reason: "empty", problem: "It has no triangles, so there's nothing to measure." };
  if (size[2] > bed.h + FIT_EPS) return { ...base, fits: false, reason: "tall", problem: `It's ${mm(size[2])} mm tall, but ${bed.name ?? bed.label} prints at most ${bed.h} mm high.` };
  const shapes = TURNS.map((t) => centredShape(hull, t));
  // The safety margin first; then with no margin at all ("it fits, but only just").
  for (const m of margin > 0 ? [margin, 0] : [0]) {
    const spot = findSpot(shapes, bed, m);
    if (!spot) continue;
    const s = spot.shape;
    const spare = Math.min(spot.x - s.halfW - spot.reach.x0, spot.reach.x1 - spot.x - s.halfW, spot.y - s.halfD, bed.d - spot.y - s.halfD);
    const tight = m < margin;
    let note = placementText(spot, bed, m);
    // Turned: say too whether moving it (without turning) also works, so the person can pick.
    let alternative = "";
    if (s.turn) {
      const plain = findSpot([shapes[0]], bed, m);
      if (plain) alternative = placementText(plain, bed, m).replace(/^In the slicer, /, "Or, without turning it, ");
    }
    if (tight) note = `${note ? `${note} ` : ""}It only fits with less than the ${margin} mm safety margin (${mm(Math.max(0, spare))} mm to the nearest plate edge), so turn off the brim and skirt.`;
    // A sampled outline is a hair smaller than the real one: "only just fits" can't be trusted, so it's left to a person.
    const unsure = tight && sampled;
    if (unsure) note += " Its outline was worked out from a sample (a very big model), so check the fit in the slicer before printing.";
    const [sx, sy] = startOf(bed);
    return { ...base, fits: true, unsure, turn: s.turn, moved: spot.x !== sx || spot.y !== sy, nozzle: spot.reach.nozzle || undefined, tight, spare, note, alternative };
  }
  const anyFits = shapes.some((s) => reachesOf(bed).some((r) => centreRange(s, bed, 0, r)));
  const widest = Math.max(...reachesOf(bed).map((r) => r.x1 - r.x0));
  const what = bed.reach ? `area one nozzle can reach (${widest} x ${bed.d} mm)` : `${bed.w} x ${bed.d} mm plate`;
  if (!anyFits) return { ...base, fits: false, reason: "big", problem: `It's ${mm(size[0])} x ${mm(size[1])} mm across, bigger than the ${what} whichever way it's turned.` };
  return { ...base, fits: false, reason: "blocked", problem: `It always covers ${blockedText(bed)} where this printer can't print, whichever way it's turned (0, 90, 180, 270 degrees) or moved on the plate.` };
}

/** One line for a readout: "Fits Bambu Lab P1S" / "Fits Bambu Lab P1S if turned..." / the problem. */
export function fitSummary(fit) {
  if (!fit.fits) return fit.problem;
  const who = fit.bed.name ?? fit.bed.label;
  if (fit.unsure) return `Might fit ${who} (check in the slicer): ${fit.note}`;
  if (!fit.note) return `Fits ${who} where the slicer places it (${mm(fit.spare)} mm to the nearest edge)`;
  return `Fits ${who} only if placed right: ${fit.note}`;
}

/** "1h 2m 3s", "34m 5s", "1d 2h" (as slicers write it) -> seconds, or null. */
export function durationSeconds(text) {
  const t = String(text ?? "").trim();
  if (/^\d+(\.\d+)?$/.test(t)) return Math.round(Number(t)); // Cura writes plain seconds
  let total = 0;
  let found = false;
  for (const m of t.matchAll(/(\d+(?:\.\d+)?)\s*([dhms])/gi)) {
    found = true;
    total += Number(m[1]) * { d: 86400, h: 3600, m: 60, s: 1 }[m[2].toLowerCase()];
  }
  return found ? Math.round(total) : null;
}

/** Seconds -> "2h 05m" or "34m" (for the readout). */
export function formatDuration(seconds) {
  if (seconds == null || !Number.isFinite(seconds)) return "";
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return h ? `${h}h ${String(m).padStart(2, "0")}m` : `${Math.max(1, m)}m`;
}

/**
 * What the slicer wrote about the print in its comments (PrusaSlicer, OrcaSlicer, Bambu Studio, Cura).
 * @returns {{ seconds: number|null, grams: number|null, metres: number|null }}
 */
export function gcodeEstimates(text) {
  const s = String(text ?? "");
  const first = (patterns) => {
    for (const re of patterns) {
      const m = s.match(re);
      if (m) return m[1].trim();
    }
    return null;
  };
  const time = first([/;\s*estimated printing time[^=\n]*=\s*([^\n]+)/i, /;\s*total estimated time:\s*([^\n;]+)/i, /;\s*model printing time:\s*([^\n;]+)/i, /;TIME:(\d+)/]);
  const grams = first([/;\s*total filament (?:used|weight) \[g\]\s*[=:]\s*([\d.]+)/i, /;\s*filament used \[g\]\s*[=:]\s*([\d.]+)/i]);
  const mm = first([/;\s*filament used \[mm\]\s*[=:]\s*([\d.]+)/i]);
  const curaM = first([/;Filament used:\s*([\d.]+)m/i]);
  return {
    seconds: time == null ? null : durationSeconds(time),
    grams: grams == null ? null : Number(grams),
    metres: mm != null ? Number(mm) / 1000 : curaM != null ? Number(curaM) : null,
  };
}

/**
 * Read G-code: the lines the nozzle prints (where plastic comes out), grouped into layers.
 * Travel moves (no plastic) are left out. Understands G0/G1 (and G2/G3 arcs, drawn straight),
 * G90/G91 (absolute/relative moves), M82/M83 (absolute/relative extruder), G92 and G20/G21 (inches/mm).
 * @returns {{ layers: { z: number, segments: Float32Array }[], bounds, segmentCount: number, cut: boolean, estimates, problems: string[] }}
 *   segments: 4 numbers per printed line piece (x1, y1, x2, y2), at that layer's height z
 */
export function parseGcode(text) {
  const s = String(text ?? "");
  const pos = { x: 0, y: 0, z: 0, e: 0 };
  let relative = false;
  let relativeE = false;
  let scale = 1; // 25.4 after G20 (inches)
  const layers = [];
  const byHeight = new Map(); // height key -> layer, to find a layer again quickly
  let layer = null;
  let segmentCount = 0;
  let cut = false;
  const ext = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  const grow = (x, y, z) => {
    for (const [k, v] of [[0, x], [1, y], [2, z]]) {
      if (v < ext.min[k]) ext.min[k] = v;
      if (v > ext.max[k]) ext.max[k] = v;
    }
  };
  for (const raw of s.split("\n")) {
    const line = raw.split(";")[0].trim().toUpperCase();
    if (!line) continue;
    const words = line.split(/\s+/);
    const code = words[0];
    if (code === "G90") {
      relative = false;
      relativeE = false;
    } else if (code === "G91") {
      relative = true;
      relativeE = true;
    } else if (code === "M82") relativeE = false;
    else if (code === "M83") relativeE = true;
    else if (code === "G20") scale = 25.4;
    else if (code === "G21") scale = 1;
    else if (code === "G92") {
      for (const w of words.slice(1)) if (w[0] === "E") pos.e = Number(w.slice(1)) || 0;
    } else if (code === "G0" || code === "G1" || code === "G00" || code === "G01" || code === "G2" || code === "G3" || code === "G02" || code === "G03") {
      const next = { ...pos };
      let eMove = 0;
      for (const w of words.slice(1)) {
        const v = Number(w.slice(1));
        if (!Number.isFinite(v)) continue;
        const axis = w[0];
        if (axis === "X") next.x = relative ? pos.x + v * scale : v * scale;
        else if (axis === "Y") next.y = relative ? pos.y + v * scale : v * scale;
        else if (axis === "Z") next.z = relative ? pos.z + v * scale : v * scale;
        else if (axis === "E") {
          eMove = relativeE ? v : v - pos.e;
          next.e = relativeE ? pos.e + v : v;
        }
      }
      const moved = next.x !== pos.x || next.y !== pos.y;
      if (eMove > 0 && moved) {
        if (segmentCount >= MAX_SEGMENTS) cut = true;
        else {
          // A new layer starts when plastic comes out at a new height (heights match to 1/1000 mm).
          const zKey = Math.round(next.z * 1000);
          if (!layer || layer.key !== zKey) {
            layer = byHeight.get(zKey);
            if (!layer) {
              layer = { key: zKey, z: next.z, list: [] };
              byHeight.set(zKey, layer);
              layers.push(layer);
            }
          }
          layer.list.push(pos.x, pos.y, next.x, next.y);
          segmentCount++;
          grow(pos.x, pos.y, next.z);
          grow(next.x, next.y, next.z);
        }
      }
      Object.assign(pos, next);
    }
  }
  layers.sort((a, b) => a.z - b.z);
  const problems = [];
  if (!segmentCount) problems.push("No printed lines were found in this G-code (only moves without plastic, or it's empty).");
  if (cut) problems.push(`It's very big: only the first ${MAX_SEGMENTS.toLocaleString("en-US")} printed lines are shown.`);
  const bounds = ext.min[0] === Infinity ? boundsOf([]) : { min: ext.min, max: ext.max, size: [ext.max[0] - ext.min[0], ext.max[1] - ext.min[1], ext.max[2] - ext.min[2]] };
  return { layers: layers.map((l) => ({ z: l.z, segments: Float32Array.from(l.list) })), bounds, segmentCount, cut, estimates: gcodeEstimates(s), problems };
}

/**
 * A 3D point as seen from an angle: turned `yaw` radians around the up (Z) axis, then
 * tilted `pitch` radians (0 = from the side, pi/2 = from straight above).
 * @returns {[number, number, number]}  [right, up, depth] (a bigger depth is further away)
 */
export function toView(x, y, z, yaw, pitch) {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const x1 = x * cy - y * sy;
  const y1 = x * sy + y * cy;
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  return [x1, z * cp + y1 * sp, y1 * cp - z * sp];
}

/** Which file types the 3D preview shows. */
export const is3dFile = (path) => /\.(stl|gcode)$/i.test(String(path ?? ""));

// Two-light studio rig in screen space (+x right, +y down, -z toward viewer): upper-left key + right fill.
const KEY_LIGHT = [-0.45, -0.62, -0.64];
const FILL_LIGHT = [0.55, 0.25, -0.79];
const HALF_VEC = [-0.264, -0.364, -0.893]; // halfway between KEY_LIGHT and view (0, 0, -1)

/**
 * Rasterize an STL triangle mesh into an RGBA pixel buffer with an exact per-pixel Z-buffer.
 * Unlike centroid sorting ("painter's method"), every pixel keeps the closest surface depth, so
 * interior cutouts and back walls never bleed through thin solid outer walls.
 *
 * @param {Float32Array} triangles  9 floats per triangle (x,y,z of its three corners)
 * @param {number} count            number of triangles
 * @param {number} width            output buffer width in pixels
 * @param {number} height           output buffer height in pixels
 * @param {(x: number, y: number, z: number) => [number, number, number]} at  projects 3D point -> [sx, sy, depth] (smaller depth is closer)
 * @param {[number, number, number]} [baseRgb]  surface colour [r, g, b]
 * @param {{ cap?: number, depthScale?: number, rgbaBuf?: Uint8ClampedArray, zbuf?: Float32Array }} [opts]
 * @returns {{ rgba: Uint8ClampedArray, zbuf: Float32Array, drawn: number }}
 */
export function rasterizeModel(triangles, count, width, height, at, baseRgb = MATERIALS[0].rgb, opts = {}) {
  const w = Math.max(0, Math.floor(width));
  const h = Math.max(0, Math.floor(height));
  const nPix = w * h;
  const rgba = opts.rgbaBuf && opts.rgbaBuf.length === nPix * 4 ? opts.rgbaBuf : new Uint8ClampedArray(nPix * 4);
  const zbuf = opts.zbuf && opts.zbuf.length === nPix ? opts.zbuf : new Float32Array(nPix);
  rgba.fill(0);
  zbuf.fill(Infinity);
  if (!w || !h || !count) return { rgba, zbuf, drawn: 0 };

  const cap = Math.max(1, opts.cap ?? 60000);
  const depthScale = opts.depthScale ?? 1;
  const every = Math.max(1, Math.ceil(count / cap));
  const [br, bg, bb] = baseRgb;
  let drawn = 0;

  for (let i = 0; i < count; i += every) {
    const o = i * 9;
    const p0 = at(triangles[o], triangles[o + 1], triangles[o + 2]);
    const p1 = at(triangles[o + 3], triangles[o + 4], triangles[o + 5]);
    const p2 = at(triangles[o + 6], triangles[o + 7], triangles[o + 8]);
    let x0 = p0[0], y0 = p0[1], z0 = p0[2];
    let x1 = p1[0], y1 = p1[1], z1 = p1[2];
    let x2 = p2[0], y2 = p2[1], z2 = p2[2];

    let area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (Math.abs(area) < 1e-4) continue;

    // Isotropic view-space normal (all three axes in pixel units) flipped toward the viewer (-z)
    // so mixed-winding STL exports stay solid and crisp.
    const ax = x1 - x0, ay = y1 - y0, az = (z1 - z0) * depthScale;
    const bx = x2 - x0, by = y2 - y0, bz = (z2 - z0) * depthScale;
    let nx = ay * bz - az * by;
    let ny = az * bx - ax * bz;
    let nz = ax * by - ay * bx;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    nx /= nLen; ny /= nLen; nz /= nLen;
    if (nz > 0) { nx = -nx; ny = -ny; nz = -nz; }

    const key = Math.max(0, nx * KEY_LIGHT[0] + ny * KEY_LIGHT[1] + nz * KEY_LIGHT[2]);
    const fill = Math.max(0, nx * FILL_LIGHT[0] + ny * FILL_LIGHT[1] + nz * FILL_LIGHT[2]);
    const spec = Math.pow(Math.max(0, nx * HALF_VEC[0] + ny * HALF_VEC[1] + nz * HALF_VEC[2]), 18) * 0.18;
    const shade = 0.24 + 0.64 * key + 0.22 * fill;
    const r = Math.min(255, Math.round(br * shade + 255 * spec));
    const g = Math.min(255, Math.round(bg * shade + 255 * spec));
    const b = Math.min(255, Math.round(bb * shade + 255 * spec));

    if (area < 0) {
      let tmp = x1; x1 = x2; x2 = tmp;
      tmp = y1; y1 = y2; y2 = tmp;
      tmp = z1; z1 = z2; z2 = tmp;
      area = -area;
    }

    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const maxX = Math.min(w - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const maxY = Math.min(h - 1, Math.ceil(Math.max(y0, y1, y2)));
    if (minX > maxX || minY > maxY) continue;

    const invArea = 1 / area;
    const eps = -1e-5 * area;
    const e0dx = -(y2 - y1), e0dy = x2 - x1;
    const e1dx = -(y0 - y2), e1dy = x0 - x2;
    const e2dx = -(y1 - y0), e2dy = x1 - x0;
    const sx = minX + 0.5, sy = minY + 0.5;
    let e0Row = (x2 - x1) * (sy - y1) - (y2 - y1) * (sx - x1);
    let e1Row = (x0 - x2) * (sy - y2) - (y0 - y2) * (sx - x2);
    let e2Row = (x1 - x0) * (sy - y0) - (y1 - y0) * (sx - x0);
    let zRow = (e0Row * z0 + e1Row * z1 + e2Row * z2) * invArea;
    const dzdx = (e0dx * z0 + e1dx * z1 + e2dx * z2) * invArea;
    const dzdy = (e0dy * z0 + e1dy * z1 + e2dy * z2) * invArea;

    for (let py = minY; py <= maxY; py++) {
      let e0 = e0Row, e1 = e1Row, e2 = e2Row, z = zRow;
      let idx = py * w + minX;
      for (let px = minX; px <= maxX; px++, idx++) {
        if (e0 >= eps && e1 >= eps && e2 >= eps && z < zbuf[idx]) {
          zbuf[idx] = z;
          const p = idx * 4;
          rgba[p] = r;
          rgba[p + 1] = g;
          rgba[p + 2] = b;
          rgba[p + 3] = 255;
        }
        e0 += e0dx; e1 += e1dx; e2 += e2dx; z += dzdx;
      }
      e0Row += e0dy; e1Row += e1dy; e2Row += e2dy; zRow += dzdy;
    }
    drawn++;
  }
  return { rgba, zbuf, drawn };
}

/** Curated FDM / Bambu Studio slicer presets (F6 & U5). */
export const SLICER_PRESETS = [
  { id: "standard-020", label: "0.20 mm Standard (PLA)", layerMm: 0.2, walls: 2, infill: "15% Gyroid", nozzleC: 220, bedC: 55, note: "Balanced speed and strength for everyday PLA parts." },
  { id: "optimal-016", label: "0.16 mm Optimal (PLA)", layerMm: 0.16, walls: 3, infill: "15% Gyroid", nozzleC: 220, bedC: 55, note: "Cleaner curves and overhangs; slightly longer print." },
  { id: "fine-012", label: "0.12 mm Fine Detail", layerMm: 0.12, walls: 3, infill: "15% Gyroid", nozzleC: 215, bedC: 55, note: "Best for small lettering, threads, or thin details." },
  { id: "draft-024", label: "0.24 mm Draft Fast", layerMm: 0.24, walls: 2, infill: "10% Grid", nozzleC: 220, bedC: 55, note: "Quick fit-check prototypes." },
  { id: "strength-petg", label: "0.20 mm Strength (PETG)", layerMm: 0.2, walls: 4, infill: "25% Gyroid", nozzleC: 255, bedC: 70, note: "Load-bearing brackets, stands, and heat-resistant parts." },
];

/**
 * Pure (F6): filter STL triangles to those whose centroid Z <= zMax for cutaway slice inspection.
 * Returns `{ triangles, count }`.
 */
export function sliceCutaway(triangles, zMax) {
  const count = Math.floor((triangles?.length ?? 0) / 9);
  if (!count || !Number.isFinite(zMax)) return { triangles: triangles ?? new Float32Array(0), count };
  const out = new Float32Array(count * 9);
  let kept = 0;
  for (let i = 0; i < count; i++) {
    const o = i * 9;
    const cz = (triangles[o + 2] + triangles[o + 5] + triangles[o + 8]) / 3;
    if (cz <= zMax + 1e-4) {
      out.set(triangles.subarray(o, o + 9), kept * 9);
      kept++;
    }
  }
  return { triangles: out.subarray(0, kept * 9), count: kept };
}

/**
 * Pure (F6 & U5): instant $0 printability & Bambu Studio pre-flight check on a parsed STL model.
 * Evaluates build-table fit, watertight edges, steep overhangs (>45 deg above plate), thin features,
 * and first-layer bed contact area.
 */
export function checkPrintability(model, bed, { edges = null, outline = null, sampled = false, presetId = SLICER_PRESETS[0].id } = {}) {
  const b = resolveBed(bed, BEDS[0]);
  const preset = SLICER_PRESETS.find((p) => p.id === presetId) ?? SLICER_PRESETS[0];
  const tris = model?.triangles ?? new Float32Array(0);
  const count = Math.floor(tris.length / 9);
  const bounds = model?.bounds ?? boundsOf(tris);
  const [sx, sy, sz] = bounds.size;
  const minZ = bounds.min[2];

  const checks = [];
  const fit = fitOnBed(tris, b, { outline: outline ?? undefined, sampled });
  checks.push({
    label: "Build table fit",
    status: !fit.fits ? "fail" : fit.tight ? "warn" : "ok",
    detail: `${sx.toFixed(1)} x ${sy.toFixed(1)} x ${sz.toFixed(1)} mm on ${b.name} (${b.w} x ${b.d} x ${b.h} mm) — ${fitSummary(fit)}.`,
  });

  const ec = edges ?? edgeCheck(tris);
  checks.push({
    label: "Watertight mesh",
    status: !ec.checked ? "warn" : ec.openEdges > 0 ? "fail" : "ok",
    detail: !ec.checked
      ? "Skipped hole scan (very large mesh). Check Repair in Bambu Studio if needed."
      : ec.openEdges > 0
        ? `${ec.openEdges.toLocaleString("en-US")} open edges found (non-manifold holes). Fix in OpenSCAD or run Fix Model in Bambu Studio.`
        : "Closed manifold mesh (0 open edges).",
  });

  // Scan overhangs (downward-facing triangles above first layer steeper than 45 deg) and base contact area.
  const step = Math.max(1, Math.ceil(count / 40000));
  let totalArea = 0;
  let overhangArea = 0;
  let baseArea = 0;
  for (let i = 0; i < count; i += step) {
    const o = i * 9;
    const x0 = tris[o], y0 = tris[o + 1], z0 = tris[o + 2];
    const x1 = tris[o + 3], y1 = tris[o + 4], z1 = tris[o + 5];
    const x2 = tris[o + 6], y2 = tris[o + 7], z2 = tris[o + 8];
    const ax = x1 - x0, ay = y1 - y0, az = z1 - z0;
    const bx = x2 - x0, by = y2 - y0, bz = z2 - z0;
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-6) continue;
    const area = 0.5 * len;
    totalArea += area;
    const zNorm = nz / len;
    const avgZ = (z0 + z1 + z2) / 3;
    const maxTriZ = Math.max(z0, z1, z2);
    if (maxTriZ <= minZ + 0.35 && Math.abs(zNorm) > 0.85) {
      baseArea += area;
    } else if (avgZ > minZ + 0.6 && zNorm < -0.707) {
      // Normal points downward steeper than 45 deg from vertical.
      overhangArea += area;
    }
  }
  const overhangPct = totalArea > 0 ? Math.round((overhangArea / totalArea) * 100) : 0;
  const baseRatio = sx * sy > 0 ? baseArea / (sx * sy) : 0;

  checks.push({
    label: "Overhangs (>45 deg)",
    status: overhangPct >= 8 ? "warn" : "ok",
    detail: overhangPct >= 8
      ? `About ${overhangPct}% of surface area has steep overhangs above the plate. Enable Tree (auto) supports or re-orient flattest face down in Bambu Studio.`
      : overhangPct > 0
        ? `Minor overhangs (~${overhangPct}%). Usually prints cleanly without supports.`
        : "No steep overhangs detected.",
  });

  const minDim = Math.min(sx, sy, sz);
  checks.push({
    label: "Wall / feature thickness",
    status: minDim < 0.8 ? "fail" : minDim < 1.6 ? "warn" : "ok",
    detail: minDim < 0.8
      ? `Smallest dimension is ${minDim.toFixed(2)} mm (under 2 nozzle widths for a 0.4 mm nozzle) — likely fragile or skipped when slicing.`
      : minDim < 1.6
        ? `Thin feature (${minDim.toFixed(2)} mm). Use ${preset.walls >= 3 ? preset.label : "3+ walls or 0.16 mm layer height"} for strength.`
        : `Overall dimensions (${minDim.toFixed(1)} mm minimum span) are well above 0.4 mm nozzle limits.`,
  });

  checks.push({
    label: "Bed adhesion / first layer",
    status: baseRatio < 0.08 ? "warn" : "ok",
    detail: baseRatio < 0.08
      ? "Small bottom contact area on the build plate. Add an Outer Brim (5 mm) in Bambu Studio or lay the widest flat face down."
      : "Good flat base contact with the build plate.",
  });

  const hasFail = checks.some((c) => c.status === "fail");
  const hasWarn = checks.some((c) => c.status === "warn");
  const verdict = hasFail ? "Fix before printing" : hasWarn ? "Slice with care" : "Ready to slice";

  const bambuChecklist = [
    `Printer profile: ${b.name} (${b.w} x ${b.d} x ${b.h} mm)`,
    `Recommended preset: ${preset.label} — ${preset.walls} wall loops, ${preset.infill}, nozzle ${preset.nozzleC} C / bed ${preset.bedC} C`,
    fit.fits && fit.note
      ? `Placement: ${fit.note}`
      : fit.fits && fit.turn
        ? `Placement: rotate ${fit.turn} deg${fit.tight ? " (tight fit: disable skirt/brim)" : ""}`
        : fit.fits
          ? `Placement: centered on plate${fit.tight ? " (tight fit: disable skirt/brim)" : ""}`
          : "Placement: resize or split model to fit plate",
    overhangPct >= 8 ? "Supports: turn on Support -> Tree (auto), threshold 30 deg" : "Supports: not needed (verify preview in Bambu Studio)",
    baseRatio < 0.08 && !fit.tight ? "Adhesion: enable Outer Brim (5 mm)" : "Adhesion: standard clean plate (no brim needed unless warping)",
  ];

  return { verdict, preset, fit, overhangPct, baseRatio, checks, bambuChecklist };
}
