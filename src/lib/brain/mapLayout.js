// mapLayout.js – positions for the Brain map: every note is a dot, grouped
// around its folder, with map.md in the middle. Pure, so it can be tested and
// drawn as plain SVG. Capped so a big folder can't slow a small PC down.

import { topFolder, baseName } from "./paths.js";
import { extractWikiTargets, stripCodeForLinks } from "./frontmatter.js";

export const MAX_NODES = 150;

/** The color groups, in legend order. assets/ and sources/ hold what agents found for later projects. */
export const GROUPS = ["map", "me", "projects", "assets", "sources", "skills", "learnings", "other"];

/** The color group of a note (matches the legend on the Brain page). */
export function groupOf(path) {
  if (path === "map.md") return "map";
  const top = topFolder(path);
  if (top === "me" || top === "projects" || top === "skills" || top === "assets" || top === "sources") return top;
  if (top === "learnings" || path === "learnings.md" || path === "corrections.md" || path === "changelog.md") return "learnings";
  return "other";
}

/**
 * Pure: the Constellation layout (the Brain page's 2D map). Each color group gets its own
 * neighbourhood around map.md; notes with more links are bigger; a short spring simulation
 * (a fixed number of steps, no randomness) spreads them out, so the map looks the same each time.
 * `pinned` (Map path -> {x, y}): notes the person dragged stay exactly where they were put.
 * About 150 notes x 60 steps: a few milliseconds, fine on a small PC.
 * @returns {{ nodes: {path, name, group, x, y, r, hub, pinned}[], edges: {from, to, kind}[], hidden: number }}
 */
export function layoutConstellation(paths, { links = [], width = 700, height = 520, pinned = null, steps = 60 } = {}) {
  const shown = [...new Set(paths)].sort().slice(0, MAX_NODES);
  const cx = width / 2;
  const cy = height / 2;
  // changelog.md names every note it logs, so its "links" would pull the whole map into one knot.
  links = links.filter(([a, b]) => a !== "changelog.md" && b !== "changelog.md");
  const degree = new Map();
  for (const [a, b] of links) {
    degree.set(a, (degree.get(a) ?? 0) + 1);
    degree.set(b, (degree.get(b) ?? 0) + 1);
  }
  // A small, repeatable "random" number per note (a hash of its name), so nothing jumps on redraw.
  const hash = (s) => {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return (h >>> 0) / 4294967295;
  };
  const groups = GROUPS.filter((g) => g !== "map" && shown.some((p) => groupOf(p) === g));
  const anchor = new Map([["map", { x: cx, y: cy }]]);
  groups.forEach((g, i) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * i) / groups.length;
    const d = Math.min(width, height) * (i % 2 ? 0.36 : 0.3);
    anchor.set(g, { x: cx + Math.cos(angle) * d * (width / height), y: cy + Math.sin(angle) * d });
  });
  const nodes = shown.map((path) => {
    const group = groupOf(path);
    const a = anchor.get(group);
    const pin = pinned?.get(path);
    const t = hash(`${path}:a`) * Math.PI * 2;
    const r = group === "map" ? 0 : 12 + hash(`${path}:r`) * 40;
    const deg = degree.get(path) ?? 0;
    return { path, name: baseName(path), group, x: pin ? pin.x : a.x + Math.cos(t) * r, y: pin ? pin.y : a.y + Math.sin(t) * r, vx: 0, vy: 0, r: path === "map.md" ? 12 : Math.min(10, 5 + Math.sqrt(deg) * 1.5), hub: path === "map.md" || deg >= 4, pinned: Boolean(pin) };
  });
  const at = new Map(nodes.map((n) => [n.path, n]));
  const edges = links.filter(([a, b]) => a !== b && at.has(a) && at.has(b)).map(([from, to]) => ({ from, to, kind: "link" }));
  const pad = 24;
  for (let step = 0; step < steps; step++) {
    // 1. Notes push each other apart (stronger when close).
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d2 = dx * dx + dy * dy + 16;
        const d = Math.sqrt(d2);
        const f = 260 / d2;
        if (!a.pinned) (a.vx -= (dx / d) * f), (a.vy -= (dy / d) * f);
        if (!b.pinned) (b.vx += (dx / d) * f), (b.vy += (dy / d) * f);
      }
    }
    // 2. Linked notes pull toward each other, across groups too.
    for (const e of edges) {
      const a = at.get(e.from);
      const b = at.get(e.to);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const pull = (d - 60) * 0.015;
      if (!a.pinned) (a.vx += (dx / d) * pull), (a.vy += (dy / d) * pull);
      if (!b.pinned) (b.vx -= (dx / d) * pull), (b.vy -= (dy / d) * pull);
    }
    // 3. A gentle pull back to the group's neighbourhood, and slowing down, so it settles.
    for (const n of nodes) {
      if (n.pinned) continue;
      const a = anchor.get(n.group);
      n.vx = (n.vx + (a.x - n.x) * 0.012) * 0.82;
      n.vy = (n.vy + (a.y - n.y) * 0.012) * 0.82;
      n.x = Math.max(pad, Math.min(width - pad, n.x + n.vx));
      n.y = Math.max(pad, Math.min(height - pad, n.y + n.vy));
    }
  }
  return {
    nodes: nodes.map(({ vx, vy, ...n }) => ({ ...n, x: round(n.x), y: round(n.y) })),
    edges,
    hidden: Math.max(0, paths.length - shown.length),
  };
}

const round = (n) => Math.round(n * 10) / 10;

/**
 * Links between notes found in their text: [text](projects/x.md), [[x]], [[x|alias]],
 * [[x#heading]] or a bare "learnings.md" (outside code blocks). Returns [fromPath, toPath] pairs for notes that exist.
 */
export function findLinks(files) {
  const paths = new Set(files.map((f) => f.path));
  const byLower = new Map(files.map((f) => [f.path.toLowerCase(), f.path]));
  const byBase = new Map(files.map((f) => [baseName(f.path).toLowerCase(), f.path]));
  const resolveTarget = (raw, folder) => {
    const clean = String(raw ?? "").trim().replace(/\\/g, "/");
    if (!clean) return null;
    const withMd = /\.md$/i.test(clean) ? clean : `${clean}.md`;
    const low = withMd.toLowerCase();
    return (
      (paths.has(withMd) ? withMd : null) ??
      byLower.get(low) ??
      (paths.has(folder + withMd) ? folder + withMd : null) ??
      byLower.get((folder + withMd).toLowerCase()) ??
      byBase.get(baseName(withMd).toLowerCase()) ??
      null
    );
  };
  const out = [];
  for (const f of files) {
    const seen = new Set();
    const folder = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/") + 1) : "";
    const addTarget = (raw) => {
      const target = resolveTarget(raw, folder);
      if (target && target !== f.path && !seen.has(target)) {
        seen.add(target);
        out.push([f.path, target]);
      }
    };
    for (const target of extractWikiTargets(f.text)) addTarget(target);
    const clean = stripCodeForLinks(f.text);
    for (const m of clean.matchAll(/\(([^)\s]+\.md)(?:#[^)\s]*)?\)|\b([\w-]+(?:\/[\w-]+)*\.md)\b/g)) {
      addTarget(m[1] ?? m[2]);
    }
  }
  return out;
}

/**
 * Pure: lightweight 1-hop backlinks index from Brain files (excluding changelog.md).
 * @returns {{ outgoing: Map<string, string[]>, incoming: Map<string, string[]> }}
 */
export function backlinksIndex(files) {
  const outgoing = new Map();
  const incoming = new Map();
  const links = findLinks(files).filter(([a, b]) => a !== "changelog.md" && b !== "changelog.md");
  for (const [from, to] of links) {
    if (!outgoing.has(from)) outgoing.set(from, []);
    if (!incoming.has(to)) incoming.set(to, []);
    outgoing.get(from).push(to);
    incoming.get(to).push(from);
  }
  for (const list of outgoing.values()) list.sort();
  for (const list of incoming.values()) list.sort();
  return { outgoing, incoming };
}

/**
 * Pure: filter paths and links to `centerPath` + its 1-hop outgoing and incoming neighbors.
 * Falls back to all paths/links when `centerPath` is missing.
 */
export function localGraph(paths, links, centerPath) {
  if (!centerPath || !paths.includes(centerPath)) return { paths, links };
  const cleanLinks = links.filter(([a, b]) => a !== "changelog.md" && b !== "changelog.md");
  const keep = new Set([centerPath]);
  for (const [a, b] of cleanLinks) {
    if (a === centerPath) keep.add(b);
    if (b === centerPath) keep.add(a);
  }
  return {
    paths: paths.filter((p) => keep.has(p)),
    links: cleanLinks.filter(([a, b]) => keep.has(a) && keep.has(b)),
  };
}
