// teamRoutes.js – where the lines on the Team board run (pure, tested; workspaceView.js draws them).
//
// Owner request 2026-11-30 ("Mockup B"): straight, square-cornered lines instead of curves between card
// centers, which piled up on top of each other and ran behind the cards.
// - The Lead: one trunk down from its card to a bus, then a drop with an arrow onto each card with a task.
//   Cards on a wrapped second row are reached along a rail just left of all the cards.
// - Neighbours in a row: a short straight line across the gap between them.
// - Cards further apart in a row: down from one card into a lane under the row, across, and up into the
//   other (up to 3 lanes per row, each starting a little further from the card's middle).
// - Cards in different rows: down, across in the gap above the lower card, down.
// - The last task's card (or its checker) into the Result box.
// Arrows: "hands work to" points at who gets the work, "checks" at who is checked, "the Lead" at each seat;
// "talks to" (a line you drew) goes both ways, so it has no arrow.

const SAME_ROW = 24; // card tops closer than this (px) are in the same row
const LANE_GAP = 8; // between lanes under a row
const MAX_LANES = 3;

const cx = (r) => Math.round((r.left + r.right) / 2);

/** Rows of cards, top to bottom: [{ top, bottom, keys (left to right) }]. */
export function cardRows(rects) {
  const rows = [];
  for (const [key, r] of Object.entries(rects).sort(([, a], [, b]) => a.top - b.top || a.left - b.left)) {
    const row = rows.find((x) => Math.abs(x.top - r.top) < SAME_ROW);
    if (row) (row.keys.push(key), (row.bottom = Math.max(row.bottom, r.bottom)));
    else rows.push({ top: r.top, bottom: r.bottom, keys: [key] });
  }
  for (const row of rows) row.keys.sort((a, b) => rects[a].left - rects[b].left);
  return rows;
}

/**
 * Pure: the lines to draw.
 * @param {{rects: Object<string, {left:number,right:number,top:number,bottom:number}>, lead?: {left,right,top,bottom}|null,
 *   leadKey?: string|null, doers?: string[], links?: {a:string,b:string,kind:string}[], live?: Set<string>,
 *   end?: {left,right,top,bottom}|null, lastKey?: string|null, done?: boolean}} o
 *   rects: the team's cards (not the Lead), lead: the Lead's card, end: the Result box.
 * @returns {{d: string, kind: string, on: boolean, arrow: boolean}[]}  "on" lines last, so they're drawn on top.
 */
export function teamRoutes({ rects = {}, lead = null, leadKey = null, doers = [], links = [], live = new Set(), end = null, lastKey = null, done = false }) {
  const out = [];
  const rows = cardRows(rects);
  const rowOf = (k) => (k === leadKey ? -1 : rows.findIndex((r) => r.keys.includes(k))); // the Lead is above every row
  const rectOf = (k) => (k === leadKey ? lead : rects[k]);
  const left = Math.min(...Object.values(rects).map((r) => r.left));
  const rail = Math.round(left - 10);

  // 1. The Lead hands out the tasks.
  if (lead && rows.length) {
    const bus = Math.round(lead.bottom + (rows[0].top - lead.bottom) / 2);
    for (const k of doers) {
      const t = rects[k];
      if (!t) continue;
      const on = live.has(leadKey) && live.has(k);
      const d = rowOf(k) === 0
        ? `M${cx(lead)},${Math.round(lead.bottom)} V${bus} H${cx(t)} V${Math.round(t.top)}`
        : `M${cx(lead)},${Math.round(lead.bottom)} V${bus} H${rail} V${Math.round(t.top - 10)} H${cx(t)} V${Math.round(t.top)}`;
      out.push({ d, kind: "lead", on, arrow: true });
    }
  }

  // 2. Lines between the team's cards.
  const lanes = new Map(); // row index -> lanes used under it
  for (const l of links) {
    // Draw from the giver to the receiver: "checks" points at the one being checked (a), the rest at b.
    const [fromK, toK] = l.kind === "checks" ? [l.b, l.a] : [l.a, l.b];
    const A = rectOf(fromK), B = rectOf(toK);
    if (!A || !B) continue;
    const on = live.has(l.a) && live.has(l.b);
    const ra = rowOf(fromK), rb = rowOf(toK);
    let d;
    if (ra === rb) {
      const keys = rows[ra].keys;
      if (Math.abs(keys.indexOf(fromK) - keys.indexOf(toK)) === 1) {
        // neighbours: straight across the gap, at the middle of where both cards are
        const y = Math.round((Math.max(A.top, B.top) + Math.min(A.bottom, B.bottom)) / 2);
        d = A.left < B.left ? `M${Math.round(A.right)},${y} H${Math.round(B.left)}` : `M${Math.round(A.left)},${y} H${Math.round(B.right)}`;
      } else {
        const n = lanes.get(ra) ?? 0;
        lanes.set(ra, n + 1);
        const lane = Math.round(rows[ra].bottom + 10 + (n % MAX_LANES) * LANE_GAP);
        const shift = 14 + (n % MAX_LANES) * 10; // off the card's middle, so lanes' ends don't share a line either
        const dir = A.left < B.left ? 1 : -1;
        d = `M${cx(A) + dir * shift},${Math.round(A.bottom)} V${lane} H${cx(B) - dir * shift} V${Math.round(B.bottom)}`;
      }
    } else {
      const [up, down] = ra < rb ? [A, B] : [B, A];
      const y = Math.round(down.top - 18); // below any lanes of the row above (they end 26 px under it)
      // Into the lower card a little off its middle, on the side it comes from: its middle is the Lead's drop.
      const x = cx(down) + (cx(up) < cx(down) ? -16 : cx(up) > cx(down) ? 16 : 0);
      d = ra < rb
        ? `M${cx(up)},${Math.round(up.bottom)} V${y} H${x} V${Math.round(down.top)}`
        : `M${x},${Math.round(down.top)} V${y} H${cx(up)} V${Math.round(up.bottom)}`;
    }
    out.push({ d, kind: l.kind, on, arrow: l.kind !== "talks" });
  }

  // 3. The last task's card into the Result box.
  const last = lastKey ? rectOf(lastKey) : null;
  if (last && end) {
    const bus = Math.round(end.top - 12);
    // Green once the run is done (blue means "working now", and by then nobody is).
    out.push({ d: `M${cx(last)},${Math.round(last.bottom)} V${bus} H${cx(end)} V${Math.round(end.top)}`, kind: done ? "done" : "hands", on: false, arrow: true });
  }
  return [...out.filter((x) => !x.on), ...out.filter((x) => x.on)];
}
