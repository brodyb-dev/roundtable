// logo.js – Roundtable's logo (owner's pick A6): a bold lowercase "roundtable" whose "o" is
// a ring (the table) with one seat dot, in a blue-to-violet gradient with a soft glow.
// The small mark (the ring alone) drops the glow, because a blur looks muddy at small sizes.
// Colors come from tokens.css (--logo-a, --logo-b), so dark and light themes both work.

const NS = "http://www.w3.org/2000/svg";
let count = 0; // each logo gets its own ids: a hidden copy's gradient can't be borrowed

function el(tag, attrs = {}, ...children) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  node.append(...children);
  return node;
}

/** The ring with its seat dot, drawn on a 64 x 64 grid. */
function ring({ glow }) {
  const id = `rt-logo-${++count}`;
  const grad = el(
    "linearGradient",
    { id: `${id}-g`, x1: 0, y1: 0, x2: 1, y2: 1 },
    el("stop", { offset: 0, style: "stop-color: var(--logo-a)" }),
    el("stop", { offset: 1, style: "stop-color: var(--logo-b)" }),
  );
  // The glow: a blurred copy of the ring behind the sharp ring (a static effect, no motion).
  const blur = el("filter", { id: `${id}-f`, x: "-30%", y: "-30%", width: "160%", height: "160%" }, el("feGaussianBlur", { in: "SourceGraphic", stdDeviation: 2.2, result: "b" }), el("feMerge", {}, el("feMergeNode", { in: "b" }), el("feMergeNode", { in: "SourceGraphic" })));
  const circle = el("circle", { cx: 32, cy: 32, r: 17, fill: "none", stroke: `url(#${id}-g)`, "stroke-width": 7, ...(glow ? { filter: `url(#${id}-f)` } : {}) });
  const seat = el("circle", { cx: 44.02, cy: 19.98, r: 4.5, fill: "currentColor" }); // one seat taken: the person's
  return el("svg", { viewBox: "0 0 64 64", "aria-hidden": "true", focusable: "false" }, el("defs", {}, grad, glow ? blur : ""), circle, seat);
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
  wrap.append(r, ring({ glow: true }), rest);
  return wrap;
}

/** The mark alone (the ring), for small places like the top of the rail. No glow. */
export function logoMark({ label = "Roundtable" } = {}) {
  const wrap = document.createElement("span");
  wrap.className = "rt-mark";
  wrap.setAttribute("role", "img");
  wrap.setAttribute("aria-label", label);
  wrap.title = label;
  wrap.append(ring({ glow: false }));
  return wrap;
}
