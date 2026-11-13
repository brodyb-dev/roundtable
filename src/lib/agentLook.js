// agentLook.js – how an agent looks on the Team board: a small sketch icon
// and an accent color. Pure (no screen code), so it's tested.
//
// The 8 icons and 6 colors come from the owner's Gemini mockup
// (gemini-code-1794519636074.ts), ported from React to plain SVG text.
// Each color has a dark-theme and a light-theme version, so card borders
// and arrows reach 3:1 contrast on every card background (WCAG 1.4.11).

/**
 * The icons: SVG drawing commands on a 24x24 grid, drawn with the text color.
 * They're fixed strings written by us (not user data), like ui/icons.js.
 */
export const AGENT_ICONS = [
  { id: "king", label: "King", body: '<path d="M7 7l2.5 2L12 6l2.5 3L17 7v3H7V7z"/><circle cx="12" cy="13" r="3"/><path d="M9.5 14.5c.8 2 4.2 2 5 0"/><path d="M6 21c0-3 2.7-5 6-5s6 2 6 5"/>' },
  { id: "knight", label: "Knight", body: '<path d="M6 10a4 4 0 0 1 8 0v4l-4 2-4-2v-4z"/><path d="M7 10h6M10 10v5"/><path d="M4 20c0-2.5 2.5-4 6-4s6 1.5 6 4"/><path d="M19 5v14M17 15h4"/>' },
  { id: "mage", label: "Mage", body: '<path d="M5 9h10l-5-6-5 6z"/><path d="M7 9v3c0 2 1.5 4 3 4s3-2 3-4V9"/><path d="M4 20c0-2.5 2.5-4 6-4s6 1.5 6 4"/><circle cx="19" cy="7" r="2"/><path d="M19 9v11"/>' },
  { id: "scout", label: "Ranger/Scout", body: '<path d="M6 11a4 4 0 0 1 8 0v2H6v-2z"/><path d="M4 20c0-2.8 2.5-4.5 6-4.5s6 1.7 6 4.5"/><path d="M13 11l7-3v3l-7 2"/>' },
  { id: "advisor", label: "Advisor", body: '<circle cx="10" cy="8" r="3"/><path d="M4 20c0-3 2.5-5 6-5 1.8 0 3.4.6 4.5 1.6"/><rect x="16" y="11" width="4" height="8" rx="1"/><path d="M16 13h4M16 17h4"/>' },
  { id: "guardian", label: "Shield-Guard", body: '<path d="M12 2L4 5v6c0 5.5 3.5 10.5 8 12 4.5-1.5 8-6.5 8-12V5l-8-3z"/><circle cx="12" cy="10" r="2.5"/><path d="M8 17c0-1.5 1.5-2.5 4-2.5s4 1 4 2.5"/>' },
  { id: "scribe", label: "Scribe", body: '<circle cx="10" cy="8" r="3"/><path d="M4 20c0-3 2.5-5 6-5s6 2 6 5"/><path d="M16 15l4-8c-2 0-4 2-4 5v3z"/>' },
  { id: "cartographer", label: "Cartographer", body: '<path d="M6 8h8l-1-3H7L6 8z"/><circle cx="10" cy="11" r="2.8"/><path d="M4 20c0-2.8 2.5-4.5 6-4.5s6 1.7 6 4.5"/><circle cx="19" cy="15" r="2.5"/><path d="M19 13.5v3M17.5 15h3"/>' },
];

/**
 * Larger, more detailed portraits of the same 8 characters, used ONLY in the
 * identity dialog's big tiles (everywhere else uses the 20 px sketches above).
 * Our own line art: a 64 x 64 grid, thin strokes in the text color, no fills.
 */
export const AGENT_PORTRAITS = {
  // A king: crown with jewels, beard, fur collar.
  king: '<path d="M21 17 23 6l5 6 4-8 4 8 5-6 2 11z"/><path d="M21 17h22"/><circle cx="32" cy="9.5" r=".9"/><circle cx="25" cy="12" r=".7"/><circle cx="39" cy="12" r=".7"/><path d="M22 18c0 6 1 9 3 11M42 18c0 6-1 9-3 11"/><path d="M27 22h3M34 22h3"/><path d="M30 27c1 .8 3 .8 4 0"/><path d="M24 27c1 9 4 12 8 12s7-3 8-12"/><path d="M28 32c2 3 6 3 8 0"/><path d="M12 62c0-12 8-19 20-19s20 7 20 19"/><path d="M18 50c5 4 23 4 28 0"/><circle cx="24" cy="51" r=".8"/><circle cx="32" cy="52.5" r=".8"/><circle cx="40" cy="51" r=".8"/>',
  // A knight: closed helmet with a visor slit and plume, armored shoulders, a sword.
  knight: '<path d="M21 30V21c0-8 5-12 11-12s11 4 11 12v9c0 5-5 8-11 8s-11-3-11-8z"/><path d="M23 23h18M32 23v12"/><path d="M26 27h4M34 27h4"/><path d="M32 9c1-5 6-8 12-6-3 1-5 3-6 6"/><path d="M12 62c0-12 8-19 20-19s20 7 20 19"/><path d="M14 52c1-5 5-8 10-8M50 52c-1-5-5-8-10-8"/><path d="M32 43v19"/><path d="M55 6v38M51 44h8M55 44v8"/><circle cx="55" cy="54" r="1.6"/><path d="M53 9l2-3 2 3"/>',
  // A mage: tall pointed hat with a star, long beard, robe, a staff with an orb.
  mage: '<path d="M19 23 33 2l3 9 9 12"/><path d="M14 24c7 3 29 3 36 0"/><path d="M31 13l1 2 2 .3-1.5 1.4.4 2.1-1.9-1-1.9 1 .4-2.1L28 15.3l2-.3z"/><path d="M24 25c0 6 3 9 8 9s8-3 8-9"/><path d="M28 28h2M34 28h2"/><path d="M26 32c1 10 3 15 6 17 3-2 5-7 6-17"/><path d="M12 62c0-11 7-18 16-19M52 62c0-11-7-18-16-19"/><path d="M8 14v48"/><circle cx="8" cy="10" r="3.5"/><path d="M3 6l2 2M13 6l-2 2M8 3v2"/>',
  // A ranger/scout: wide-brim hat with a feather, scarf, quiver strap, a bow.
  scout: '<path d="M14 19c5-3 31-3 36 0-5 2-31 2-36 0z"/><path d="M23 18c0-7 4-10 9-10s9 3 9 10"/><path d="M41 12c4-5 9-7 12-7-2 3-6 6-11 8"/><path d="M24 20c0 8 3 13 8 13s8-5 8-13"/><path d="M28 24h2M34 24h2"/><path d="M29 29c2 1 4 1 6 0"/><path d="M24 36c5 3 11 3 16 0l-2 5h-12z"/><path d="M12 62c0-12 8-19 20-19s20 7 20 19"/><path d="M20 46l26 15"/><path d="M53 12c8 10 8 30 0 42"/><path d="M53 12v42"/><path d="M48 33h8M54 31l2 2-2 2"/>',
  // An advisor: neat hair, round glasses, collar, holding a rolled scroll.
  advisor: '<path d="M20 20c0-8 5-12 10-12s10 4 10 12"/><path d="M20 20c1 9 5 13 10 13s9-4 10-13"/><circle cx="26" cy="21" r="2.6"/><circle cx="34" cy="21" r="2.6"/><path d="M28.6 21h2.8"/><path d="M27 28c2 1.5 4 1.5 6 0"/><path d="M8 62c0-12 9-19 22-19 6 0 11 2 14 5"/><path d="M24 43l6 7 6-7"/><path d="M41 38h15v20H41z"/><path d="M41 38c-2 0-2-3 0-3h15c2 0 2 3 0 3M41 58c-2 0-2 3 0 3h15c2 0 2-3 0-3"/><path d="M44 43h9M44 47h9M44 51h6"/>',
  // A shield-guard: castle-style helmet with battlements, a big shield with a cross.
  guardian: '<path d="M20 29V14h4v4h4v-4h4v4h4v-4h4v4h4v11"/><path d="M20 29c0 6 5 9 12 9s12-3 12-9"/><path d="M24 25h16"/><path d="M27 29h3M34 29h3"/><path d="M10 62c0-12 8-19 20-19 4 0 7 1 10 2"/><path d="M38 38l14 4v10c0 6-7 10-7 10s-7-4-7-10z"/><path d="M45 43v17M39 50h12"/>',
  // A scribe: hair, a collar, an open book, a long quill.
  scribe: '<path d="M21 18c1-7 5-10 9-10s8 3 9 10"/><path d="M21 18c0 9 4 14 9 14s9-5 9-14"/><path d="M26 21h2M32 21h2"/><path d="M27 27c2 1 4 1 6 0"/><path d="M10 50c0-5 8-8 20-8s20 3 20 8"/><path d="M14 50c6-4 12-4 18 0 6-4 12-4 18 0v10c-6-4-12-4-18 0-6-4-12-4-18 0z"/><path d="M32 50v10"/><path d="M18 54h8M18 57h8M38 54h8"/><path d="M50 14c7 6 6 18-2 26l-3 4"/><path d="M50 14c-3 9-4 18-5 30"/><path d="M47 22l3-1M46 28l4-1M46 34l3-1"/>',
  // A cartographer: hard hat, a folded map with a route, a compass.
  cartographer: '<path d="M19 19c0-8 6-12 13-12s13 4 13 12"/><path d="M15 19h34"/><path d="M32 7v12"/><path d="M23 20c0 7 4 11 9 11s9-4 9-11"/><path d="M27 23h3M34 23h3"/><path d="M29 27c2 1 4 1 6 0"/><path d="M14 44c4-6 11-9 18-9s14 3 18 9"/><path d="M8 46l10-4 10 4 10-4v18l-10 3-10-4-10 4z"/><path d="M18 42v17M28 46v17"/><path d="M11 55c3-3 7-2 9-5s5-3 7-1" stroke-dasharray="2 2"/><circle cx="52" cy="28" r="7"/><path d="M52 22l2 6-2 6-2-6z"/><path d="M52 19v2M52 35v2"/>',
};

/** A portrait's SVG text (64 x 64, thin strokes in the text color). Unknown ids get the scribe. */
export function portraitSvg(iconId) {
  const body = AGENT_PORTRAITS[iconId] ?? AGENT_PORTRAITS.scribe;
  return `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
}

/**
 * The accent colors. `dark` is Gemini's color except slate, whose #475569
 * was too dark to see on the dark theme (about 2.3:1); `light` is a darker
 * shade for the light theme. tests/agentLook.test.js checks every pair.
 */
export const ACCENTS = [
  { id: "sky", label: "Sky blue", dark: "#38bdf8", light: "#0369a1" },
  { id: "amber", label: "Amber", dark: "#fbbf24", light: "#b45309" },
  { id: "emerald", label: "Emerald", dark: "#34d399", light: "#047857" },
  { id: "rose", label: "Rose", dark: "#f472b6", light: "#be185d" },
  { id: "violet", label: "Violet", dark: "#a78bfa", light: "#6d28d9" },
  { id: "slate", label: "Muted slate", dark: "#94a3b8", light: "#475569" },
];

/** The card backgrounds an accent must stand out against (from styles/tokens.css: --bg, --surface, --raised). */
export const BACKGROUNDS = {
  dark: ["#0f1115", "#171a21", "#1f242d"],
  light: ["#ffffff", "#f6f7f9", "#eef0f4"],
};

/** The look an agent gets when it has none of its own, by its id. */
export const DEFAULT_LOOKS = {
  manager: { icon: "king", color: "sky" },
  researcher: { icon: "scout", color: "sky" },
  reviewer: { icon: "guardian", color: "amber" },
  "code-gis-architect": { icon: "cartographer", color: "violet" },
  "career-coach": { icon: "advisor", color: "emerald" },
};
const FALLBACK_LOOK = { icon: "scribe", color: "slate" };

/**
 * An agent's icon and color: its own if they're valid, else its default.
 * @param {{id?: string, icon?: string, color?: string} | null | undefined} agent
 * @returns {{icon: string, color: string}}
 */
export function lookOf(agent) {
  const base = DEFAULT_LOOKS[agent?.id] ?? FALLBACK_LOOK;
  return {
    icon: AGENT_ICONS.some((i) => i.id === agent?.icon) ? agent.icon : base.icon,
    color: ACCENTS.some((c) => c.id === agent?.color) ? agent.color : base.color,
  };
}

/** The hex for a color in a theme ("dark" or "light"). Unknown ids get slate. */
export function accentHex(colorId, theme = "dark") {
  const accent = ACCENTS.find((c) => c.id === colorId) ?? ACCENTS.at(-1);
  return theme === "light" ? accent.light : accent.dark;
}

/** An icon's SVG text (24x24, drawn with the current text color). Unknown ids get the scribe. */
export function iconSvg(iconId) {
  const icon = AGENT_ICONS.find((i) => i.id === iconId) ?? AGENT_ICONS.find((i) => i.id === "scribe");
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${icon.body}</svg>`;
}

/**
 * Contrast ratio between two colors (WCAG 2), from 1 (none) to 21 (black on white).
 * NEW CONCEPT – "relative luminance": how bright a color looks to the eye.
 * Each channel is turned from screen values into light values (the 2.4 power
 * curve), weighted (green looks brightest), and the ratio of the two
 * luminances (+0.05 for screen glare) is the contrast.
 * @param {string} a  "#rrggbb"
 * @param {string} b  "#rrggbb"
 */
export function contrastRatio(a, b) {
  const luminance = (hex) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// ---------------- The Team board's layout (no screen code, so it's tested) ----------------

/**
 * The ring of cells for `count` cards in 2 columns, CLOCKWISE like the mockup:
 * top-left, top-right, down the right column, then back up the left column.
 *   4 cards:  1 2      6 cards:  1 2
 *             4 3                6 3
 *                                5 4
 * With an odd count the left column has one gap at the top of its way back up.
 * @returns {{row: number, col: number}[]}
 */
function ringCells(count) {
  const rows = Math.ceil(count / 2);
  const ring = [{ row: 0, col: 0 }];
  for (let r = 0; r < rows; r++) ring.push({ row: r, col: 1 }); // down the right
  for (let r = rows - 1; r >= 1; r--) ring.push({ row: r, col: 0 }); // back up the left
  return ring.slice(0, count);
}

/**
 * Where each step's card goes on the board, and the lines between them
 * (loop B, v0.99.8): the Manager hands to the first agent, the work goes round
 * the ring, the Reviewer comes LAST, and a RETURN line takes the work back to
 * the Manager (through the left margin into the Manager's left side).
 * Lines ("edges"):
 *   - "handoff": Manager -> first step, and each step -> the next one
 *   - "review": the line into a checking step (the loop Reviewer, or an older "checks" step)
 *   - "return": the last step -> the Manager
 *   - "feedback": the Reviewer -> the agent it sent back for a fix (`fixedStepId`), drawn
 *     only when used; older plans' "checks" steps -> the step they checked
 * 1 column: a straight chain down, with the return line in the left margin.
 * Pure function (no screen code), so it's tested; works for 1 to 8 cards.
 * @param {{id: string, loopReviewer?: boolean, checks?: string, revisedAfterReview?: boolean}[]} steps  in run order
 * @param {string|null} reviewerStepId  the loop Reviewer's step (it should be last)
 * @param {number} columns  1 or 2
 * @param {{fixedStepId?: string|null}} [opts]  the step the Reviewer sent back, once it did
 * @returns {{cells: {id: string, row: number, col: number}[], rows: number, edges: {from: string, to: string, kind: "handoff"|"review"|"return"|"feedback", used?: boolean}[]}}
 */
export function loopLayout(steps, reviewerStepId = null, columns = 2, { fixedStepId = null } = {}) {
  const twoCols = Math.floor(columns) >= 2 && steps.length > 1;
  const spots = twoCols ? ringCells(steps.length) : steps.map((_, i) => ({ row: i, col: 0 }));
  const cells = steps.map((s, i) => ({ id: s.id, ...spots[i] }));
  const edges = [];
  if (!steps.length) return { cells, rows: 0, edges };
  edges.push({ from: "manager", to: steps[0].id, kind: "handoff" });
  steps.forEach((s, i) => {
    if (i === 0) return;
    const checking = s.id === reviewerStepId || (s.checks && steps.slice(0, i).some((t) => t.id === s.checks));
    edges.push({ from: steps[i - 1].id, to: s.id, kind: checking ? "review" : "handoff" });
  });
  edges.push({ from: steps.at(-1).id, to: "manager", kind: "return" });
  // The fix line: from the Reviewer straight to the agent it sent back.
  if (reviewerStepId && fixedStepId && fixedStepId !== reviewerStepId && steps.some((s) => s.id === fixedStepId)) {
    edges.push({ from: reviewerStepId, to: fixedStepId, kind: "feedback", used: true });
  }
  // Older plans (v0.99.6–v0.99.7): a checking step -> the step it checked.
  steps.forEach((s, i) => {
    const target = steps.slice(0, i).find((t) => t.id === s.checks);
    if (target) edges.push({ from: s.id, to: target.id, kind: "feedback", used: Boolean(target.revisedAfterReview) });
  });
  return { cells, rows: Math.max(...cells.map((c) => c.row)) + 1, edges };
}

/**
 * The words a card says about its arrows (the arrows themselves are decoration
 * for screen readers): "Gets work from Manager · Hands off to Reviewer Agent · Checks Research Agent".
 * @param {string} stepId
 * @param {ReturnType<typeof loopLayout>["edges"]} edges
 * @param {(id: string) => string} nameOf  a step id (or "manager") to a name
 */
export function linkWords(stepId, edges, nameOf) {
  const parts = [];
  const from = edges.find((e) => e.to === stepId && e.kind !== "feedback");
  if (from) parts.push(`Gets work from ${nameOf(from.from)}`);
  const to = edges.find((e) => e.from === stepId && e.kind !== "feedback");
  parts.push(!to || to.to === "manager" ? "Hands back to the Manager" : `Hands off to ${nameOf(to.to)}`);
  const checks = edges.find((e) => e.from === stepId && e.kind === "feedback");
  if (checks) parts.push(checks.used ? `Sent ${nameOf(checks.to)} back for a fix` : `Checks ${nameOf(checks.to)}`);
  const checkedBy = edges.find((e) => e.to === stepId && e.kind === "feedback");
  if (checkedBy) parts.push(checkedBy.used ? `Sent back for a fix by ${nameOf(checkedBy.from)}` : `Checked by ${nameOf(checkedBy.from)}`);
  return parts.join(" · ");
}

/** The board's columns for its width: 2 from 760 px, else 1. */
export function boardColumns(width) {
  return width >= 760 ? 2 : 1;
}

/**
 * Board or List for a width: the List below 520 px (cards would be too
 * narrow). The Team tab and the board both call this with the SAME width
 * (the canvas's content width), so they always agree.
 * @param {number} width  0 = not on screen yet (then "board")
 * @returns {"board"|"list"}
 */
export function layoutForWidth(width) {
  return width > 0 && width < 520 ? "list" : "board";
}

// ---------------- v0.99.7: how strongly a card and its arrows show (by status) ----------------

/**
 * A card's tone: each agent keeps ITS OWN accent color; the status changes
 * how strongly it shows. `border` and `tint` are how much of the agent's color
 * is used (0 to 1); the pill always says the status in words.
 * @param {string} status  "waiting" | "running" | "revising" | "done" | "failed" | "stopped" | "skipped"
 * @param {"agree"|"revise"|null|undefined} [verdict]  a checking step's answer
 * @returns {{tone: string, border: number|"red", tint: number, glow: boolean, pill: {text: string, kind: "blue"|"amber"|"green"|"agreed"|"red"|"grey"}}}
 */
export function cardTone(status, verdict) {
  if (status === "running" || status === "revising") {
    return { tone: "active", border: 1, tint: 0.1, glow: true, pill: { text: status === "running" ? "Active" : "Revising", kind: "blue" } };
  }
  if (status === "done") {
    if (verdict === "agree") return { tone: "done", border: 0.7, tint: 0, glow: false, pill: { text: "Agreed", kind: "agreed" } };
    if (verdict === "revise") return { tone: "done", border: 0.7, tint: 0, glow: false, pill: { text: "Asked for changes", kind: "amber" } };
    if (verdict === "pass") return { tone: "done", border: 0.7, tint: 0, glow: false, pill: { text: "Passed", kind: "agreed" } }; // loop B
    if (verdict === "fix") return { tone: "done", border: 0.7, tint: 0, glow: false, pill: { text: "Asked for a fix", kind: "amber" } };
    return { tone: "done", border: 0.7, tint: 0, glow: false, pill: { text: "Done", kind: "green" } };
  }
  if (status === "failed") return { tone: "failed", border: "red", tint: 0, glow: false, pill: { text: "Failed", kind: "red" } };
  if (status === "stopped") return { tone: "muted", border: 0.3, tint: 0, glow: false, pill: { text: "Stopped", kind: "grey" } };
  if (status === "skipped") return { tone: "muted", border: 0.3, tint: 0, glow: false, pill: { text: "Skipped", kind: "grey" } };
  if (status === "ready") return { tone: "awaiting", border: 0.45, tint: 0.05, glow: false, pill: { text: "Ready", kind: "grey" } }; // pulled in, before Send
  return { tone: "awaiting", border: 0.45, tint: 0.05, glow: false, pill: { text: "Awaiting", kind: "amber" } }; // waiting, or a plan not run yet
}

/**
 * How an arrow is drawn (owner decision, v0.99.7):
 *   - color: "active" (blue) when it points INTO the agent working right now
 *     (running or revising), else "idle" (light grey). That includes the
 *     Manager's curve while the first step runs, and a feedback arrow while
 *     the step it points to is re-running.
 *   - dashed: only for review and feedback links; handoffs and the return line are solid.
 * The RETURN line points into the Manager: pass "running" while the Manager
 * writes the final answer, so it turns blue then (v0.99.8).
 * Card borders keep each agent's own color; only the arrows use blue and grey.
 * @param {"handoff"|"review"|"return"|"feedback"} kind
 * @param {string} [toStatus]  the status of the card (or the Manager) the arrow points into
 * @returns {{color: "active"|"idle", dashed: boolean}}
 */
export function arrowStyle(kind, toStatus) {
  return {
    color: toStatus === "running" || toStatus === "revising" ? "active" : "idle",
    dashed: kind === "review" || kind === "feedback",
  };
}

/** The arrow colors for each theme. Both reach 3:1 on the board's backgrounds (tests/agentLook.test.js checks). */
export const ARROW_COLORS = {
  active: { dark: "#38bdf8", light: "#0369a1" }, // sky blue
  idle: { dark: "#94a3b8", light: "#64748b" }, // light grey (#94A3B8 is too light for a white page, so light uses a darker grey)
};

