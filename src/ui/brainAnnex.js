// brainAnnex.js – the Brain annex beside a project's table (Projects > Team view).
//
// A small Constellation of the notes this project's seats are likely to use (its own folder,
// assets, sources, map, corrections, learnings, the agent rules), with lines firing from a seat
// to the note it reads, saves or suggests (synapseBeams.js), and a "who's who" card per seat:
// its name, its AI and what it's doing now. Foldable; open by default (settings.brainAnnex).
//
// Like the office, one annex is kept per open project and updated on each redraw, so a line
// that is firing isn't wiped out by the page redrawing.
//
// Owner note 2026-11-30 (mockup 2): every seat has a faint, lasting line to the Core (map.md), so the
// Brain never looks split in two; a note with no links gets a faint spoke to the Core too; the key
// notes have short labels; a click on a dot opens that note in the Brain; and one line above the
// map ("Builder is reading 3 notes: ...") keeps the last thing an agent did with a note.

import { h, render } from "./dom.js";
import { state, on } from "../state.js";
import { readAllNotes } from "../lib/brain/store.js";
import { layoutConstellation, findLinks } from "../lib/brain/mapLayout.js";
import { projectFolder } from "../lib/brain/projects.js";
import { seatKey } from "../lib/workspace/seats.js";
import { beamLayer, beamWords, chipSpot } from "./synapseBeams.js";
import { showInBrain } from "./lazyViews.js";

const W = 360;
const H = 260;
const MAP_LEFT = 84; // the notes sit right of this; the seats' chips have the left edge to themselves
const MAX_NOTES = 40; // small and quick, also on a slow PC
const CORE = "map.md";
const NS = "http://www.w3.org/2000/svg";
let current = null; // { folder, root, mapEl, cardsEl, liveEl, beams, at, notesKey }
let notesCache = null; // { at: ms, files }

on("brain", () => (notesCache = null)); // notes changed: read them again next time
on("brain-beam", (ev) => {
  if (!ev || !current?.beams || !document.body.contains(current.root)) return;
  // The live line keeps the last beam's words (it doesn't go blank when the line fades after 6 seconds).
  current.liveText = liveLine(ev);
  if (current.liveEl) current.liveEl.textContent = current.liveText;
  // A note that isn't on the little map yet but belongs there (it was only just saved): read the notes again,
  // and the redrawn map replays the line. Notes the annex never shows (another project's) don't cause a re-read.
  if (current.beams.fire(ev, current.at) || !current.project) return;
  const paths = ev.paths?.length ? ev.paths : [ev.path];
  if (annexNotes(paths, current.project.name, current.project.folder).length) (notesCache = null), drawMap(current, current.project);
});

/** Pure: the live line for a beam, e.g. "Builder is reading 3 notes: README.md, corrections.md...". */
export function liveLine(ev) {
  const [verb, list] = beamWords(ev);
  if (!list) return verb;
  return /^\d+ notes:/.test(list) ? `${verb} ${list}` : `${verb}: ${list}`; // "is reading 3 notes: ...", "saved a new note: x.md"
}

/**
 * Pure: the notes the annex shows for a project (its folder first), at most MAX_NOTES; the Core (map.md)
 * is never the one cut off. `folder` is the project's real folder (projects/<folder>/ in the Brain); the
 * name is only a fallback, because two projects with the same name get different folders ("flood-map-2").
 */
export function annexNotes(paths, projectName, folder = null) {
  const own = folder ? `projects/${folder}/` : projectName ? `${projectFolder(projectName)}/` : null;
  const core = new Set([CORE, "corrections.md", "learnings.md", "me/agent-rules.md"]);
  const pick = (p) => core.has(p) || (own && p.startsWith(own)) || /^(assets|sources)\//.test(p);
  // The project's brief first, then its other notes, then the rest (a to z).
  const rank = (p) => (own && p === `${own}README.md` ? 0 : own && p.startsWith(own) ? 1 : 2);
  const out = paths.filter(pick).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  if (out.length > MAX_NOTES && out.indexOf(CORE) >= MAX_NOTES) return [...out.slice(0, MAX_NOTES - 1), CORE];
  return out.slice(0, MAX_NOTES);
}

/** Pure: the short label a key note gets on the little map, or null (most dots only show their name on hover). */
export function annexLabel(path, folder = null) {
  const fixed = { [CORE]: "Core", "me/agent-rules.md": "rules", "corrections.md": "corrections", "learnings.md": "learnings" };
  if (fixed[path]) return fixed[path];
  if (folder && path === `projects/${folder}/README.md`) return "brief";
  return null;
}

/** Pure: the notes with no line to any other note: each gets a faint spoke to the Core, so nothing floats loose. */
export function hubSpokes(paths, edges) {
  if (!paths.includes(CORE)) return [];
  // Linked notes form clusters (e.g. the brief and its notes). Every cluster with no path to the Core gets one spoke,
  // to its first note (the brief comes first), so no part of the map floats free.
  const up = new Map(paths.map((p) => [p, p]));
  const root = (p) => (up.get(p) === p ? p : root(up.get(p)));
  for (const e of edges) if (up.has(e.from) && up.has(e.to)) up.set(root(e.from), root(e.to));
  const core = root(CORE), done = new Set();
  return paths.filter((p) => { const g = root(p); if (g === core || done.has(g)) return false; done.add(g); return true; });
}

/**
 * Pure: where each label goes, so labels don't sit on each other: right of its dot, else left, else under it;
 * a label with no free spot is left out (its dot still has its hover name). Sizes are in map units.
 * @param {{x: number, y: number, r: number, text: string, path?: string}[]} items  the most important first
 * @returns {{x: number, y: number, text: string, anchor: "start"|"end"|"middle", path?: string}[]}
 */
export function placeLabels(items, { width = W, height = H, left = 2, charW = 5.4, lineH = 10 } = {}) {
  const boxes = items.map((n) => ({ x0: n.x - n.r, y0: n.y - n.r, x1: n.x + n.r, y1: n.y + n.r })); // the dots themselves
  const out = [];
  const free = (b) => b.x0 >= left && b.x1 <= width - 2 && b.y0 >= 2 && b.y1 <= height - 2 && !boxes.some((o) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0);
  for (const n of items) {
    const w = n.text.length * charW;
    const tries = [
      { anchor: "start", x: n.x + n.r + 3, y: n.y + 3, box: { x0: n.x + n.r + 2, x1: n.x + n.r + 4 + w, y0: n.y - lineH / 2, y1: n.y + lineH / 2 } },
      { anchor: "end", x: n.x - n.r - 3, y: n.y + 3, box: { x0: n.x - n.r - 4 - w, x1: n.x - n.r - 2, y0: n.y - lineH / 2, y1: n.y + lineH / 2 } },
      { anchor: "middle", x: n.x, y: n.y + n.r + lineH, box: { x0: n.x - w / 2, x1: n.x + w / 2, y0: n.y + n.r + 1, y1: n.y + n.r + 1 + lineH } },
    ];
    const spot = tries.find((t) => free(t.box));
    if (!spot) continue;
    boxes.push(spot.box);
    out.push({ x: spot.x, y: spot.y, text: n.text, anchor: spot.anchor, path: n.path });
  }
  return out;
}

/** Pure: what a seat is doing now, in a few words. */
export function seatDoing(project, seat) {
  const run = project.run;
  const tasks = run?.plan?.tasks ?? [];
  const k = seatKey(seat);
  const mine = tasks.find((t) => t.seat === k && ["working", "review"].includes(t.state));
  const title = String(mine?.title ?? "");
  if (mine) return mine.state === "review" ? `Task ${mine.n}: being checked` : `Task ${mine.n}: ${title.length > 28 ? `${title.slice(0, 27).trimEnd()}...` : title}`;
  const checking = tasks.find((t) => t.checker === k && t.state === "review");
  if (checking) return `Checking task ${checking.n}`;
  if (seat.role === "lead" && run?.status === "planning") return "Planning";
  if (seat.role === "lead" && run?.status === "done") return "Summed up the run";
  return "Ready";
}

async function brainFiles() {
  if (!notesCache || Date.now() - notesCache.at > 60_000) {
    try {
      notesCache = { at: Date.now(), files: (await readAllNotes()).files };
    } catch {
      notesCache = { at: Date.now(), files: [] };
    }
  }
  return notesCache.files;
}

async function drawMap(a, project) {
  const files = await brainFiles();
  if (a !== current) return; // another project opened (or the page closed) while the notes loaded
  let paths = annexNotes(files.map((f) => f.path), project.name, project.folder);
  if (!paths.includes(CORE)) paths = [...paths.slice(0, MAX_NOTES - 1), CORE]; // the Core is always there, the hub every seat links to
  const seats = (project.seats ?? []).filter((s) => s.modelId);
  const key = JSON.stringify([paths, seats.map((s) => [s.role, s.name])]);
  if (key === a.notesKey && a.mapEl.firstChild) return;
  a.notesKey = key;
  const links = findLinks(files.filter((f) => paths.includes(f.path)));
  // The notes are laid out right of the seat chips' column, then moved over.
  const laid = layoutConstellation(paths, { links, width: W - MAP_LEFT, height: H, steps: 40 });
  const nodes = laid.nodes.map((n) => ({ ...n, x: n.x + MAP_LEFT }));
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, class: "annex-map", role: "group", "aria-label": `The ${paths.length} Brain notes this project's agents are most likely to use. Select a note to open it in the Brain.` });
  const at = new Map(nodes.map((n) => [n.path, n]));
  const core = at.get(CORE);
  // Under everything: a faint spoke from the Core to each note with no links, and a faint tether from each seat to the Core.
  for (const p of hubSpokes(paths, laid.edges)) { const t = at.get(p); svg.append(svgEl("line", { x1: core.x, y1: core.y, x2: t.x, y2: t.y, class: "annex-spoke" })); }
  const chips = [...new Map(seats.map((s) => [s.role, s])).values()]; // one chip per job (chipSpot places by job)
  for (const s of chips) { const c = chipSpot(s.role, H); svg.append(svgEl("line", { x1: c.x, y1: c.y, x2: core.x, y2: core.y, class: "annex-tether" })); }
  for (const e of laid.edges) {
    const f = at.get(e.from);
    const t = at.get(e.to);
    svg.append(svgEl("line", { x1: f.x, y1: f.y, x2: t.x, y2: t.y, class: "brain-edge is-link" }));
  }
  for (const n of nodes) {
    const c = svgEl("circle", { cx: n.x, cy: n.y, r: Math.max(3, n.r * 0.7), class: `annex-dot g-${n.group}`, tabindex: 0, role: "button", "aria-label": `Open ${n.path} in the Brain` });
    c.append(svgEl("title", {}, n.path));
    const open = () => showInBrain({ path: n.path, view: "note" });
    c.addEventListener("click", open);
    c.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
    svg.append(c);
  }
  // Short labels on the Core and the key notes (the Core first, so it always gets its label).
  const keyNodes = nodes.map((n) => ({ ...n, text: annexLabel(n.path, project.folder), r: Math.max(3, n.r * 0.7) })).filter((n) => n.text).sort((x, y) => (y.path === CORE) - (x.path === CORE));
  for (const l of placeLabels(keyNodes, { left: MAP_LEFT })) {
    svg.append(svgEl("text", { x: l.x, y: l.y, "text-anchor": l.anchor, class: "annex-label" }, l.text));
    at.get(l.path).labeled = true; // a beam to this dot doesn't add a second label (synapseBeams.js)
  }
  // The seats' chips on the left edge, where their lines start (the beams start there too).
  for (const s of chips) {
    const c = chipSpot(s.role, H), name = s.name.length > 11 ? `${s.name.slice(0, 10)}.` : s.name, w = name.length * 5.6 + 12;
    const g = svgEl("g", { class: "annex-seat", transform: `translate(${c.x - w / 2},${c.y - 8})` });
    g.append(svgEl("rect", { width: w, height: 16, rx: 8 }), svgEl("text", { x: w / 2, y: 11.5, "text-anchor": "middle" }, name));
    svg.append(g);
  }
  a.mapEl.replaceChildren(svg);
  a.beams = beamLayer(svg, { width: W, height: H, small: true });
  a.at = at;
  a.beams.replay(at);
}

/** An SVG element with attributes (and text, set as text: note names are never markup). */
function svgEl(tag, attrs, text = null) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text != null) e.textContent = text;
  return e;
}

function drawCards(a, project, labelOf) {
  const seats = project.seats.filter((s) => s.modelId);
  render(
    a.cardsEl,
    seats.map((s) =>
      h(
        "li",
        { class: "annex-card", ...(/^#[0-9a-f]{6}$/i.test(s.color ?? "") ? { style: `--seat:${s.color}` } : {}) }, // no color: the CSS uses --accent
        h("b", {}, s.name),
        h("span", {}, labelOf?.(s.modelId) ?? s.modelId),
        h("span", { class: "faint" }, seatDoing(project, s)),
      ),
    ),
  );
}

/**
 * The annex for a project (kept while the project is open).
 * @param {object} project
 * @param {{ labelOf?: (modelId) => string }} ctx
 */
export function brainAnnex(project, { labelOf } = {}) {
  const open = state.settings.brainAnnex !== false;
  if (!current || current.folder !== project.folder) {
    const root = h("section", { class: "annex", "aria-label": "Brain annex" });
    current = { folder: project.folder, root, mapEl: h("div", { class: "annex-map-box" }), cardsEl: h("ul", { class: "annex-cards", "aria-label": "Who's who at the table" }), beams: null, at: new Map(), notesKey: null, liveText: null };
  }
  const a = current;
  a.project = project;
  // One line that keeps what an agent last did with a note (the lines on the map fade after a few seconds).
  a.liveEl = h("p", { class: "annex-live", title: "The last note an agent read, saved or suggested" }, a.liveText ?? "No notes used yet. When an agent reads, saves or suggests a note, it shows here.");
  // Shown or hidden from the "Brain annex" button in the project's top bar (annexToggle in workspaceView.js).
  a.root.hidden = !open;
  a.root.replaceChildren(
    h("div", { class: "annex-head" }, h("b", {}, "Brain annex"), h("span", { class: "faint" }, " what the agents read and add")),
    ...(open ? [a.cardsEl, a.liveEl, a.mapEl, h("p", { class: "faint annex-key" }, "Amber: reading a note. Green: saved one. Violet: suggests one for your OK. Faint lines: every seat's link to the Core. Select a dot to open its note.")] : []),
  );
  if (open) {
    drawCards(a, project, labelOf);
    drawMap(a, project);
  }
  return a.root;
}

/** Forget the annex (the Projects page closed). */
export function stopAnnex() {
  current = null;
}
