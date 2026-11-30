// brainMap3d.js – the 3D Brain map, drawn on a plain <canvas> (no 3D library).
//
// How it works: every note has an x/y/z spot (lib/brain/mapLayout3d.js). Each
// frame we turn those spots by the camera angle, squash them onto the screen
// (things further away get smaller and fainter), and draw lines, then dots
// from far to near so near dots sit on top.
//
// Easy on slow PCs: it only redraws while something moves (a drag, a zoom, a
// fly-to, "Slow spin", or "Alive" below). With Alive off and nothing moving, it uses no CPU.
//
// "Alive" (v1.0.3, owner request): the Core (map.md, the lead brain) glows softly and
// sends signals along the links, like neurons firing; a note lights up when a signal
// reaches it, and sometimes passes it on. Notes an AI just read fire again and again.
// The signals run at about 30 frames a second, only while the map is on screen and the
// window isn't hidden. "Alive" turns them off; Windows "reduce motion" keeps the map still.
// It stops for good when the page redraws or you leave the Brain page.
//
// The camera lives outside the canvas, so the view stays put when the page redraws.

import { h, icon } from "./dom.js";
import { state, saveSettings } from "../state.js";
import { projectPoint, centerOf, clamp, easeCamera, ZOOM, panCamera } from "../lib/brain/mapLayout3d.js";

const HOME = { yaw: 0.6, pitch: -0.25, dist: ZOOM.home, tx: 0, ty: 0, tz: 0 };
const view = { cam: { ...HOME }, goal: null, spin: false, litKey: "" };
const isAlive = () => state.settings.brainAlive !== false; // on unless the person turned it off (kept in Settings)
const FRAME_MS = 33; // about 30 frames a second while signals run
let current = null; // the live map, so a new one (or leaving the page) can stop the old one

let motionQuery = null; // asked once, then reused every frame
const reducedMotion = () => (motionQuery ??= window.matchMedia("(prefers-reduced-motion: reduce)")).matches;

/** Stop the 3D map (call when leaving the Brain page). */
export function stopMap3d() {
  current?.destroy();
  current = null;
}

/**
 * @param {{ nodes, edges, lit: Set<string>, litLabel?: string, selected: string, count?: number,
 *           onSelect: (path) => boolean, onOpen: (path) => void }} opts
 *   onSelect returns false to refuse (the page keeps another note selected).
 */
export function map3d({ nodes, edges, lit, litLabel = "", selected, count = nodes.length, onSelect, onOpen }) {
  stopMap3d();
  const byPath = new Map(nodes.map((n) => [n.path, n]));
  if (!byPath.has(selected)) selected = "map.md";
  let hover = null;
  let drag = null;
  let raf = 0;
  let W = 0;
  let H = 0;
  let scale = 1; // the app's text size (CSS zoom), so labels grow with it
  let colors = {};
  const screen = new Map(); // path -> { sx, sy, r, depth } from the last frame, for clicks
  // ---- Signals: each one travels along a link from `from` to `to` (t goes 0 -> 1).
  let pulses = [];
  const glow = new Map(); // path -> 0..1, how brightly a note shines after a signal reached it
  const links = new Map(); // path -> the paths it's linked to (both ways)
  for (const e of edges) {
    if (!links.has(e.from)) links.set(e.from, []);
    if (!links.has(e.to)) links.set(e.to, []);
    links.get(e.from).push(e.to);
    links.get(e.to).push(e.from);
  }
  const core = byPath.has("map.md") ? "map.md" : nodes.find((n) => n.hub)?.path ?? nodes[0]?.path;
  let lastFrame = 0;
  let lastStep = null; // when the signals last moved (they move by time, not by frames)
  let lastLitFire = 0;
  const animating = () => isAlive() && !reducedMotion() && !document.hidden && nodes.length > 1;

  const canvas = h("canvas", { "aria-hidden": "true" });
  const ctx = canvas.getContext("2d");
  const stage = h("div", {
    class: "brain-3d-stage",
    tabindex: "0",
    role: "application",
    "aria-roledescription": "3D map",
    "aria-label": `3D map of ${count} ${count === 1 ? "note" : "notes"}. Arrow keys turn it, Shift with arrow keys pans it, plus and minus zoom, left and right brackets step through the notes, Enter opens the selected note, Home resets the view.`,
  }, canvas);
  const selName = h("span", { class: "brain-3d-sel-name" });
  const selRead = h("span", { class: "faint" });
  const caption = h("div", { class: "brain-3d-caption", "aria-live": "polite" }, h("span", { class: "faint" }, "Selected:"), selName, selRead);
  const spinBtn = h("button", { type: "button", class: "btn", "aria-pressed": String(view.spin), onclick: () => toggleSpin() }, "Slow spin");
  const still = reducedMotion();
  const aliveBtn = h("button", { type: "button", class: "btn", "aria-pressed": String(isAlive() && !still), disabled: still ? true : null, title: still ? "Off because Windows is set to reduce motion" : "Signals travel from the Core to your notes, like neurons firing", onclick: () => toggleAlive() }, "Alive");
  const controls = h(
    "div",
    { class: "brain-3d-controls" },
    h("button", { type: "button", class: "btn", onclick: () => flyTo(selected) }, "Fly to it"),
    h("button", { type: "button", class: "btn btn-primary", onclick: () => onOpen(selected) }, "Open note"),
    h("span", { class: "grow" }),
    aliveBtn,
    spinBtn,
    h("button", { type: "button", class: "btn brain-home", title: "Back to the starting view (Home key)", "aria-keyshortcuts": "Home", onclick: resetView }, icon("home"), "Home"),
  );
  const hint = h(
    "details",
    { class: "brain-3d-hint faint" },
    h("summary", {}, "How to move around"),
    h("p", {}, "Drag to turn, right-drag or Shift+drag to pan, scroll to zoom, double-click a note to fly to it, Home to go back. Keys: arrows turn, Shift+arrows pan, + and - zoom, [ and ] step through the notes, Enter opens. Open \"What it saw\" under an answer and click a note to light up what that AI read."),
  );
  const root = h("div", { class: "brain-3d" }, stage, h("div", { class: "brain-3d-bar" }, caption, controls), hint);

  // ---- Colors come from the theme, so light and dark both work.
  function readColors() {
    const css = getComputedStyle(document.documentElement);
    const get = (k) => css.getPropertyValue(k).trim();
    colors = { edge: get("--control-border") || "#555", accent: get("--accent"), text: get("--text"), bg: get("--bg"), mono: get("--mono") || "monospace", spark: get("--spark") || "#f2b45a", synapse: get("--synapse") || "#b48cff" };
    for (const g of ["map", "me", "projects", "assets", "sources", "skills", "learnings", "other"]) colors[g] = get(`--g-${g}`);
  }
  readColors();
  const themeWatch = new MutationObserver(() => (readColors(), resize(), wake())); // theme or text size changed
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style", "class"] });
  const sizeWatch = new ResizeObserver(() => (resize(), wake()));
  sizeWatch.observe(stage);

  function resize() {
    const r = stage.getBoundingClientRect();
    scale = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = r.width;
    H = r.height;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /** Ask for one more frame (does nothing if one is already coming). */
  function wake() {
    if (!raf) raf = requestAnimationFrame(frame);
  }

  function frame(now = performance.now()) {
    raf = 0;
    if (!canvas.isConnected) return destroy();
    const alive = animating();
    // While only the signals move, draw about 30 times a second instead of 60 (half the work).
    if (alive && !view.spin && !view.goal && !drag && now - lastFrame < FRAME_MS) return wake();
    lastFrame = now;
    const cam = view.cam;
    if (view.spin && !view.goal && !drag) cam.yaw += 0.0016;
    if (view.goal && easeCamera(cam, view.goal, reducedMotion() ? 1 : 0.12)) view.goal = null;
    if (alive) stepSignals(now, Math.min(100, now - (lastStep ?? now)));
    lastStep = alive ? now : null;
    draw(now);
    if (view.spin || view.goal || alive) wake();
  }

  /** Move the signals on, start new ones, and let the glow of reached notes fade. */
  function stepSignals(now, ms = FRAME_MS) {
    const k = ms / FRAME_MS; // same speed whatever the frame rate (spin and drags draw faster)
    for (const sig of pulses) {
      sig.t += sig.speed * k;
      if (sig.t >= 1 && !sig.arrived) {
        sig.arrived = true;
        glow.set(sig.to, 1);
        // Like a neuron: sometimes the note passes the signal on to one of its own links.
        const next = (links.get(sig.to) ?? []).filter((x) => x !== sig.from);
        if (next.length && sig.hops < 2 && Math.random() < 0.35) fire(sig.to, next[Math.floor(Math.random() * next.length)], sig.hops + 1);
      }
    }
    pulses = pulses.filter((sig) => sig.t < 1.12);
    for (const [path, g] of glow) g < 0.03 ? glow.delete(path) : glow.set(path, g * 0.93 ** k);
    // A calm signal from the Core now and then; notes an AI just read fire every 1.5 s.
    if (Math.random() < 0.07 * k && pulses.length < 14) {
      const out = links.get(core) ?? [];
      if (out.length) fire(core, out[Math.floor(Math.random() * out.length)]);
    }
    if (lit.size && now - lastLitFire > 1500) {
      lastLitFire = now;
      for (const path of [...lit].slice(0, 6)) {
        const from = (links.get(path) ?? []).includes(core) ? core : links.get(path)?.[0];
        if (from) fire(from, path);
      }
    }
  }

  function fire(from, to, hops = 0) {
    pulses.push({ from, to, t: 0, speed: 0.025 + Math.random() * 0.02, hops });
  }

  function draw(now = performance.now()) {
    ctx.clearRect(0, 0, W, H);
    if (!W || !H) return;
    const cam = view.cam;
    screen.clear();
    const shown = [];
    for (const n of nodes) {
      const p = projectPoint(n, cam, W, H);
      if (!p) continue;
      const r = Math.max(2, n.r * p.f);
      screen.set(n.path, { ...p, r });
      shown.push({ n, p, r });
    }
    if (!shown.length) return;
    let near = Infinity;
    let far = -Infinity;
    for (const { p } of shown) (near = Math.min(near, p.depth)), (far = Math.max(far, p.depth));
    const fog = (d) => 1 - 0.55 * ((d - near) / Math.max(far - near, 1)); // far things fade

    for (const e of edges) {
      const a = screen.get(e.from);
      const b = screen.get(e.to);
      if (!a || !b) continue;
      const on = lit.has(e.from) && lit.has(e.to);
      const near = e.from === selected || e.to === selected; // the open note's own links (one hop)
      ctx.globalAlpha = on ? 0.95 : near ? 0.9 : 0.28 * fog((a.depth + b.depth) / 2);
      ctx.strokeStyle = on || near ? colors.accent : colors.edge;
      ctx.lineWidth = on ? 2 : 1;
      ctx.setLineDash(e.kind === "link" && !on ? [4, 4] : []);
      ctx.beginPath();
      ctx.moveTo(a.sx, a.sy);
      ctx.lineTo(b.sx, b.sy);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Signals: a bright head with a short fading tail, moving along the link.
    for (const sig of pulses) {
      const a = screen.get(sig.from);
      const b = screen.get(sig.to);
      if (!a || !b) continue;
      // The link lights up behind the signal, then a bright head with a soft halo.
      const t0 = Math.max(0, sig.t - 0.25);
      const t1 = Math.min(1, sig.t);
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = colors.spark;
      ctx.lineWidth = 1.5 * scale;
      ctx.beginPath();
      ctx.moveTo(a.sx + (b.sx - a.sx) * t0, a.sy + (b.sy - a.sy) * t0);
      ctx.lineTo(a.sx + (b.sx - a.sx) * t1, a.sy + (b.sy - a.sy) * t1);
      ctx.stroke();
      if (sig.t <= 1) {
        const x = a.sx + (b.sx - a.sx) * t1;
        const y = a.sy + (b.sy - a.sy) * t1;
        const halo = ctx.createRadialGradient(x, y, 0, x, y, 9 * scale);
        halo.addColorStop(0, colors.spark);
        halo.addColorStop(1, "rgba(0,0,0,0)");
        ctx.globalAlpha = 0.6;
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(x, y, 9 * scale, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.fillStyle = colors.spark;
        ctx.beginPath();
        ctx.arc(x, y, 3 * scale, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    shown.sort((u, v) => v.p.depth - u.p.depth); // far first
    const breathe = isAlive() && !reducedMotion() ? 0.5 + 0.5 * Math.sin(now / 900) : 0.5;
    for (const { n, p, r } of shown) {
      const isLit = lit.has(n.path);
      const isSel = n.path === selected;
      // The Core breathes; a note a signal just reached shines amber, then fades.
      const shineBy = n.path === core ? 0.35 + breathe * 0.4 : glow.get(n.path) ?? 0;
      if (shineBy > 0.03) {
        const halo = ctx.createRadialGradient(p.sx, p.sy, 0, p.sx, p.sy, r * (n.path === core ? 4.5 : 3.4));
        halo.addColorStop(0, n.path === core ? colors.accent : colors.spark);
        halo.addColorStop(1, "rgba(0,0,0,0)");
        ctx.globalAlpha = Math.min(0.7, shineBy * 0.7);
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, r * (n.path === core ? 4.5 : 3.4), 0, Math.PI * 2);
        ctx.fill();
      }
      if (isLit) {
        ctx.globalAlpha = 0.2;
        ctx.fillStyle = colors.accent;
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, r * 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = isLit || isSel ? 1 : fog(p.depth);
      // A light spot up and to the left makes each dot look like a small ball.
      const c = colors[n.group] || colors.other;
      const shine = ctx.createRadialGradient(p.sx - r * 0.35, p.sy - r * 0.35, r * 0.1, p.sx, p.sy, r);
      shine.addColorStop(0, "#ffffff");
      shine.addColorStop(0.3, c);
      shine.addColorStop(1, c);
      ctx.fillStyle = shine;
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, r, 0, Math.PI * 2);
      ctx.fill();
      if (isSel || n.path === hover) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = isSel ? colors.text : colors.accent;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    // Labels only where they help: map.md, selected, hovered, the 6 nearest notes,
    // and up to 12 of the lit notes (the nearest ones), so they don't pile up.
    ctx.globalAlpha = 1;
    ctx.font = `${11 * scale}px ${colors.mono}`;
    ctx.textAlign = "center";
    const nearest = new Set(shown.slice(-6).map((o) => o.n.path));
    const litNames = new Set(shown.filter((o) => lit.has(o.n.path)).slice(-12).map((o) => o.n.path));
    for (const { n, p, r } of shown) {
      if (!(n.hub || litNames.has(n.path) || n.path === selected || n.path === hover || nearest.has(n.path))) continue;
      const y = p.sy + r + 15 * scale;
      ctx.lineWidth = 3;
      ctx.strokeStyle = colors.bg;
      ctx.strokeText(n.name, p.sx, y);
      ctx.fillStyle = colors.text;
      ctx.fillText(n.name, p.sx, y);
    }
  }

  // ---- Picking a note under the pointer (the nearest one wins).
  function pick(e) {
    const r = stage.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    let best = null;
    let bestDepth = Infinity;
    for (const [path, s] of screen) {
      if (Math.hypot(s.sx - x, s.sy - y) < Math.max(s.r + 6, 12) && s.depth < bestDepth) (best = path), (bestDepth = s.depth);
    }
    return best;
  }

  function select(path, { fly = false, tell = true } = {}) {
    if (!byPath.has(path)) return;
    if (tell && path !== selected && onSelect(path) === false) {
      selRead.textContent = `(${selected} has unsaved changes: open it to save them first)`;
      return;
    }
    selected = path;
    selName.textContent = path;
    selRead.textContent = lit.has(path) ? "(read by the AI)" : "";
    if (fly) flyTo(path);
    wake();
  }
  function flyTo(path) {
    const n = byPath.get(path);
    if (n) view.goal = { tx: n.x, ty: n.y, tz: n.z, dist: 300 };
    wake();
  }
  function resetView() {
    view.goal = { ...HOME, yaw: view.cam.yaw }; // also undoes any panning (tx, ty, tz back to 0)
    wake();
  }
  function toggleAlive() {
    const on = !isAlive();
    saveSettings({ brainAlive: on });
    aliveBtn.setAttribute("aria-pressed", String(on));
    if (!on) (pulses = []), glow.clear();
    wake();
  }
  const onVisible = () => !document.hidden && wake(); // signals pause while the window is hidden
  document.addEventListener("visibilitychange", onVisible);
  function toggleSpin() {
    view.spin = !view.spin;
    spinBtn.setAttribute("aria-pressed", String(view.spin));
    wake();
  }

  // ---- Moving around: drag to turn, wheel or pinch to zoom, click to select, double-click to fly.
  const pointers = new Map();
  stage.addEventListener("pointerdown", (e) => {
    // Left drag turns; right or middle drag, or Shift + left drag, pans (slides the map).
    if (e.pointerType === "mouse" && e.button > 2) return;
    try {
      stage.setPointerCapture(e.pointerId);
    } catch {
      /* some pointers (pens, test tools) can't be captured; dragging still works inside the map */
    }
    pointers.set(e.pointerId, e);
    const pan = e.button === 1 || e.button === 2 || e.shiftKey;
    if (pointers.size === 1) drag = { x: e.clientX, y: e.clientY, moved: 0, pinch: null, pan };
    else if (drag) (drag.moved += 10), (drag.pinch = null); // a second finger: a pinch, never a tap
    view.goal = null;
  });
  stage.addEventListener("pointermove", (e) => {
    if (drag && e.pointerType === "mouse" && e.buttons === 0) return forget(e.pointerId); // let go outside the window
    if (drag && !pointers.has(e.pointerId)) return;
    if (!drag) {
      const was = hover;
      hover = pick(e);
      stage.style.cursor = hover ? "pointer" : "";
      if (hover !== was) wake();
      return;
    }
    pointers.set(e.pointerId, e);
    if (pointers.size > 2) return; // three or more fingers: ignore
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (drag.pinch) view.cam.dist = clamp(view.cam.dist * (drag.pinch / d), ZOOM.min, ZOOM.max);
      drag.pinch = d;
      drag.moved += 10;
      return wake();
    }
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag.x = e.clientX;
    drag.y = e.clientY;
    drag.moved += Math.abs(dx) + Math.abs(dy);
    if (drag.pan) Object.assign(view.cam, panCamera(view.cam, dx, dy, W, H));
    else {
      view.cam.yaw += dx * 0.006;
      view.cam.pitch = clamp(view.cam.pitch + dy * 0.006, -1.4, 1.4);
    }
    wake();
  });
  /** A finger or the mouse is done. If one finger is left after a pinch, carry on turning from where it is. */
  function forget(id, tap = null) {
    if (!pointers.delete(id)) return;
    if (!pointers.size) {
      if (tap && drag && drag.moved < 5) {
        const path = pick(tap);
        if (path) select(path);
      }
      drag = null;
    } else if (drag) {
      const [rest] = pointers.values();
      drag.x = rest.clientX;
      drag.y = rest.clientY;
      drag.pinch = null;
    }
    wake();
  }
  stage.addEventListener("pointerup", (e) => forget(e.pointerId, e));
  stage.addEventListener("pointercancel", (e) => forget(e.pointerId));
  stage.addEventListener("lostpointercapture", (e) => forget(e.pointerId));
  stage.addEventListener("pointerleave", () => {
    if (hover && !drag) (hover = null), wake();
  });
  stage.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      view.cam.dist = clamp(view.cam.dist * (1 + e.deltaY * 0.0012), ZOOM.min, ZOOM.max);
      view.goal = null;
      wake();
    },
    { passive: false },
  );
  stage.addEventListener("contextmenu", (e) => e.preventDefault()); // right-drag pans
  stage.addEventListener("dblclick", (e) => {
    const path = pick(e);
    if (path) select(path, { fly: true });
  });
  stage.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return; // leave shortcuts like Ctrl+= to the app
    const cam = view.cam;
    const step = (by) => {
      const i = nodes.findIndex((n) => n.path === selected);
      select(nodes[(i + by + nodes.length) % nodes.length].path, { fly: true });
    };
    const pan = (dx, dy) => Object.assign(cam, panCamera(cam, dx, dy, W, H));
    const keys = e.shiftKey
      ? { ArrowLeft: () => pan(40, 0), ArrowRight: () => pan(-40, 0), ArrowUp: () => pan(0, 40), ArrowDown: () => pan(0, -40) } // Shift+arrows pan
      : {
      ArrowLeft: () => (cam.yaw -= 0.15),
      ArrowRight: () => (cam.yaw += 0.15),
      ArrowUp: () => (cam.pitch = clamp(cam.pitch - 0.15, -1.4, 1.4)),
      ArrowDown: () => (cam.pitch = clamp(cam.pitch + 0.15, -1.4, 1.4)),
      "+": () => (cam.dist = clamp(cam.dist * 0.85, ZOOM.min, ZOOM.max)),
      "=": () => (cam.dist = clamp(cam.dist * 0.85, ZOOM.min, ZOOM.max)),
      "-": () => (cam.dist = clamp(cam.dist * 1.15, ZOOM.min, ZOOM.max)),
      "]": () => step(1),
      "[": () => step(-1),
      Home: resetView,
      Enter: () => onOpen(selected),
    };
    if (!keys[e.key]) return;
    e.preventDefault();
    if (e.key !== "]" && e.key !== "[" && e.key !== "Home") view.goal = null;
    keys[e.key]();
    wake();
  });

  function destroy() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    document.removeEventListener("visibilitychange", onVisible);
    themeWatch.disconnect();
    sizeWatch.disconnect();
    if (current?.root === root) current = null;
  }

  // A new set of lit notes (from a "What it saw" chip): fly over to them once.
  const litKey = [...lit].sort().join("|");
  if (litKey && litKey !== view.litKey) {
    const c = centerOf([...lit].map((p) => byPath.get(p)).filter(Boolean));
    view.goal = { tx: c.x, ty: c.y, tz: c.z, dist: 520 };
  }
  view.litKey = litKey;
  if (litLabel) stage.setAttribute("aria-description", `Lit up: ${litLabel}`);

  select(selected, { tell: false }); // show it; don't change the page's selection just by drawing
  current = { root, destroy };
  return root;
}
