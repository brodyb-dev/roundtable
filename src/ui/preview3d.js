// preview3d.js – the Preview tab for 3D printing: a turnable view of a .stl model or a
// .gcode print, drawn on a <canvas> (no extra packages, no graphics card needed).
//
// The file reading and software Z-buffer are in src/lib/print3d.js (pure, tested). This file draws:
//   - a model: its triangles, lit by a two-light studio rig and occluded per pixel (so inner cutouts
//     never show through solid outer walls), or as a wireframe
//   - G-code: the printed lines of each layer, up to the layer picked on the slider
//   - the print bed as a grid, the size in mm, and whether it fits the printer (print3d.js fitOnBed: the same
//     measured check the run uses before review, so the two never disagree)
// Drag (or the arrow keys) to turn it; the wheel (or + and -) zooms.

import { h, icon, downloadBlob } from "./dom.js";
import { parseStl, parseGcode, edgeCheck, bedProblem, fitOnBed, fitSummary, footprint, formatDuration, toView, rasterizeModel, BEDS, MATERIALS } from "../lib/print3d.js";
import "../styles/preview3d.css";

/** Most triangles or line pieces drawn per picture (fewer while dragging), so small laptops keep up. */
const DRAW_CAP = 60000;
const DRAG_CAP = 12000;

// The last file read, so redrawing the Workspace doesn't read and parse it again.
let cached = { key: "", data: null };
// How each file was being looked at (angle, zoom, layer, bed, material), so a redraw keeps it.
const views = new Map();
// Reusable scratch canvas + typed arrays for Z-buffer rasterization (avoids allocating every drag frame).
const rasterScratch = { canvas: null, rgba: null, zbuf: null };
// Unique id counter so two simultaneous previews of the same G-code never share a DOM id.
let nextSliderId = 1;

const defaultView = () => ({ yaw: -0.7, pitch: 0.55, zoom: 1, wire: false, bed: BEDS[0].id, material: MATERIALS[0].id, layer: null });

/** A CSS colour from the theme ("--dendrite") as [r, g, b]. */
function themeRgb(name, fallback) {
  const text = getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  const m = text.match(/^#([0-9a-f]{6})$/i);
  if (!m) return [95, 212, 208];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const rgba = ([r, g, b], a = 1) => `rgba(${r}, ${g}, ${b}, ${a})`;

/** Read and parse a file (cached by name, size and time, so an unchanged file is read once). */
async function load(io, folder, path, stamp) {
  const key = `${folder}/${path}:${stamp}`;
  if (cached.key === key) return cached.data;
  const buffer = await io.readBytes(folder, path);
  let data;
  if (/\.stl$/i.test(path)) {
    const model = parseStl(buffer);
    // outline: the model seen from above, worked out once (the fit check reuses it when the bed changes)
    data = { kind: "stl", ...model, edges: edgeCheck(model.triangles), footprint: footprint(model.triangles), buffer };
  } else {
    data = { kind: "gcode", ...parseGcode(new TextDecoder().decode(buffer)), buffer };
  }
  cached = { key, data };
  return data;
}

/**
 * The 3D preview for one file.
 * @param {{ io: object, folder: string, path: string, stamp?: string, canOpen?: boolean, compact?: boolean, onMessage?: (text: string) => void }} o
 *   io: the project file system (projectIO()); stamp: size and time, so a changed file is read again
 *   canOpen: show "Open in Bambu Studio" and "Open in slicer" (desktop app only)
 *   compact: sleeker height for inline preview inside a Result card
 * @returns {HTMLElement}
 */
export function preview3dPanel({ io, folder, path, stamp = "", canOpen = false, compact = false, onMessage = () => {} }) {
  const key = `${folder}/${path}`;
  const view = views.get(key) ?? defaultView();
  views.set(key, view);

  const fileName = String(path).split("/").pop() || "model.stl";
  const extMatch = fileName.match(/(\.[^.]+)$/);
  const ext = extMatch ? extMatch[1].toLowerCase() : ".stl";
  const stem = extMatch ? fileName.slice(0, -extMatch[1].length) : fileName;

  const canvas = h("canvas", { class: "p3d-canvas", tabindex: "0", role: "img", "aria-label": `3D view of ${path}. Drag or use the arrow keys to turn it, plus and minus to zoom, 0 to reset.` });
  const readout = h("p", { class: "p3d-readout", role: "status" }, "Reading the file...");
  const problems = h("ul", { class: "p3d-problems", hidden: true });
  const layerBox = h("div", { class: "p3d-layers", hidden: true });
  const wire = h("button", { type: "button", class: "btn", "aria-pressed": String(view.wire) }, "Wireframe");
  const reset = h("button", { type: "button", class: "btn" }, "Reset view");
  const bed = h("select", { class: "input p3d-bed", "aria-label": "Print bed size" }, BEDS.map((b) => h("option", { value: b.id, selected: b.id === view.bed ? true : null }, b.match ? b.label : `Bed ${b.label}`)));
  const isStl = /\.stl$/i.test(path);
  const material = isStl
    ? h(
        "select",
        { class: "input p3d-color", "aria-label": "Model color" },
        MATERIALS.map((m) => h("option", { value: m.id, selected: m.id === view.material ? true : null }, m.label)),
      )
    : null;
  const savePng = h("button", { type: "button", class: "btn", disabled: true, title: "Save a PNG picture of this 3D view" }, icon("image"), "Save PNG");
  const downloadFile = h("button", { type: "button", class: "btn", title: `Download ${fileName}` }, icon("download"), `Download ${ext}`);
  const openBambu = canOpen ? h("button", { type: "button", class: "btn btn-primary", title: "Open in Bambu Studio (or your default slicer if Bambu Studio isn't installed)" }, "Open in Bambu Studio") : null;
  const open = canOpen ? h("button", { type: "button", class: "btn", title: "Open in your default slicer (PrusaSlicer, OrcaSlicer, Cura...)" }, "Open in slicer") : null;
  const hint = h(
    "p",
    { class: "faint p3d-hint" },
    isStl
      ? "To make G-code, ask @Builder to slice it (PrusaSlicer or OrcaSlicer; it asks you before it runs), download the STL, or open it in Bambu Studio."
      : "To print, open it in Bambu Studio or your slicer/printer app. A printer connected under Settings > Tools always asks you before it heats or starts.",
  );
  const box = h("div", { class: `p3d${compact ? " is-compact" : ""}` }, h("div", { class: "p3d-tools" }, wire, reset, bed, material, savePng, downloadFile, openBambu, open), canvas, layerBox, readout, problems, hint);

  let data = null;
  let dragging = null; // { x, y } while the mouse button is down
  let queued = false;
  const redraw = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (data && canvas.isConnected) paint(canvas, data, view, Boolean(dragging));
    });
  };

  wire.addEventListener("click", () => {
    view.wire = !view.wire;
    wire.setAttribute("aria-pressed", String(view.wire));
    redraw();
  });
  reset.addEventListener("click", () => {
    Object.assign(view, { yaw: -0.7, pitch: 0.55, zoom: 1 });
    redraw();
  });
  bed.addEventListener("change", () => {
    view.bed = bed.value;
    showReadout();
    redraw();
  });
  material?.addEventListener("change", () => {
    view.material = material.value;
    redraw();
  });
  savePng.addEventListener("click", () => {
    if (!data) return;
    const cssW = Math.max(canvas.clientWidth || 640, 640);
    const cssH = Math.max(canvas.clientHeight || 420, 420);
    const scale = 2; // crisp 2x snapshot
    const off = document.createElement("canvas");
    off.width = Math.round(cssW * scale);
    off.height = Math.round(cssH * scale);
    const bg = getComputedStyle(document.documentElement).getPropertyValue("--surface").trim() || "#181a20";
    paint(off, data, view, false, { cssW, cssH, dpr: scale, background: bg });
    off.toBlob((blob) => {
      if (!blob) return onMessage("Couldn't create the PNG picture. Try again.");
      downloadBlob(`${stem}-preview.png`, blob);
    }, "image/png");
  });
  downloadFile.addEventListener("click", async () => {
    try {
      const bytes = data?.buffer ?? (await io.readBytes(folder, path));
      const mime = /\.stl$/i.test(path) ? "model/stl" : "text/plain;charset=utf-8";
      downloadBlob(fileName, new Blob([bytes], { type: mime }));
    } catch (err) {
      onMessage(`Couldn't download ${path} (${err?.message ?? err}). Try again.`);
    }
  });
  openBambu?.addEventListener("click", async () => {
    try {
      if (io.openInSlicer) await io.openInSlicer(folder, path, "bambu");
      else await io.openInApp(folder, path);
    } catch (err) {
      onMessage(`Couldn't open ${path} in Bambu Studio (${err?.message ?? err}). Install Bambu Studio (or another slicer), then try again.`);
    }
  });
  open?.addEventListener("click", async () => {
    try {
      await io.openInApp(folder, path);
    } catch (err) {
      onMessage(`Couldn't open ${path} (${err?.message ?? err}). Install a slicer such as PrusaSlicer, OrcaSlicer, Bambu Studio or Cura, then try again.`);
    }
  });

  // Turning and zooming.
  canvas.addEventListener("pointerdown", (e) => {
    dragging = { x: e.clientX, y: e.clientY };
    canvas.setPointerCapture?.(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    view.yaw += (e.clientX - dragging.x) * 0.01;
    view.pitch = Math.max(-0.3, Math.min(Math.PI / 2, view.pitch + (e.clientY - dragging.y) * 0.01));
    dragging = { x: e.clientX, y: e.clientY };
    redraw();
  });
  const stopDrag = () => {
    if (!dragging) return;
    dragging = null;
    redraw(); // the full picture again
  };
  canvas.addEventListener("pointerup", stopDrag);
  canvas.addEventListener("pointercancel", stopDrag);
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault(); // zoom the model, not the page
      view.zoom = Math.max(0.2, Math.min(20, view.zoom * Math.exp(-e.deltaY * 0.0015)));
      redraw();
    },
    { passive: false },
  );
  canvas.addEventListener("keydown", (e) => {
    const step = { ArrowLeft: () => (view.yaw -= 0.15), ArrowRight: () => (view.yaw += 0.15), ArrowUp: () => (view.pitch = Math.min(Math.PI / 2, view.pitch + 0.1)), ArrowDown: () => (view.pitch = Math.max(-0.3, view.pitch - 0.1)), "+": () => (view.zoom = Math.min(20, view.zoom * 1.2)), "=": () => (view.zoom = Math.min(20, view.zoom * 1.2)), "-": () => (view.zoom = Math.max(0.2, view.zoom / 1.2)), 0: () => Object.assign(view, { yaw: -0.7, pitch: 0.55, zoom: 1 }) }[e.key];
    if (!step) return;
    e.preventDefault();
    step();
    redraw();
  });
  // Redraw when the panel changes width; stop watching once the panel is gone.
  const watcher = typeof ResizeObserver === "function" ? new ResizeObserver(() => (canvas.isConnected ? redraw() : watcher.disconnect())) : null;
  watcher?.observe(canvas);

  function showReadout() {
    const b = BEDS.find((x) => x.id === view.bed) ?? BEDS[0];
    const [x, y, z] = data.bounds.size;
    const size = `Size: ${x.toFixed(1)} x ${y.toFixed(1)} x ${z.toFixed(1)} mm`;
    // A model: the measured fit (outline, height, blocked areas, safety margin). G-code is already placed by the
    // slicer, so only its size is compared with the bed.
    const fits = data.kind === "stl" ? fitSummary(fitOnBed(data.triangles, b, { outline: data.footprint.hull, sampled: data.footprint.sampled })) : bedProblem(data.bounds.size, b) || "Fits the bed";
    if (data.kind === "stl") {
      const closed = !data.edges.checked ? "Not checked for holes (very big model)" : data.edges.openEdges ? `${data.edges.openEdges.toLocaleString("en-US")} open edges (holes: the slicer may print it wrong)` : "Closed model (no holes)";
      readout.textContent = [size, `Triangles: ${data.count.toLocaleString("en-US")}`, fits, closed].join("  |  ");
    } else {
      const est = data.estimates;
      const parts = [size, `Layers: ${data.layers.length}`, fits];
      if (est.seconds != null) parts.push(`Est. time: ${formatDuration(est.seconds)}`);
      if (est.grams != null) parts.push(`${est.grams.toFixed(1)} g filament`);
      else if (est.metres != null) parts.push(`${est.metres.toFixed(2)} m filament`);
      readout.textContent = parts.join("  |  ");
    }
  }

  function layerSlider() {
    const count = data.layers.length;
    if (count < 2) return;
    if (view.layer == null || view.layer >= count) view.layer = count - 1;
    const sliderId = `p3d-layer-${nextSliderId++}`;
    const label = h("label", { for: sliderId }, "");
    const slider = h("input", { type: "range", id: sliderId, class: "p3d-slider", min: "0", max: String(count - 1), step: "1", value: String(view.layer) });
    const say = () => (label.textContent = `Layer ${view.layer + 1} / ${count} (${data.layers[view.layer].z.toFixed(2)} mm)`);
    slider.addEventListener("input", () => {
      view.layer = Number(slider.value);
      say();
      redraw();
    });
    say();
    layerBox.append(label, slider);
    layerBox.hidden = false;
  }

  load(io, folder, path, stamp)
    .then((d) => {
      data = d;
      savePng.disabled = false;
      showReadout();
      if (d.problems.length) {
        problems.append(...d.problems.map((t) => h("li", {}, t)));
        problems.hidden = false;
      }
      if (d.kind === "gcode") layerSlider();
      redraw();
    })
    .catch((err) => {
      readout.textContent = `Couldn't show ${path}: ${err?.message ?? err}`;
    });
  return box;
}

/** Draw the picture once. `quick`: fewer pieces (while dragging). `opts`: offscreen snapshot size and opaque background. */
function paint(canvas, data, view, quick, opts = {}) {
  const dpr = opts.dpr ?? (window.devicePixelRatio || 1);
  const cssW = opts.cssW ?? (canvas.clientWidth || 600);
  const cssH = opts.cssH ?? (canvas.clientHeight || 380);
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (opts.background) {
    ctx.fillStyle = opts.background;
    ctx.fillRect(0, 0, cssW, cssH);
  } else {
    ctx.clearRect(0, 0, cssW, cssH);
  }
  const teal = themeRgb("--dendrite", "#5fd4d0");
  const amber = themeRgb("--spark", "#f2b45a");
  const grid = themeRgb("--muted", "#8a8f98");

  const { min, max, size } = data.bounds;
  const cx = (min[0] + max[0]) / 2;
  const cy = (min[1] + max[1]) / 2;
  const cz = (min[2] + max[2]) / 2;
  const radius = Math.max(1, Math.hypot(size[0], size[1], size[2]) / 2);
  const scale = (Math.min(cssW, cssH) * 0.45 * view.zoom) / radius;
  const at = (x, y, z) => {
    const [vx, vy, depth] = toView(x - cx, y - cy, z - cz, view.yaw, view.pitch);
    return [cssW / 2 + vx * scale, cssH / 2 - vy * scale, depth];
  };

  // The print bed: a 20 mm grid at the bottom of the model. G-code uses the printer's own
  // positions (0 to the bed size); a model is shown in the middle of the bed.
  const b = BEDS.find((x) => x.id === view.bed) ?? BEDS[0];
  const x0 = data.kind === "gcode" ? 0 : cx - b.w / 2;
  const y0 = data.kind === "gcode" ? 0 : cy - b.d / 2;
  ctx.strokeStyle = rgba(grid, 0.25);
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let gx = 0; gx <= b.w; gx += 20) line(ctx, at(x0 + gx, y0, min[2]), at(x0 + gx, y0 + b.d, min[2]));
  for (let gy = 0; gy <= b.d; gy += 20) line(ctx, at(x0, y0 + gy, min[2]), at(x0 + b.w, y0 + gy, min[2]));
  ctx.stroke();

  if (data.kind === "stl") {
    const mat = MATERIALS.find((m) => m.id === view.material) ?? MATERIALS[0];
    paintModel(ctx, data, view, at, quick ? DRAG_CAP : DRAW_CAP, mat.rgb, { cssW, cssH, dpr, scale, quick, exact: Boolean(opts.background) });
  } else {
    paintGcode(ctx, data, view, at, quick ? DRAG_CAP : DRAW_CAP, teal, amber);
  }
}

function line(ctx, a, b) {
  ctx.moveTo(a[0], a[1]);
  ctx.lineTo(b[0], b[1]);
}

/** The model's triangles: wireframe or per-pixel Z-buffered solid shading (so inner cutouts never bleed through outer walls). */
function paintModel(ctx, data, view, at, cap, color, { cssW, cssH, dpr, scale, quick, exact }) {
  const t = data.triangles;
  const count = data.count;
  if (view.wire) {
    const every = Math.max(1, Math.ceil(count / cap));
    const bright = color.map((v) => Math.min(255, Math.round(v * 1.15 + 32)));
    ctx.strokeStyle = rgba(bright, 0.78);
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    for (let i = 0; i < count; i += every) {
      const o = i * 9;
      const p0 = at(t[o], t[o + 1], t[o + 2]);
      const p1 = at(t[o + 3], t[o + 4], t[o + 5]);
      const p2 = at(t[o + 6], t[o + 7], t[o + 8]);
      ctx.moveTo(p0[0], p0[1]);
      ctx.lineTo(p1[0], p1[1]);
      ctx.lineTo(p2[0], p2[1]);
      ctx.closePath();
    }
    ctx.stroke();
    return;
  }

  // Half-resolution while dragging for smooth interaction; full crisp resolution on release and Save PNG.
  const safeW = Math.max(1, cssW);
  const safeH = Math.max(1, cssH);
  const targetScale = quick ? 0.5 : exact ? dpr : Math.min(dpr, 1400 / safeW);
  const rw = Math.max(1, Math.round(safeW * targetScale));
  const rh = Math.max(1, Math.round(safeH * targetScale));
  const rx = rw / safeW;
  const ry = rh / safeH;
  const atBuf = (x, y, z) => {
    const p = at(x, y, z);
    return [p[0] * rx, p[1] * ry, p[2]];
  };

  const { rgba: pixels, zbuf } = rasterizeModel(t, count, rw, rh, atBuf, color, {
    cap,
    depthScale: scale * rx,
    rgbaBuf: rasterScratch.rgba,
    zbuf: rasterScratch.zbuf,
  });
  rasterScratch.rgba = pixels;
  rasterScratch.zbuf = zbuf;

  if (!rasterScratch.canvas) rasterScratch.canvas = document.createElement("canvas");
  if (rasterScratch.canvas.width !== rw || rasterScratch.canvas.height !== rh) {
    rasterScratch.canvas.width = rw;
    rasterScratch.canvas.height = rh;
  }
  const sctx = rasterScratch.canvas.getContext("2d");
  if (!sctx) return;
  sctx.putImageData(new ImageData(pixels, rw, rh), 0, 0);
  ctx.imageSmoothingEnabled = quick || rw !== ctx.canvas.width || rh !== ctx.canvas.height;
  ctx.drawImage(rasterScratch.canvas, 0, 0, cssW, cssH);
}

/** G-code: the layers up to the one picked; older layers faint, the picked layer bright. */
function paintGcode(ctx, data, view, at, cap, color, current) {
  const top = view.layer ?? data.layers.length - 1;
  const layers = data.layers.slice(0, top + 1);
  const total = layers.reduce((n, l) => n + l.segments.length / 4, 0);
  const every = Math.max(1, Math.ceil(total / cap));
  ctx.lineWidth = 1;
  layers.forEach((layer, i) => {
    const s = layer.segments;
    const last = i === layers.length - 1;
    const step = last ? 1 : every; // the picked layer is always drawn in full
    ctx.strokeStyle = last ? rgba(current, 1) : rgba(color, 0.35);
    ctx.beginPath();
    for (let k = 0; k < s.length; k += 4 * step) line(ctx, at(s[k], s[k + 1], layer.z), at(s[k + 2], s[k + 3], layer.z));
    ctx.stroke();
  });
}
