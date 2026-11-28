// logo.js – Roundtable's logo (owner's pick A6): a bold lowercase "roundtable" whose "o" is
// a ring (the table) with one seat dot, in a blue-to-violet gradient with a soft glow.
// The small mark (the ring alone) drops the glow, because a blur looks muddy at small sizes.
// Colors come from tokens.css (--logo-a, --logo-b), so dark and light themes both work.

import { svgEl as el } from "./dom.js";

let count = 0; // each logo gets its own ids: a hidden copy's gradient or mask can't be borrowed

/** Ring shapes on a 64 x 64 grid. "bold" matches the wordmark's letters; "mark" is the small icon. */
const WEIGHTS = {
  bold: { r: 15.5, stroke: 10, seat: { cx: 42.96, cy: 21.04, r: 4 } }, // outer radius 20.5
  mark: { r: 17, stroke: 7, seat: { cx: 44.02, cy: 19.98, r: 4.5 } },
};

/** The ring with its seat dot. A mask cuts a small gap in the ring around the dot. */
function ring({ glow, weight = "mark" }) {
  const w = WEIGHTS[weight];
  const id = `rt-logo-${++count}`;
  const grad = el(
    "linearGradient",
    { id: `${id}-g`, x1: 0, y1: 0, x2: 1, y2: 1 },
    el("stop", { offset: 0, style: "stop-color: var(--logo-a)" }),
    el("stop", { offset: 1, style: "stop-color: var(--logo-b)" }),
  );
  // A mask shows what's white and hides what's black: the ring, minus a circle round the seat.
  const mask = el(
    "mask",
    { id: `${id}-m`, maskUnits: "userSpaceOnUse", x: 0, y: 0, width: 64, height: 64 },
    el("rect", { x: 0, y: 0, width: 64, height: 64, fill: "white" }),
    el("circle", { cx: w.seat.cx, cy: w.seat.cy, r: w.seat.r + 1.75, fill: "black" }),
  );
  // The glow: a blurred copy of the ring behind the sharp ring (a static effect, no motion).
  const blur = glow
    ? el("filter", { id: `${id}-f`, x: "-30%", y: "-30%", width: "160%", height: "160%" }, el("feGaussianBlur", { in: "SourceGraphic", stdDeviation: 2.2, result: "b" }), el("feMerge", {}, el("feMergeNode", { in: "b" }), el("feMergeNode", { in: "SourceGraphic" })))
    : null;
  const circle = el("circle", { cx: 32, cy: 32, r: w.r, fill: "none", stroke: `url(#${id}-g)`, "stroke-width": w.stroke, mask: `url(#${id}-m)`, filter: glow ? `url(#${id}-f)` : null });
  const seat = el("circle", { ...w.seat, fill: "currentColor" }); // one seat taken: the person's
  // The viewBox crops to the ring itself; overflow: visible lets the glow spill past the edge.
  return el("svg", { viewBox: "11 11 42 42", overflow: "visible", "aria-hidden": "true", focusable: "false" }, el("defs", {}, grad, mask, blur), circle, seat);
}

/** The wordmark: "r" + ring + "undtable". Screen readers hear "Roundtable". */
export function wordmark({ className = "" } = {}) {
  const wrap = document.createElement("span");
  wrap.className = `rt-wordmark ${className}`.trim();
  wrap.setAttribute("role", "img");
  wrap.setAttribute("aria-label", "Roundtable");
  const r = document.createElement("span");
  r.textContent = "r";
  const rest = document.createElement("span");
  rest.textContent = "undtable";
  wrap.append(r, ring({ glow: true, weight: "bold" }), rest);
  return wrap;
}

/** The mark alone (the ring), for small places like the top of the rail. No glow. */
export function logoMark({ label = "Roundtable" } = {}) {
  const wrap = document.createElement("span");
  wrap.className = "rt-mark";
  wrap.setAttribute("role", "img");
  wrap.setAttribute("aria-label", label);
  wrap.title = label;
  wrap.append(ring({ glow: false, weight: "mark" }));
  return wrap;
}
