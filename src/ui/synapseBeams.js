// synapseBeams.js – the lines that fire on a Brain map when a project's seat reads a note,
// saves one, or suggests one (seatBrain.js sends a "brain-beam" event; state.emit passes it on).
// Used by the Brain page's Constellation and by the Brain annex beside a project's table.
//
// Each beam starts at a chip with the seat's name and ends at the note(s); a small card says
// who is doing what with which note, so the lines are never a mystery. The layer ignores the
// mouse (pointer-events: none), so the map's own clicks and drags keep working underneath.
// Colors keep their one meaning: amber = a note being read, green = saved, violet = a suggestion.

import { on } from "../state.js";

const NS = "http://www.w3.org/2000/svg";
const SHOW_MS = 6000;
const MAX_LIVE = 3; // a busy run never fills the map with lines

// The last few beams, kept for a few seconds: a map that redraws (a new note was just saved, so
// the Brain reloads) or isn't drawn yet replays them, so a line to a brand-new note still shows.
const recent = [];
on("brain-beam", (ev) => {
  if (!ev) return;
  recent.push({ ev, at: Date.now() });
  while (recent.length > 12) recent.shift();
});

/** The beams from the last few seconds, oldest first. */
export function recentBeams(now = Date.now()) {
  return recent.filter((r) => now - r.at < SHOW_MS).map((r) => r.ev);
}

/** Pure: the two lines of a beam's card. */
export function beamWords({ direction, seat = "An agent", paths = [] }) {
  const verb = { pull: `${seat} is reading`, write: `${seat} saved a new note`, suggest: `${seat} suggests a note (waits for your OK)` }[direction] ?? `${seat} used`;
  const list = paths.length > 1 ? `${paths.length} notes: ${paths.slice(0, 2).map((p) => p.split("/").pop()).join(", ")}${paths.length > 2 ? "..." : ""}` : paths[0] ?? "";
  return [verb, list];
}

/** Pure: the role order of the seat chips down the left edge (Lead at the top). */
export function chipSpot(role, height) {
  const order = ["lead", "builder", "reviewer", "researcher"];
  const i = Math.max(0, order.indexOf(role));
  return { x: 46, y: Math.round(height * (0.2 + i * 0.2)) };
}

function el(tag, attrs, text) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text != null) e.textContent = text; // note names are text, never markup
  return e;
}

/**
 * Add the beam layer to an SVG map (drawn last, on top). `width`/`height` are the SVG's viewBox size.
 * @returns {{ fire(ev, at): boolean, replay(at): void }}  fire: false when none of its notes is on this map (yet)
 */
export function beamLayer(svg, { width, height, small = false }) {
  const layer = el("g", { class: "beam-layer", "pointer-events": "none", "aria-hidden": "true" });
  svg.append(layer);
  const live = [];
  const shown = new WeakSet(); // each beam fires once per map
  function fire(ev, at) {
    if (shown.has(ev)) return true;
    let paths = (ev.paths?.length ? ev.paths : [ev.path]).filter((p) => at.has(p));
    // A suggestion for a brand-new note: the note doesn't exist until you approve it, so the line
    // goes to a dashed "new note" ring in the corner instead of nowhere.
    const ghost = !paths.length && ev.direction === "suggest" && ev.path ? { x: width - 40, y: height - 36 } : null;
    if (ghost) paths = [ev.path];
    if (!paths.length) return false;
    shown.add(ev);
    while (live.length >= MAX_LIVE) live.shift().remove();
    const from = chipSpot(ev.role, height);
    const g = el("g", { class: `beam beam-${ev.direction ?? "pull"}` });
    if (ghost) g.append(el("circle", { class: "beam-ghost", cx: ghost.x, cy: ghost.y, r: small ? 8 : 12 }), el("text", { class: "beam-ghost-text", x: ghost.x, y: ghost.y + (small ? 20 : 28), "text-anchor": "middle" }, "new note"));
    for (const p of paths.slice(0, 6)) {
      const to = ghost ?? at.get(p);
      const mx = (from.x + to.x) / 2;
      const my = Math.min(from.y, to.y) - 30;
      g.append(el("path", { class: "beam-line", d: `M ${from.x} ${from.y} Q ${mx} ${my} ${to.x} ${to.y}` }));
      g.append(el("circle", { class: "beam-end", cx: to.x, cy: to.y, r: small ? 5 : 8 }));
      // On the small annex map most dots have no names, so the note a line reaches gets a short label while it fires
      // (unless the annex already labels that dot: "Core", "rules", "brief"...).
      if (small && !ghost && !to.labeled) g.append(el("text", { class: "beam-label", x: to.x, y: to.y - 8, "text-anchor": "middle" }, p.split("/").pop().replace(/\.md$/, "")));
    }
    // The seat chip
    const name = ev.seat ?? "Agent";
    const cw = name.length * 7 + 20;
    const chip = el("g", { transform: `translate(${from.x - cw / 2},${from.y - 12})` });
    chip.append(el("rect", { class: "beam-chip", width: cw, height: 24, rx: 12 }), el("text", { class: "beam-chip-text", x: cw / 2, y: 16, "text-anchor": "middle" }, name));
    g.append(chip);
    // The card: who, what, which note. The annex shows the same words in its live line above the map
    // (brainAnnex.js, .annex-live), so on its small map a card would only cover the dots.
    if (!small) {
      const [l1, l2] = beamWords({ ...ev, paths });
      const w = Math.max(l1.length, l2.length) * 6.6 + 20;
      const first = ghost ?? at.get(paths[0]);
      const x = Math.min(Math.max(8, (from.x + first.x) / 2 - w / 2), width - w - 8);
      const y = Math.max(8, Math.min(from.y, first.y) - 70);
      const card = el("g", { transform: `translate(${x},${y})` });
      card.append(el("rect", { class: "beam-card", width: w, height: 40, rx: 8 }), el("text", { class: "beam-card-verb", x: 10, y: 16 }, l1), el("text", { class: "beam-card-path", x: 10, y: 32 }, l2));
      g.append(card);
    }
    layer.append(g);
    live.push(g);
    setTimeout(() => {
      g.remove();
      const i = live.indexOf(g);
      if (i >= 0) live.splice(i, 1);
    }, SHOW_MS);
    return true;
  }
  /** Fire the beams of the last few seconds that this map hasn't shown yet. */
  const replay = (at) => recentBeams().forEach((ev) => fire(ev, at));
  return { fire, replay };
}
