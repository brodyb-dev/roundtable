// print3d.js – reading 3D-print files for the Preview tab (no extra packages).
//
// Pure functions only (no screen), so each one is tested in tests/print3d.test.js:
//   parseStl(bytes)    a 3D model (.stl, binary or text) -> triangles, size, "is it closed?"
//   parseGcode(text)   printer instructions (.gcode) -> the lines it prints, layer by layer,
//                      plus the time and filament the slicer wrote at the top
//   toView(...)        turn a 3D point into a point on the screen for a given angle
// src/ui/preview3d.js draws them on a <canvas>.
//
// New idea used here: typed arrays (Float32Array, DataView). They hold plain numbers in one
// block of memory, which is how binary files are laid out, and they use far less memory
// than a normal array of numbers (a 25 MB model would otherwise slow a small laptop down).

/** Print beds the person can pick (millimetres). w x d is the plate, h the most height. */
export const BEDS = [
  { id: "220", label: "220 x 220 mm", w: 220, d: 220, h: 250 },
  { id: "256", label: "256 x 256 mm", w: 256, d: 256, h: 256 },
];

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
