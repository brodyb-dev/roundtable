// mapLayout.js – positions for the Brain map: every note is a dot, grouped
// around its folder, with map.md in the middle. Pure, so it can be tested and
// drawn as plain SVG. Capped so a big folder can't slow a small PC down.

import { topFolder, baseName } from "./paths.js";

export const MAX_NODES = 150;

/** The color group of a note (matches the legend on the Brain page). */
export function groupOf(path) {
  if (path === "map.md") return "map";
  const top = topFolder(path);
  if (top === "me" || top === "projects" || top === "skills") return top;
  if (path === "learnings.md" || path === "corrections.md" || path === "changelog.md") return "learnings";
  return "other";
}

/**
 * @param {string[]} paths  every note
 * @param {{ links?: [string, string][], width?: number, height?: number }} opts  links = note-to-note references
 * @returns {{ nodes: {path, name, group, x, y, r, hub?}[], edges: {from, to, kind}[], hidden: number }}
 */
export function layoutMap(paths, { links = [], width = 700, height = 520 } = {}) {
  const shown = [...paths].sort().slice(0, MAX_NODES);
  if (shown.includes("map.md")) shown.splice(shown.indexOf("map.md"), 1);
  const cx = width / 2;
  const cy = height / 2;
  const nodes = [{ path: "map.md", name: "map.md", group: "map", x: cx, y: cy, r: 14, hub: true }];
  const edges = [];
  // Clusters: one per top folder; files at the top level form one cluster too.
  const clusters = new Map();
  for (const p of shown) {
    const key = topFolder(p) || "(top)";
    if (!clusters.has(key)) clusters.set(key, []);
    clusters.get(key).push(p);
  }
  const keys = [...clusters.keys()];
  const ring = Math.min(width, height) * 0.32;
  keys.forEach((key, k) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * k) / Math.max(keys.length, 1);
    const hx = cx + Math.cos(angle) * ring;
    const hy = cy + Math.sin(angle) * ring;
    const files = clusters.get(key);
    const spread = Math.min(26 + files.length * 6, Math.min(width, height) * 0.16);
    files.forEach((p, i) => {
      const a = angle + (2 * Math.PI * i) / files.length + 0.4;
      const single = files.length === 1;
      nodes.push({
        path: p,
        name: baseName(p),
        group: groupOf(p),
        x: round(single ? hx : hx + Math.cos(a) * spread),
        y: round(single ? hy : hy + Math.sin(a) * spread),
        r: 6,
      });
      edges.push({ from: "map.md", to: p, kind: "tree" });
    });
  });
  const have = new Set(nodes.map((n) => n.path));
  for (const [a, b] of links) if (a !== b && have.has(a) && have.has(b)) edges.push({ from: a, to: b, kind: "link" });
  return { nodes, edges, hidden: Math.max(0, paths.length - MAX_NODES) };
}

const round = (n) => Math.round(n * 10) / 10;

/**
 * Links between notes found in their text: [text](projects/x.md), [[x]] or a bare
 * "learnings.md". Returns [fromPath, toPath] pairs for notes that exist.
 */
export function findLinks(files) {
  const paths = new Set(files.map((f) => f.path));
  const byBase = new Map(files.map((f) => [baseName(f.path).toLowerCase(), f.path]));
  const out = [];
  for (const f of files) {
    const seen = new Set();
    const refs = [...String(f.text ?? "").matchAll(/\[\[([^\]]+)\]\]|\(([^)\s]+\.md)\)|\b([\w-]+(?:\/[\w-]+)*\.md)\b/g)];
    for (const m of refs) {
      const raw = (m[1] ?? m[2] ?? m[3] ?? "").trim().replace(/\\/g, "/");
      const withMd = /\.md$/i.test(raw) ? raw : `${raw}.md`;
      // A bare name ("decisions.md") means the note next to this one first (projects/rpg/decisions.md),
      // and only then any note with that name. Otherwise every project's "decisions.md" pointed at one project.
      const folder = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/") + 1) : "";
      const target = paths.has(withMd) ? withMd : paths.has(folder + withMd) ? folder + withMd : byBase.get(baseName(withMd).toLowerCase());
      if (target && target !== f.path && !seen.has(target)) {
        seen.add(target);
        out.push([f.path, target]);
      }
    }
  }
  return out;
}
