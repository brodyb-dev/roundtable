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
  { id: "scout", label: "Scout", body: '<path d="M6 11a4 4 0 0 1 8 0v2H6v-2z"/><path d="M4 20c0-2.8 2.5-4.5 6-4.5s6 1.7 6 4.5"/><path d="M13 11l7-3v3l-7 2"/>' },
  { id: "advisor", label: "Advisor", body: '<circle cx="10" cy="8" r="3"/><path d="M4 20c0-3 2.5-5 6-5 1.8 0 3.4.6 4.5 1.6"/><rect x="16" y="11" width="4" height="8" rx="1"/><path d="M16 13h4M16 17h4"/>' },
  { id: "guardian", label: "Guardian", body: '<path d="M12 2L4 5v6c0 5.5 3.5 10.5 8 12 4.5-1.5 8-6.5 8-12V5l-8-3z"/><circle cx="12" cy="10" r="2.5"/><path d="M8 17c0-1.5 1.5-2.5 4-2.5s4 1 4 2.5"/>' },
  { id: "scribe", label: "Scribe", body: '<circle cx="10" cy="8" r="3"/><path d="M4 20c0-3 2.5-5 6-5s6 2 6 5"/><path d="M16 15l4-8c-2 0-4 2-4 5v3z"/>' },
  { id: "cartographer", label: "Cartographer", body: '<path d="M6 8h8l-1-3H7L6 8z"/><circle cx="10" cy="11" r="2.8"/><path d="M4 20c0-2.8 2.5-4.5 6-4.5s6 1.7 6 4.5"/><circle cx="19" cy="15" r="2.5"/><path d="M19 13.5v3M17.5 15h3"/>' },
];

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
 * Where each step's card goes on the board, and the arrows between them.
 * Cards snake like the mockup: row 1 left to right, row 2 right to left, and so on.
 * Arrows ("edges"):
 *   - Manager -> first step ("handoff")
 *   - each step -> the next one: "handoff", or "review" when the next step checks earlier work
 *   - a checking step -> the step it checks: "feedback" (`used` once that step was sent back and revised)
 * @param {{id: string, checks?: string, revisedAfterReview?: boolean}[]} steps  in run order
 * @param {number} columns  1 or 2
 * @returns {{cells: {id: string, row: number, col: number}[], rows: number, edges: {from: string, to: string, kind: "handoff"|"review"|"feedback", used?: boolean}[]}}
 */
export function boardLayout(steps, columns = 2) {
  const cols = Math.max(1, Math.floor(columns));
  const cells = steps.map((s, i) => {
    const row = Math.floor(i / cols);
    const along = i % cols;
    // Even rows (0, 2...) go left to right; odd rows come back right to left.
    return { id: s.id, row, col: row % 2 === 0 ? along : cols - 1 - along };
  });
  const edges = [];
  if (steps.length) edges.push({ from: "manager", to: steps[0].id, kind: "handoff" });
  steps.forEach((s, i) => {
    const checksEarlier = s.checks && steps.slice(0, i).some((t) => t.id === s.checks);
    if (i > 0) edges.push({ from: steps[i - 1].id, to: s.id, kind: checksEarlier ? "review" : "handoff" });
  });
  steps.forEach((s, i) => {
    const target = steps.slice(0, i).find((t) => t.id === s.checks); // only earlier steps can be checked
    if (target) edges.push({ from: s.id, to: target.id, kind: "feedback", used: Boolean(target.revisedAfterReview) });
  });
  return { cells, rows: cells.length ? Math.max(...cells.map((c) => c.row)) + 1 : 0, edges };
}

/**
 * The words a card says about its arrows (the arrows themselves are decoration
 * for screen readers): "Gets work from Manager · Hands off to Reviewer Agent · Checks Research Agent".
 * @param {string} stepId
 * @param {ReturnType<typeof boardLayout>["edges"]} edges
 * @param {(id: string) => string} nameOf  a step id (or "manager") to a name
 */
export function linkWords(stepId, edges, nameOf) {
  const parts = [];
  const from = edges.find((e) => e.to === stepId && e.kind !== "feedback");
  if (from) parts.push(`Gets work from ${nameOf(from.from)}`);
  const to = edges.find((e) => e.from === stepId && e.kind !== "feedback");
  parts.push(to ? `Hands off to ${nameOf(to.to)}` : "Hands off to the Manager");
  const checks = edges.find((e) => e.from === stepId && e.kind === "feedback");
  if (checks) parts.push(`Checks ${nameOf(checks.to)}`);
  const checkedBy = edges.find((e) => e.to === stepId && e.kind === "feedback");
  if (checkedBy) parts.push(`Checked by ${nameOf(checkedBy.from)}`);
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
    return { tone: "done", border: 0.7, tint: 0, glow: false, pill: { text: "Done", kind: "green" } };
  }
  if (status === "failed") return { tone: "failed", border: "red", tint: 0, glow: false, pill: { text: "Failed", kind: "red" } };
  if (status === "stopped") return { tone: "muted", border: 0.3, tint: 0, glow: false, pill: { text: "Stopped", kind: "grey" } };
  if (status === "skipped") return { tone: "muted", border: 0.3, tint: 0, glow: false, pill: { text: "Skipped", kind: "grey" } };
  return { tone: "awaiting", border: 0.45, tint: 0.05, glow: false, pill: { text: "Awaiting", kind: "amber" } }; // waiting, or a plan not run yet
}

/**
 * How an arrow is drawn. A handoff arrow follows the card it points INTO:
 *   - running, revising, done (or failed): solid, in the giving agent's color
 *   - waiting: thin dashed slate
 *   - skipped or stopped: dashed, faded to 40%
 * Review and feedback arrows are dashed amber, and solid once that loop was used.
 * @param {"handoff"|"review"|"feedback"} kind
 * @param {string} toStatus  the status of the card the arrow points into
 * @param {boolean} [used]  a feedback loop that happened
 * @returns {{color: "agent"|"slate"|"warn", dash: string|null, opacity: number}}
 */
export function arrowStyle(kind, toStatus, used = false) {
  if (kind === "review" || kind === "feedback") return { color: "warn", dash: used ? null : "6 6", opacity: 1 };
  if (toStatus === "waiting" || toStatus === undefined) return { color: "slate", dash: "4 4", opacity: 1 };
  if (toStatus === "skipped" || toStatus === "stopped") return { color: "agent", dash: "4 4", opacity: 0.4 };
  return { color: "agent", dash: null, opacity: 1 };
}

/** The slate used for arrows into waiting cards: #94A3B8 on dark, a darker slate on light (3:1 on white). */
export const SLATE_ARROW = { dark: "#94a3b8", light: "#64748b" };
