// brainAnnex.js – the Brain annex beside a project's table (Projects > Team view).
//
// A small Constellation of the notes this project's seats are likely to use (its own folder,
// assets, sources, map, corrections, learnings, the agent rules), with lines firing from a seat
// to the note it reads, saves or suggests (synapseBeams.js), and a "who's who" card per seat:
// its name, its AI and what it's doing now. Foldable; open by default (settings.brainAnnex).
//
// Like the office, one annex is kept per open project and updated on each redraw, so a line
// that is firing isn't wiped out by the page redrawing.

import { h, render } from "./dom.js";
import { state, on, saveSettings } from "../state.js";
import { readAllNotes } from "../lib/brain/store.js";
import { layoutConstellation, findLinks } from "../lib/brain/mapLayout.js";
import { projectFolder } from "../lib/brain/projects.js";
import { seatKey } from "../lib/workspace/seats.js";
import { beamLayer } from "./synapseBeams.js";

const W = 360;
const H = 260;
const MAX_NOTES = 40; // small and quick, also on a slow PC
let current = null; // { folder, root, mapEl, cardsEl, beams, at, notesKey }
let notesCache = null; // { at: ms, files }

on("brain", () => (notesCache = null)); // notes changed: read them again next time
on("brain-beam", (ev) => {
  if (!ev || !current?.beams || !document.body.contains(current.root)) return;
  // A note that isn't on the little map yet but belongs there (it was only just saved): read the notes again,
  // and the redrawn map replays the line. Notes the annex never shows (another project's) don't cause a re-read.
  if (current.beams.fire(ev, current.at) || !current.project) return;
  const paths = ev.paths?.length ? ev.paths : [ev.path];
  if (annexNotes(paths, current.project.name).length) (notesCache = null), drawMap(current, current.project);
});

/** Pure: the notes the annex shows for a project (its folder first), at most MAX_NOTES. */
export function annexNotes(paths, projectName) {
  const own = projectName ? `${projectFolder(projectName)}/` : null;
  const core = new Set(["map.md", "corrections.md", "learnings.md", "me/agent-rules.md"]);
  const pick = (p) => core.has(p) || (own && p.startsWith(own)) || /^(assets|sources)\//.test(p);
  // The project's brief first, then its other notes, then the rest (a to z).
  const rank = (p) => (own && p === `${own}README.md` ? 0 : own && p.startsWith(own) ? 1 : 2);
  return paths.filter(pick).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).slice(0, MAX_NOTES);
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
  const paths = annexNotes(files.map((f) => f.path), project.name);
  const key = paths.join("|");
  if (key === a.notesKey && a.mapEl.firstChild) return;
  a.notesKey = key;
  const links = findLinks(files.filter((f) => paths.includes(f.path)));
  const { nodes, edges } = layoutConstellation(paths, { links, width: W, height: H, steps: 40 });
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("class", "annex-map");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", paths.length ? `The ${paths.length} Brain notes this project's agents are most likely to use` : "No Brain notes yet");
  const at = new Map(nodes.map((n) => [n.path, n]));
  for (const e of edges) {
    const line = document.createElementNS(NS, "line");
    const f = at.get(e.from);
    const t = at.get(e.to);
    for (const [k, v] of Object.entries({ x1: f.x, y1: f.y, x2: t.x, y2: t.y, class: "brain-edge is-link" })) line.setAttribute(k, v);
    svg.append(line);
  }
  for (const n of nodes) {
    const c = document.createElementNS(NS, "circle");
    for (const [k, v] of Object.entries({ cx: n.x, cy: n.y, r: Math.max(3, n.r * 0.7), class: `annex-dot g-${n.group}` })) c.setAttribute(k, v);
    const tip = document.createElementNS(NS, "title");
    tip.textContent = n.path;
    c.append(tip);
    svg.append(c);
  }
  a.mapEl.replaceChildren(svg);
  a.beams = beamLayer(svg, { width: W, height: H, small: true });
  a.at = at;
  a.beams.replay(at);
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
 * @param {{ labelOf?: (modelId) => string, redraw?: () => void }} ctx
 */
export function brainAnnex(project, { labelOf, redraw } = {}) {
  const open = state.settings.brainAnnex !== false;
  if (!current || current.folder !== project.folder) {
    const root = h("section", { class: "annex", "aria-label": "Brain annex" });
    current = { folder: project.folder, root, mapEl: h("div", { class: "annex-map-box" }), cardsEl: h("ul", { class: "annex-cards", "aria-label": "Who's who at the table" }), beams: null, at: new Map(), notesKey: null };
  }
  const a = current;
  a.project = project;
  const toggleBtn = h("button", { type: "button", class: "btn-text", "aria-label": open ? "Hide the Brain annex" : "Show the Brain annex", "aria-expanded": String(open), onclick: () => saveSettings({ brainAnnex: !open }).then(() => redraw?.()) }, open ? "Hide" : "Show");
  a.root.replaceChildren(
    h("div", { class: "annex-head" }, h("b", {}, "Brain annex"), h("span", { class: "faint" }, open ? " what the agents read and add" : ""), h("span", { class: "grow" }), toggleBtn),
    ...(open ? [a.cardsEl, a.mapEl, h("p", { class: "faint annex-key" }, "Amber: reading a note. Green: saved one. Violet: suggests one for your OK.")] : []),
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
