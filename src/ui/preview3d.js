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
import { parseStl, parseGcode, edgeCheck, bedProblem, fitOnBed, fitSummary, footprint, formatDuration, toView, rasterizeModel, cameraFrame, resolveBed, customBed, bedVolumeLabel, BEDS, MATERIALS, FIT_MARGIN, CUSTOM_BED_ID, CUSTOM_BED_LIMITS, SLICER_PRESETS, sliceCutaway, checkPrintability } from "../lib/print3d.js";
import "../styles/preview3d.css";

/** Most triangles or line pieces drawn per picture (fewer while dragging), so small laptops keep up. */
const DRAW_CAP = 60000;
const DRAG_CAP = 12000;

// The last file read, so redrawing the Workspace doesn't read and parse it again.
let cached = { key: "", data: null };
// How each file was being looked at (angle, zoom, layer, bed, custom dims, material), so a redraw keeps it.
const views = new Map();
// Reusable scratch canvas + typed arrays for Z-buffer rasterization (avoids allocating every drag frame).
const rasterScratch = { canvas: null, rgba: null, zbuf: null };
// Unique id counter so two simultaneous previews of the same G-code never share a DOM id.
let nextSliderId = 1;

const defaultView = () => ({ yaw: -0.7, pitch: 0.55, zoom: 1, wire: false, dims: true, cutaway: false, cutPct: 100, preset: SLICER_PRESETS[0].id, bed: BEDS[0].id, custom: { w: 220, d: 220, h: 250 }, material: MATERIALS[0].id, layer: null, fitToBed: null });

/** Active bed object for a view state (either a preset from BEDS or the user's custom dimensions). */
function activeBed(view) {
  if (view.bed === CUSTOM_BED_ID) return customBed(view.custom);
  return resolveBed(view.bed, BEDS[0]);
}

/** Sync a view state with an external project bed spec (id string or `{ id: "custom", w, d, h }`). */
function applyBedSpec(view, bedSpec) {
  if (!bedSpec) return;
  const b = resolveBed(bedSpec, null);
  if (!b) return;
  if (b.custom) {
    view.bed = CUSTOM_BED_ID;
    view.custom = { w: b.w, d: b.d, h: b.h };
  } else {
    view.bed = b.id;
  }
}

/** Serializable bed spec for saving on the project record (`project.printBed`). */
function specOf(view) {
  if (view.bed === CUSTOM_BED_ID) {
    const b = customBed(view.custom);
    return { id: CUSTOM_BED_ID, w: b.w, d: b.d, h: b.h };
  }
  return view.bed;
}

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
 * @param {{ io: object, folder: string, path: string, stamp?: string, canOpen?: boolean, compact?: boolean, popout?: boolean, bedSpec?: string|object|null, onBedChange?: (spec: string|object) => void, onMessage?: (text: string) => void }} o
 *   io: the project file system (projectIO()); stamp: size and time, so a changed file is read again
 *   canOpen: show "Open in Bambu Studio" and "Open in slicer" (desktop app only)
 *   compact: sleeker height for inline preview inside a Result card
 *   popout: expanded modal preview — defaults to framing the full measured build table
 *   bedSpec: project's active printer/build volume (`project.printBed`), synced when changed
 *   onBedChange: called whenever the person picks a printer or edits custom table dimensions
 * @returns {HTMLElement}
 */
export function preview3dPanel({ io, folder, path, stamp = "", canOpen = false, compact = false, popout = false, bedSpec = null, onBedChange = null, onMessage = () => {} }) {
  const key = `${folder}/${path}`;
  const view = views.get(key) ?? defaultView();
  applyBedSpec(view, bedSpec);
  views.set(key, view);
  // Pop-out always starts framed to the measured printer build table; embedded panels keep their toggle.
  let fitToBed = popout ? true : Boolean(view.fitToBed);

  const fileName = String(path).split("/").pop() || "model.stl";
  const extMatch = fileName.match(/(\.[^.]+)$/);
  const ext = extMatch ? extMatch[1].toLowerCase() : ".stl";
  const stem = extMatch ? fileName.slice(0, -extMatch[1].length) : fileName;

  const canvas = h("canvas", { class: "p3d-canvas", tabindex: "0", role: "img", "aria-label": `3D view of ${path}. Drag or use the arrow keys to turn it, plus and minus to zoom, 0 to reset.` });
  const readout = h("p", { class: "p3d-readout", role: "status" }, "Reading the file...");
  const problems = h("ul", { class: "p3d-problems", hidden: true });
  const layerBox = h("div", { class: "p3d-layers", hidden: true });
  const wire = h("button", { type: "button", class: "btn", "aria-pressed": String(view.wire) }, "Wireframe");
  const dimsBtn = h("button", { type: "button", class: "btn", "aria-pressed": String(view.dims !== false), title: "Show X, Y, Z bounding-box dimensions on the 3D preview" }, "Dims");
  const fitBtn = h("button", { type: "button", class: "btn", "aria-pressed": String(fitToBed), title: "Frame the whole printer build table at its measured size" }, "Fit bed");
  const reset = h("button", { type: "button", class: "btn" }, "Reset view");
  const bed = h(
    "select",
    { class: "input p3d-bed", "aria-label": "Print bed size" },
    [
      ...BEDS.map((b) => h("option", { value: b.id, selected: b.id === view.bed ? true : null }, bedVolumeLabel(b))),
      h("option", { value: CUSTOM_BED_ID, selected: view.bed === CUSTOM_BED_ID ? true : null }, "Custom build table..."),
    ],
  );
  const dimInput = (axis, label, val) =>
    h("input", {
      type: "number",
      class: "input p3d-dim-input",
      min: String(CUSTOM_BED_LIMITS.min),
      max: String(CUSTOM_BED_LIMITS.max),
      step: "1",
      value: String(val),
      "aria-label": `${label} in millimetres`,
    });
  const cwIn = dimInput("w", "Build table width X", view.custom.w);
  const cdIn = dimInput("d", "Build table depth Y", view.custom.d);
  const chIn = dimInput("h", "Build table height Z", view.custom.h);
  const customBox = h(
    "div",
    { class: "p3d-custom", hidden: view.bed !== CUSTOM_BED_ID },
    h("span", { class: "faint" }, "Custom table (mm):"),
    h("label", { class: "p3d-dim" }, "X", cwIn),
    h("label", { class: "p3d-dim" }, "Y", cdIn),
    h("label", { class: "p3d-dim" }, "Z", chIn),
  );
  const isStl = /\.stl$/i.test(path);
  const cutBtn = isStl ? h("button", { type: "button", class: "btn", "aria-pressed": String(Boolean(view.cutaway)), title: "Slice horizontally across Z to inspect walls and internal cavities" }, "Cutaway") : null;
  const presetSel = isStl
    ? h(
        "select",
        { class: "input p3d-preset", "aria-label": "Slicer preset" },
        SLICER_PRESETS.map((pr) => h("option", { value: pr.id, selected: pr.id === (view.preset ?? SLICER_PRESETS[0].id) ? true : null }, pr.label)),
      )
    : null;
  const prepBtn = isStl ? h("button", { type: "button", class: "btn", disabled: true, title: "Instant $0 check of dimensions, bed fit, watertight edges, overhangs, wall thickness, and Bambu Studio settings" }, "Prep for Bambu Studio") : null;
  const cutBox = h("div", { class: "p3d-layers p3d-cut", hidden: true });
  const prepPanel = h("div", { class: "p3d-prep", role: "region", "aria-label": "Printability and Bambu Studio prep", hidden: true });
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
      ? `${onBedChange ? "Selected build table is saved as the hard boundary for the Builder and Reviewer. " : ""}To make G-code, ask @Builder to slice it (PrusaSlicer or OrcaSlicer; it asks you before it runs), download the STL, or open it in Bambu Studio.`
      : "To print, open it in Bambu Studio or your slicer/printer app. A printer connected under Settings > Tools always asks you before it heats or starts.",
  );
  const box = h("div", { class: `p3d${compact ? " is-compact" : ""}${popout ? " is-popout" : ""}` }, h("div", { class: "p3d-tools" }, wire, dimsBtn, cutBtn, fitBtn, reset, bed, presetSel, material, prepBtn, savePng, downloadFile, openBambu, open), customBox, canvas, cutBox, layerBox, prepPanel, readout, problems, hint);

  let data = null;
  let dragging = null; // { x, y } while the mouse button is down
  let queued = false;
  const redraw = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (data && canvas.isConnected) paint(canvas, data, view, Boolean(dragging), { popout, fitToBed, boundaryActive: Boolean(onBedChange) });
    });
  };

  wire.addEventListener("click", () => {
    view.wire = !view.wire;
    wire.setAttribute("aria-pressed", String(view.wire));
    redraw();
  });
  dimsBtn.addEventListener("click", () => {
    view.dims = view.dims === false;
    dimsBtn.setAttribute("aria-pressed", String(view.dims));
    redraw();
  });
  cutBtn?.addEventListener("click", () => {
    view.cutaway = !view.cutaway;
    cutBtn.setAttribute("aria-pressed", String(view.cutaway));
    cutBox.hidden = !view.cutaway || !data || data.kind !== "stl";
    redraw();
  });
  presetSel?.addEventListener("change", () => {
    view.preset = presetSel.value;
    if (!prepPanel.hidden && data) renderPrepPanel();
  });
  prepBtn?.addEventListener("click", () => {
    if (!data || data.kind !== "stl") return;
    if (!prepPanel.hidden) {
      prepPanel.hidden = true;
      prepBtn.setAttribute("aria-pressed", "false");
      return;
    }
    renderPrepPanel();
    prepPanel.hidden = false;
    prepBtn.setAttribute("aria-pressed", "true");
  });
  fitBtn.addEventListener("click", () => {
    fitToBed = !fitToBed;
    if (!popout) view.fitToBed = fitToBed;
    fitBtn.setAttribute("aria-pressed", String(fitToBed));
    redraw();
  });
  reset.addEventListener("click", () => {
    Object.assign(view, { yaw: -0.7, pitch: 0.55, zoom: 1 });
    if (popout) {
      fitToBed = true;
      fitBtn.setAttribute("aria-pressed", "true");
    }
    redraw();
  });
  const notifyBed = () => {
    if (data) showReadout();
    if (!prepPanel.hidden && data?.kind === "stl") renderPrepPanel();
    redraw();
    onBedChange?.(specOf(view));
  };
  bed.addEventListener("change", () => {
    view.bed = bed.value;
    customBox.hidden = view.bed !== CUSTOM_BED_ID;
    notifyBed();
  });
  const updateCustom = () => {
    const b = customBed({ w: cwIn.value, d: cdIn.value, h: chIn.value });
    view.custom = { w: b.w, d: b.d, h: b.h };
    notifyBed();
  };
  for (const inp of [cwIn, cdIn, chIn]) {
    inp.addEventListener("input", updateCustom);
    inp.addEventListener("change", () => {
      const b = customBed({ w: cwIn.value, d: cdIn.value, h: chIn.value });
      cwIn.value = String(b.w);
      cdIn.value = String(b.d);
      chIn.value = String(b.h);
      view.custom = { w: b.w, d: b.d, h: b.h };
      notifyBed();
    });
  }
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
    paint(off, data, view, false, { cssW, cssH, dpr: scale, background: bg, popout, fitToBed, boundaryActive: Boolean(onBedChange) });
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
    const b = activeBed(view);
    const [x, y, z] = data.bounds.size;
    const size = `Size: ${x.toFixed(1)} x ${y.toFixed(1)} x ${z.toFixed(1)} mm`;
    const vol = `Build volume: ${b.w} x ${b.d} x ${b.h} mm`;
    // A model: the measured fit (outline, height, blocked areas, safety margin). G-code is already placed by the
    // slicer, so only its size is compared with the bed.
    const fits = data.kind === "stl" ? fitSummary(fitOnBed(data.triangles, b, { outline: data.footprint.hull, sampled: data.footprint.sampled })) : bedProblem(data.bounds.size, b) || "Fits the bed";
    if (data.kind === "stl") {
      const closed = !data.edges.checked ? "Not checked for holes (very big model)" : data.edges.openEdges ? `${data.edges.openEdges.toLocaleString("en-US")} open edges (holes: the slicer may print it wrong)` : "Closed model (no holes)";
      readout.textContent = [size, vol, `Triangles: ${data.count.toLocaleString("en-US")}`, fits, closed].join("  |  ");
    } else {
      const est = data.estimates;
      const parts = [size, vol, `Layers: ${data.layers.length}`, fits];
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

  function renderPrepPanel() {
    if (!data || data.kind !== "stl") return;
    const b = activeBed(view);
    const report = checkPrintability(data, b, { edges: data.edges, outline: data.footprint.hull, sampled: data.footprint.sampled, presetId: view.preset });
    const badgeCls = report.verdict === "Ready to slice" ? "is-ok" : report.verdict === "Slice with care" ? "is-warn" : "is-fail";
    prepPanel.replaceChildren(
      h(
        "div",
        { class: "p3d-prep-head" },
        h("b", {}, "Printability & Bambu Studio prep"),
        h("span", { class: `p3d-prep-badge ${badgeCls}` }, report.verdict),
        h("button", { type: "button", class: "btn-text", onclick: () => { prepPanel.hidden = true; prepBtn?.setAttribute("aria-pressed", "false"); } }, "Close"),
      ),
      h(
        "ul",
        { class: "p3d-prep-checks" },
        report.checks.map((c) => h("li", {}, h("span", { class: `p3d-chk is-${c.status}` }, c.status.toUpperCase()), " ", h("b", {}, `${c.label}: `), c.detail)),
      ),
      h("div", { class: "p3d-prep-sub" }, h("b", {}, "Bambu Studio checklist"), h("ul", {}, report.bambuChecklist.map((line2) => h("li", {}, line2)))),
    );
  }

  function setupCutawaySlider() {
    if (!data || data.kind !== "stl") return;
    const minZ = data.bounds.min[2];
    const maxZ = data.bounds.max[2];
    const sliderId = `p3d-cut-${nextSliderId++}`;
    const label = h("label", { for: sliderId }, "");
    const slider = h("input", { type: "range", id: sliderId, class: "p3d-slider", min: "5", max: "100", step: "1", value: String(view.cutPct ?? 100) });
    const say = () => {
      const z = minZ + ((maxZ - minZ) * (view.cutPct ?? 100)) / 100;
      label.textContent = `Cutaway height: ${z.toFixed(1)} / ${maxZ.toFixed(1)} mm (${view.cutPct ?? 100}%)`;
    };
    slider.addEventListener("input", () => {
      view.cutPct = Number(slider.value);
      say();
      redraw();
    });
    say();
    cutBox.replaceChildren(label, slider);
    cutBox.hidden = !view.cutaway;
  }

  load(io, folder, path, stamp)
    .then((d) => {
      data = d;
      savePng.disabled = false;
      if (prepBtn) prepBtn.disabled = false;
      showReadout();
      if (d.problems.length) {
        problems.append(...d.problems.map((t) => h("li", {}, t)));
        problems.hidden = false;
      }
      if (d.kind === "stl") setupCutawaySlider();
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
  const synapse = themeRgb("--synapse", "#b48cff");
  const danger = themeRgb("--danger", "#e56b6f");
  const grid = themeRgb("--muted", "#8a8f98");
  const surface = themeRgb("--surface", "#161617");

  const { min, size } = data.bounds;
  const b = activeBed(view);
  const frame = cameraFrame(data.bounds, b, { popout: Boolean(opts.popout), fitToBed: Boolean(opts.fitToBed), isGcode: data.kind === "gcode" });
  const scale = (Math.min(cssW, cssH) * 0.43 * view.zoom) / frame.radius;
  const at = (x, y, z) => {
    const [vx, vy, depth] = toView(x - frame.cx, y - frame.cy, z - frame.cz, view.yaw, view.pitch);
    return [cssW / 2 + vx * scale, cssH / 2 - vy * scale, depth];
  };

  // The print bed: exact outer perimeter + 20 mm internal grid + 5 mm margin guide + blocked zones + build-volume cage.
  const { x0, y0 } = frame;
  const z0 = min[2];
  const overVolume = size[0] > b.w + 0.01 || size[1] > b.d + 0.01 || size[2] > b.h + 0.01;
  const borderRgb = overVolume ? danger : grid; // neutral gray, so the colored X / Y / Z dimension callouts stand out

  // Internal 20 mm grid strictly inside the exact build table dimensions.
  ctx.strokeStyle = rgba(grid, 0.22);
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let gx = 20; gx < b.w; gx += 20) line(ctx, at(x0 + gx, y0, z0), at(x0 + gx, y0 + b.d, z0));
  for (let gy = 20; gy < b.d; gy += 20) line(ctx, at(x0, y0 + gy, z0), at(x0 + b.w, y0 + gy, z0));
  ctx.stroke();

  // 5 mm safety-margin inner guide (dashed).
  if (b.w > FIT_MARGIN * 2 && b.d > FIT_MARGIN * 2) {
    const m = FIT_MARGIN;
    const p00 = at(x0 + m, y0 + m, z0);
    const p10 = at(x0 + b.w - m, y0 + m, z0);
    const p11 = at(x0 + b.w - m, y0 + b.d - m, z0);
    const p01 = at(x0 + m, y0 + b.d - m, z0);
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = rgba(grid, 0.35);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(p00[0], p00[1]);
    ctx.lineTo(p10[0], p10[1]);
    ctx.lineTo(p11[0], p11[1]);
    ctx.lineTo(p01[0], p01[1]);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  // Blocked keep-out zones on the plate (for example Bambu P1S front-left 18 x 28 mm).
  for (const r of b.blocked ?? []) {
    const c0 = at(x0 + r.x0, y0 + r.y0, z0);
    const c1 = at(x0 + r.x1, y0 + r.y0, z0);
    const c2 = at(x0 + r.x1, y0 + r.y1, z0);
    const c3 = at(x0 + r.x0, y0 + r.y1, z0);
    ctx.fillStyle = rgba(danger, 0.24);
    ctx.strokeStyle = rgba(danger, 0.78);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(c0[0], c0[1]);
    ctx.lineTo(c1[0], c1[1]);
    ctx.lineTo(c2[0], c2[1]);
    ctx.lineTo(c3[0], c3[1]);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // Exact build table perimeter (always matches the full W x D mm plate, even when not a multiple of 20 mm).
  const b00 = at(x0, y0, z0);
  const b10 = at(x0 + b.w, y0, z0);
  const b11 = at(x0 + b.w, y0 + b.d, z0);
  const b01 = at(x0, y0 + b.d, z0);
  ctx.strokeStyle = rgba(borderRgb, 0.72);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(b00[0], b00[1]);
  ctx.lineTo(b10[0], b10[1]);
  ctx.lineTo(b11[0], b11[1]);
  ctx.lineTo(b01[0], b01[1]);
  ctx.closePath();
  ctx.stroke();

  // Build-volume vertical envelope when framed to the bed (pop-out / Fit bed) or if the part exceeds height.
  if (frame.framedToBed || size[2] > b.h + 0.01) {
    const zTop = z0 + b.h;
    const t00 = at(x0, y0, zTop);
    const t10 = at(x0 + b.w, y0, zTop);
    const t11 = at(x0 + b.w, y0 + b.d, zTop);
    const t01 = at(x0, y0 + b.d, zTop);
    ctx.save();
    ctx.setLineDash([3, 5]);
    ctx.strokeStyle = rgba(borderRgb, overVolume ? 0.55 : 0.26);
    ctx.lineWidth = 1;
    ctx.beginPath();
    line(ctx, b00, t00);
    line(ctx, b10, t10);
    line(ctx, b11, t11);
    line(ctx, b01, t01);
    ctx.moveTo(t00[0], t00[1]);
    ctx.lineTo(t10[0], t10[1]);
    ctx.lineTo(t11[0], t11[1]);
    ctx.lineTo(t01[0], t01[1]);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  // Front-edge cue so blocked corners (front-left) and slicer orientation are unambiguous.
  const frontMid = at(x0 + b.w / 2, y0 - 8, z0);
  ctx.fillStyle = rgba(grid, 0.75);
  ctx.font = "600 10px ui-monospace, SFMono-Regular, Consolas, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("FRONT", frontMid[0], frontMid[1]);

  if (data.kind === "stl") {
    const mat = MATERIALS.find((m) => m.id === view.material) ?? MATERIALS[0];
    paintModel(ctx, data, view, at, quick ? DRAG_CAP : DRAW_CAP, mat.rgb, { cssW, cssH, dpr, scale, quick, exact: Boolean(opts.background) });
    if (view.dims !== false) paintDimensions(ctx, data.bounds, at, amber, surface);
  } else {
    paintGcode(ctx, data, view, at, quick ? DRAG_CAP : DRAW_CAP, teal, amber);
    if (view.dims !== false) paintDimensions(ctx, data.bounds, at, synapse, surface);
  }

  // Corner badge with the exact verified build volume.
  ctx.save();
  ctx.font = "500 11px ui-monospace, SFMono-Regular, Consolas, monospace";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  const tag = `${b.name ?? b.label}  |  ${b.w} x ${b.d} x ${b.h} mm${opts.boundaryActive ? "  |  Boundary active" : ""}`;
  ctx.fillStyle = rgba(overVolume ? danger : grid, 0.85);
  ctx.fillText(tag, 10, 8);
  ctx.restore();
}

function line(ctx, a, b) {
  ctx.moveTo(a[0], a[1]);
  ctx.lineTo(b[0], b[1]);
}

/** F6: crisp X / Y / Z bounding-box dimension callout lines and mm badges on the 3D preview. */
function paintDimensions(ctx, bounds, at, rgb, surfaceRgb = [18, 22, 30]) {
  const [x0, y0, z0] = bounds.min;
  const [x1, y1, z1] = bounds.max;
  const [sx, sy, sz] = bounds.size;
  if (sx <= 0 && sy <= 0 && sz <= 0) return;
  const off = Math.max(4, Math.min(14, Math.max(sx, sy) * 0.06));
  const drawSpan = (a, b, label) => {
    ctx.save();
    ctx.strokeStyle = rgba(rgb, 0.85);
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    line(ctx, a, b);
    // Crisp perpendicular end-ticks so dimension spans stay visually distinct from the bed outline.
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len > 2) {
      const px = (-dy / len) * 3.5;
      const py = (dx / len) * 3.5;
      ctx.moveTo(a[0] - px, a[1] - py);
      ctx.lineTo(a[0] + px, a[1] + py);
      ctx.moveTo(b[0] - px, b[1] - py);
      ctx.lineTo(b[0] + px, b[1] + py);
    }
    ctx.stroke();
    const mx = (a[0] + b[0]) / 2;
    const my = (a[1] + b[1]) / 2;
    ctx.font = "600 10px ui-monospace, SFMono-Regular, Consolas, monospace";
    const tw = ctx.measureText(label).width + 8;
    ctx.fillStyle = rgba(surfaceRgb, 0.9);
    ctx.fillRect(mx - tw / 2, my - 7, tw, 14);
    ctx.strokeStyle = rgba(rgb, 0.55);
    ctx.lineWidth = 1;
    ctx.strokeRect(mx - tw / 2, my - 7, tw, 14);
    ctx.fillStyle = rgba(rgb, 0.98);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, mx, my);
    ctx.restore();
  };
  drawSpan(at(x0, y0 - off, z0), at(x1, y0 - off, z0), `X ${sx.toFixed(1)} mm`);
  drawSpan(at(x1 + off, y0, z0), at(x1 + off, y1, z0), `Y ${sy.toFixed(1)} mm`);
  drawSpan(at(x1 + off, y1, z0), at(x1 + off, y1, z1), `Z ${sz.toFixed(1)} mm`);
}

/** The model's triangles: wireframe or per-pixel Z-buffered solid shading (so inner cutouts never bleed through outer walls). */
function paintModel(ctx, data, view, at, cap, color, { cssW, cssH, dpr, scale, quick, exact }) {
  let t = data.triangles;
  let count = data.count;
  if (view.cutaway && (view.cutPct ?? 100) < 100) {
    const minZ = data.bounds.min[2];
    const maxZ = data.bounds.max[2];
    const cutZ = minZ + ((maxZ - minZ) * (view.cutPct ?? 100)) / 100;
    const sliced = sliceCutaway(t, cutZ);
    t = sliced.triangles;
    count = sliced.count;
  }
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
