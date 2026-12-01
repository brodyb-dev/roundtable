// health.js – "Check Brain health": a free check of the notes on this PC (no AI, no tokens). Pure, so tested.
//
// It flags three things that quietly make the AIs worse:
//   1. Size: a note over MAX_NOTE_BYTES (20 KB) is never sent to an AI (store.js readAll leaves it out),
//      and one close to it soon won't be. Split it, or let Tidy up shorten it.
//   2. Superseded: two notes about the same thing with different dates (same title or same file name once
//      the date is taken out). The older one may tell an AI something that's no longer true.
//   3. Broken [[links]]: a [[name]] that points to no note (renamed, deleted, or a typo).

import { noteDate } from "./context.js";

/** Notes bigger than this are left out of every AI's prompt (store.js readAll). */
export const MAX_NOTE_BYTES = 20_000;
/** A note this big is "close to the cutoff" (80% of it). */
export const NEAR_BYTES = 16_000;

const NEVER = /(^|\/)changelog\.md$/i; // written by the app; it grows on purpose

/** Pure: a title to compare notes by: the first heading (else the file name), without dates or "v2", lowercased. */
export function topicKey(path, text = "") {
  const heading = /^#{1,3}\s+(.+)$/m.exec(String(text ?? ""))?.[1] ?? "";
  const file = String(path ?? "").split("/").pop().replace(/\.md$/i, "");
  const clean = (s) => s.toLowerCase().replace(/\d{4}-\d{2}(-\d{2})?/g, " ").replace(/\b(v\d+|old|new|draft|copy)\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
  return { heading: clean(heading), file: clean(file) };
}

/** Pure: the [[links]] in a note that point to no note. `paths`: every note in the Brain (archived and private too). */
export function brokenLinks(files, paths) {
  const all = new Set([...paths].map((p) => p.toLowerCase()));
  const byBase = new Set([...paths].map((p) => p.split("/").pop().toLowerCase()));
  const out = [];
  for (const f of files) {
    const folder = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/") + 1).toLowerCase() : "";
    const seen = new Set();
    // Not inside code: `[[x]]` in a code span or block is an example, not a link.
    const text = String(f.text ?? "").replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
    for (const m of text.matchAll(/\[\[([^\]|#\n]{1,120})(?:[#|][^\]]*)?\]\]/g)) {
      const raw = m[1].trim().replace(/\\/g, "/");
      if (!raw || seen.has(raw.toLowerCase())) continue;
      seen.add(raw.toLowerCase());
      const withMd = (/\.md$/i.test(raw) ? raw : `${raw}.md`).toLowerCase();
      const found = all.has(withMd) || all.has(folder + withMd) || byBase.has(withMd.split("/").pop());
      if (!found) out.push({ from: f.path, link: raw });
    }
  }
  return out;
}

/** Pure: older dated notes that a newer dated note on the same topic seems to replace. */
export function supersededNotes(files) {
  const dated = files.filter((f) => !NEVER.test(f.path)).map((f) => ({ f, date: noteDate(f.text, f.path), key: topicKey(f.path, f.text) })).filter((x) => x.date);
  const out = [];
  const seen = new Set();
  for (const a of dated) {
    for (const b of dated) {
      if (a === b || a.date >= b.date) continue; // a is older than b
      // Same folder only: projects/a/progress.md and projects/b/progress.md are different projects, not versions.
      const dir = (p) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
      if (dir(a.f.path) !== dir(b.f.path)) continue;
      const same = (a.key.heading && a.key.heading === b.key.heading) || (a.key.file && a.key.file === b.key.file);
      if (!same || seen.has(a.f.path)) continue;
      seen.add(a.f.path);
      out.push({ path: a.f.path, date: a.date, newer: b.f.path, newerDate: b.date });
    }
  }
  return out.sort((x, y) => x.path.localeCompare(y.path));
}

/**
 * Pure: the whole health report.
 * @param {{ list: {path, bytes}[], files: {path, text}[] }} p
 *   list = every note with its size (listNotes); files = the notes' text (readAllNotes().files)
 * @returns {{ tooBig: {path, bytes}[], nearCutoff: {path, bytes}[], superseded: {path, date, newer, newerDate}[], broken: {from, link}[], ok: boolean }}
 */
export function brainHealth({ list = [], files = [] } = {}) {
  const sized = list.filter((n) => /\.md$/i.test(n.path) && !NEVER.test(n.path) && !/^archive\//i.test(n.path));
  const tooBig = sized.filter((n) => n.bytes > MAX_NOTE_BYTES).sort((a, b) => b.bytes - a.bytes);
  const nearCutoff = sized.filter((n) => n.bytes >= NEAR_BYTES && n.bytes <= MAX_NOTE_BYTES).sort((a, b) => b.bytes - a.bytes);
  const superseded = supersededNotes(files);
  const broken = brokenLinks(files, list.map((n) => n.path));
  return { tooBig, nearCutoff, superseded, broken, ok: !tooBig.length && !nearCutoff.length && !superseded.length && !broken.length };
}

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;

/** Pure: the report as plain lines (the Brain page's dialog and the idle clean-up's request use them). */
export function healthLines(report) {
  const lines = [];
  for (const n of report.tooBig) lines.push(`${n.path} is ${kb(n.bytes)}, over the 20 KB limit, so no AI is sent it. Split it into smaller notes or shorten it.`);
  for (const n of report.nearCutoff) lines.push(`${n.path} is ${kb(n.bytes)}, close to the 20 KB limit. Past it, no AI is sent it.`);
  for (const s of report.superseded) lines.push(`${s.path} (${s.date}) looks replaced by the newer ${s.newer} (${s.newerDate}). Archive or merge the older one so no AI reads stale facts.`);
  for (const b of report.broken) lines.push(`${b.from} links to [[${b.link}]], but there's no such note. Fix the name or remove the link.`);
  return lines;
}
