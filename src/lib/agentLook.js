// agentLook.js – how an agent looks on the Team board: a small sketch icon
// and an accent color. Pure (no screen code), so it's tested.
//
// Since 2026-11-29 every picture is a pixel person (lib/pixelPerson.js), the same people as
// the Projects office. The ids (king, knight...) stay so saved agents keep their look.
//
// The first 8 icons and the 6 colors come from the owner's Gemini mockup (6 more pixel people since 2026-11-30)
// (gemini-code-1794519636074.ts), ported from React to plain SVG text.
// Each color has a dark-theme and a light-theme version, so card borders
// and arrows reach 3:1 contrast on every card background (WCAG 1.4.11).

import { agentPixelSvg } from "./pixelPerson.js";

/**
 * The icons: SVG drawing commands on a 24x24 grid, drawn with the text color.
 * They're fixed strings written by us (not user data), like ui/icons.js.
 */
export const AGENT_ICONS = [
  { id: "king", label: "Manager", body: '<path d="M7 7l2.5 2L12 6l2.5 3L17 7v3H7V7z"/><circle cx="12" cy="13" r="3"/><path d="M9.5 14.5c.8 2 4.2 2 5 0"/><path d="M6 21c0-3 2.7-5 6-5s6 2 6 5"/>' },
  { id: "knight", label: "Builder", body: '<path d="M6 10a4 4 0 0 1 8 0v4l-4 2-4-2v-4z"/><path d="M7 10h6M10 10v5"/><path d="M4 20c0-2.5 2.5-4 6-4s6 1.5 6 4"/><path d="M19 5v14M17 15h4"/>' },
  { id: "mage", label: "Thinker", body: '<path d="M5 9h10l-5-6-5 6z"/><path d="M7 9v3c0 2 1.5 4 3 4s3-2 3-4V9"/><path d="M4 20c0-2.5 2.5-4 6-4s6 1.5 6 4"/><circle cx="19" cy="7" r="2"/><path d="M19 9v11"/>' },
  { id: "scout", label: "Researcher", body: '<path d="M6 11a4 4 0 0 1 8 0v2H6v-2z"/><path d="M4 20c0-2.8 2.5-4.5 6-4.5s6 1.7 6 4.5"/><path d="M13 11l7-3v3l-7 2"/>' },
  { id: "advisor", label: "Advisor", body: '<circle cx="10" cy="8" r="3"/><path d="M4 20c0-3 2.5-5 6-5 1.8 0 3.4.6 4.5 1.6"/><rect x="16" y="11" width="4" height="8" rx="1"/><path d="M16 13h4M16 17h4"/>' },
  { id: "guardian", label: "Reviewer", body: '<path d="M12 2L4 5v6c0 5.5 3.5 10.5 8 12 4.5-1.5 8-6.5 8-12V5l-8-3z"/><circle cx="12" cy="10" r="2.5"/><path d="M8 17c0-1.5 1.5-2.5 4-2.5s4 1 4 2.5"/>' },
  { id: "scribe", label: "Writer", body: '<circle cx="10" cy="8" r="3"/><path d="M4 20c0-3 2.5-5 6-5s6 2 6 5"/><path d="M16 15l4-8c-2 0-4 2-4 5v3z"/>' },
  { id: "cartographer", label: "Mapmaker", body: '<path d="M6 8h8l-1-3H7L6 8z"/><circle cx="10" cy="11" r="2.8"/><path d="M4 20c0-2.8 2.5-4.5 6-4.5s6 1.7 6 4.5"/><circle cx="19" cy="15" r="2.5"/><path d="M19 13.5v3M17.5 15h3"/>' },
  // Six more (2026-11-30): drawn as pixel people like the rest; the body is the small line icon.
  { id: "architect", label: "Architect", body: '<circle cx="10" cy="8" r="3"/><path d="M4 20c0-3 2.5-5 6-5s6 2 6 5"/><path d="M16 19l3-12 3 12M17 15h4"/>' },
  { id: "systems", label: "Systems", body: '<circle cx="10" cy="8" r="3"/><path d="M4 20c0-3 2.5-5 6-5s6 2 6 5"/><rect x="16" y="9" width="6" height="6" rx="1"/><path d="M19 15v3"/>' },
  { id: "designer", label: "Designer", body: '<circle cx="10" cy="8" r="3"/><path d="M4 20c0-3 2.5-5 6-5s6 2 6 5"/><circle cx="19" cy="12" r="3"/><path d="M18 11h.01M20 13h.01"/>' },
  { id: "analyst", label: "Analyst", body: '<circle cx="10" cy="8" r="3"/><path d="M4 20c0-3 2.5-5 6-5s6 2 6 5"/><path d="M16 19v-4M19 19V9M22 19v-7"/>' },
  { id: "editor", label: "Editor", body: '<circle cx="10" cy="8" r="3"/><path d="M4 20c0-3 2.5-5 6-5s6 2 6 5"/><path d="M16 8h6M16 12h6M16 16h4"/>' },
  { id: "planner", label: "Planner", body: '<circle cx="10" cy="8" r="3"/><path d="M4 20c0-3 2.5-5 6-5s6 2 6 5"/><rect x="16" y="8" width="6" height="8" rx="1"/><path d="M16 11h6"/>' },
];

/**
 * Detailed portraits of the same 8 characters (v0.99.8 redraw): used on the
 * board cards (48 px), the dock rows (36 px), the Manager node (28 px) and
 * the identity dialog (72 px). Our own ORIGINAL line art in the spirit of the
 * owner's mockup: a 64 x 64 grid, strokes in the text color, no fills.
 * Each one is a head with a face (brows, eyes, nose, mouth or beard), the
 * shoulders with clothing details, and the character's prop on the right.
 */
export const AGENT_PORTRAITS = {
  // The King: a pointed crown with jewels, a curly beard, an ermine collar, a scepter.
  king: [
    '<path d="M19 17l-1-9 6 5 5-8 5 8 6-5-1 9"/><path d="M19 17h20v4H19z"/>',
    '<circle cx="18" cy="7" r="1"/><circle cx="29" cy="4" r="1"/><circle cx="40" cy="7" r="1"/>',
    '<circle cx="29" cy="19" r="1"/><circle cx="23.5" cy="19" r=".7"/><circle cx="34.5" cy="19" r=".7"/>',
    '<path d="M20 21c0 4 0 7 1 9M38 21c0 4 0 7-1 9"/>',
    '<path d="M23.5 24.5c1-1 2.5-1 3.5 0M31 24.5c1-1 2.5-1 3.5 0"/><circle cx="25.2" cy="26.4" r=".6"/><circle cx="32.8" cy="26.4" r=".6"/>',
    '<path d="M29 26.5v3.5l-1.2 1"/><path d="M24.5 33c2-1.5 3.5-1.5 4.5 0 1-1.5 2.5-1.5 4.5 0"/>',
    '<path d="M21 30c0 7 3 12 8 13 5-1 8-6 8-13"/><path d="M24 37c1 1 2 1 3 0M31 37c1 1 2 1 3 0M27 40.5c1 1 3 1 4 0"/>',
    '<path d="M8 62c0-10 6-16 14-18M50 62c0-10-6-16-14-18"/>',
    '<path d="M13 51c6 4 26 4 32 0"/><circle cx="18" cy="53" r=".8"/><circle cx="24" cy="54.6" r=".8"/><circle cx="30" cy="55" r=".8"/><circle cx="36" cy="54.6" r=".8"/><circle cx="42" cy="53" r=".8"/>',
    '<path d="M29 56v6"/>',
    '<path d="M55 17v45"/><circle cx="55" cy="13" r="3"/><path d="M55 6v4M53.3 8h3.4"/><path d="M52 24h6"/>',
  ].join(""),
  // The Knight: a great helm with a visor and a plume, layered pauldrons, a long sword.
  knight: [
    '<path d="M19 32V20c0-8 5-13 11-13s11 5 11 13v12c0 3-5 6-11 6s-11-3-11-6z"/>',
    '<path d="M30 7v15"/><path d="M21 22h18M21 25h18"/><path d="M26 28v6M30 28v7M34 28v6"/>',
    '<path d="M30 7c2-5 8-7 13-5-3 1-5 3-6 5 3-1 6 0 8 2-4 0-7 1-9 3"/>',
    '<path d="M22 38l-2 5M38 38l2 5"/>',
    '<path d="M8 62c0-10 5-17 13-19h18c8 2 13 9 13 19"/>',
    '<path d="M9 52c2-6 6-9 12-9M51 52c-2-6-6-9-12-9"/><path d="M10 57c3-3 7-4 11-4M50 57c-3-3-7-4-11-4"/>',
    '<path d="M24 44l6 10 6-10"/><path d="M30 54v8"/>',
    '<path d="M55 3l2 3v34h-4V6z"/><path d="M55 8v29"/><path d="M50 40h10"/><path d="M55 40v8"/><circle cx="55" cy="50" r="1.8"/>',
  ].join(""),
  // The Mage: a tall bent hat with a star, a long beard, a robe, a staff with a glowing orb.
  mage: [
    '<path d="M18 21l12-19c1 3 1 5 3 7l9 12"/><path d="M12 22c6 3 30 3 36 0-6-2-30-2-36 0z"/><path d="M19 19c5 1.5 17 1.5 22 0"/>',
    '<path d="M28 9.5l.9 1.9 2 .3-1.5 1.4.4 2-1.8-1-1.8 1 .4-2-1.5-1.4 2-.3z"/>',
    '<path d="M21 24c0 3 1 5 2 6M39 24c0 3-1 5-2 6"/>',
    '<path d="M23.5 25.5h4M32.5 25.5h4"/><circle cx="25.5" cy="27.3" r=".6"/><circle cx="34.5" cy="27.3" r=".6"/>',
    '<path d="M30 27.5v3.5l-1 1"/><path d="M25 33.5c2-1.5 4-1 5 0 1-1 3-1.5 5 0"/>',
    '<path d="M22 31c0 10 3 18 8 22 5-4 8-12 8-22"/><path d="M27 37c0 5 1 9 3 13M33 37c0 5-1 9-3 13"/>',
    '<path d="M10 62c0-10 5-16 12-18M50 62c0-10-5-16-12-18"/><path d="M14 54c3 1 5 3 6 8M46 54c-3 1-5 3-6 8"/>',
    '<path d="M55 14v48"/><circle cx="55" cy="9" r="4"/><path d="M51 12c-1 2 0 4 2 4M59 12c1 2 0 4-2 4"/>',
    '<path d="M48 3l1.5 1.5M62 3l-1.5 1.5M55 1v1.5"/><path d="M51 34c2-2 6-2 8 0v4c-2 1-6 1-8 0z"/>',
  ].join(""),
  // The Ranger/Scout: a wide-brim hat with a feather, a spyglass to one eye, a scarf, a quiver.
  scout: [
    '<path d="M10 18c6-3 34-3 40 0-6 3-34 3-40 0z"/><path d="M19 17c0-7 5-11 11-11s11 4 11 11"/><path d="M19 15h22"/>',
    '<path d="M41 14c3-6 9-10 15-11-2 4-6 8-12 11"/><path d="M46 8l2 2M50 6l1.5 2"/>',
    '<path d="M21 20c0 7 4 13 9 13s9-6 9-13"/>',
    '<path d="M23.5 22h4"/><circle cx="25.5" cy="24" r=".7"/><path d="M29 24v4l-1 1"/><path d="M27 30c1.5 1 3.5 1 5 0"/>',
    '<path d="M33 22l14-4 1 5-14 4z"/><path d="M47 18.5l9-2.5 1 5-9 2.5z"/><path d="M38 20.5l1 5M43 19l1 5"/><path d="M44 26c0 3 2 5 4 5"/>',
    '<path d="M21 34c5 3 13 3 18 0l1 4c-6 3-14 3-20 0z"/><path d="M23 38l-2 8 4-1 1-6"/>',
    '<path d="M8 62c0-11 7-18 15-20M52 62c0-11-7-18-15-20"/><path d="M18 44l26 18"/>',
    '<path d="M12 44L8 34M15 43l-3-10"/><path d="M7 32.5l1-2.5 1.5 2.2M10.5 31.5l1-2.5 1.5 2.2"/>',
  ].join(""),
  // The Advisor: neat parted hair, round glasses, a trimmed beard, a suit and tie, a sealed scroll.
  advisor: [
    '<path d="M20 20c0-8 5-12 10-12s10 4 10 12"/><path d="M22 14c3-3 9-4 14-1"/>',
    '<path d="M20 20c0 9 4 14 10 14s10-5 10-14"/><path d="M19.5 21c-2 0-2 4 0 4M40.5 21c2 0 2 4 0 4"/>',
    '<circle cx="25.5" cy="22" r="3"/><circle cx="34.5" cy="22" r="3"/><path d="M28.5 22h3"/>',
    '<path d="M30 23v4l-1 1"/><path d="M26 29.5c2-1 3-1 4 0 1-1 2-1 4 0"/><path d="M28 32c1 2 3 2 4 0"/>',
    '<path d="M6 62c0-11 9-18 20-19h8c5 0 9 2 12 5"/>',
    '<path d="M24 43l-3 8 6 3M36 43l3 8-6 3"/><path d="M30 44l-1.5 3 1.5 10 1.5-10z"/>',
    '<path d="M42 34c-2 0-2 3 0 3h14c2 0 2-3 0-3z"/><path d="M42 58c-2 0-2 3 0 3h14c2 0 2-3 0-3z"/><path d="M42 37v21M56 37v21"/>',
    '<path d="M45 41h8M45 44h8M45 47h8M45 50h5"/><circle cx="52" cy="54" r="1.5"/><path d="M38 50c2-1 4-1 5 1"/>',
  ].join(""),
  // The Shield-Guard: a tower helm with battlements, chain mail, a tall shield with a cross.
  guardian: [
    '<path d="M19 30V12h4v3h4.5v-3h4.5v3h4.5v-3h4.5v18"/><path d="M19 30c0 5 5 8 11 8s11-3 11-8"/>',
    '<path d="M19 18h22"/><path d="M22 22h16"/><path d="M30 22v9"/><path d="M24 25.5h3M33 25.5h3"/>',
    '<path d="M8 62c0-11 7-18 16-20h12c3 1 5 2 7 3"/>',
    '<path d="M16 50c2 1 4 1 6 0s4-1 6 0M16 54c2 1 4 1 6 0s4-1 6 0M16 58c2 1 4 1 6 0s4-1 6 0"/>',
    '<path d="M37 40l12-4 12 4v10c0 7-6 11-12 13-6-2-12-6-12-13z"/><path d="M40 42l9-3 9 3v8c0 5-4 8-9 10-5-2-9-5-9-10z"/>',
    '<path d="M49 41v18M42 48h14"/>',
  ].join(""),
  // The Scribe: long hair, a calm face, an open book, a long quill.
  scribe: [
    '<path d="M19 22c0-9 5-14 11-14s11 5 11 14c0 6 1 10 3 13-3 1-6 0-8-2"/><path d="M19 22c0 6-1 10-3 13 3 1 6 0 8-2"/>',
    '<path d="M22 21c0 7 3 12 8 12s8-5 8-12"/><path d="M22 19c3-1 6-4 7-7 2 3 6 6 9 7"/>',
    '<path d="M24.5 21.2h3M32.5 21.2h3"/><circle cx="26" cy="23.2" r=".6"/><circle cx="34" cy="23.2" r=".6"/>',
    '<path d="M30 24v3l-1 .8"/><path d="M28 29.5c1.3.8 2.7.8 4 0"/>',
    '<path d="M10 62c0-10 6-17 14-19h12c8 2 14 9 14 19"/><path d="M25 43l5 5 5-5"/>',
    '<path d="M14 52c5-3 11-3 16 0 5-3 11-3 16 0v10c-5-3-11-3-16 0-5-3-11-3-16 0z"/><path d="M30 52v10"/>',
    '<path d="M17 55.5h9M17 58.5h9M34 55.5h9M34 58.5h7"/>',
    '<path d="M48 40c4-10 9-18 14-22-1 8-5 16-12 22z"/><path d="M48 40l-3 6"/><path d="M52 33l3-1M54 29l4-1M56 25l3-1"/>',
  ].join(""),
  // The Cartographer: a pith helmet, a folded map with a dotted route, a compass.
  cartographer: [
    '<path d="M18 19c0-8 5-13 12-13s12 5 12 13"/><path d="M14 19c5 2 27 2 32 0"/><path d="M30 6v13"/><path d="M18 16c5 1 19 1 24 0"/>',
    '<path d="M21 20c0 8 4 13 9 13s9-5 9-13"/>',
    '<path d="M24.5 22.3h3M32.5 22.3h3"/><circle cx="26" cy="24.3" r=".6"/><circle cx="34" cy="24.3" r=".6"/>',
    '<path d="M30 25v3l-1 .8"/><path d="M27.5 30c1.5 1 3.5 1 5 0"/>',
    '<path d="M8 62c0-11 7-18 16-20h12c6 1 10 5 12 9"/><path d="M25 42l5 5 5-5"/>',
    '<path d="M12 50l9-3 9 3 9-3v13l-9 3-9-3-9 3z"/><path d="M21 47v13M30 50v13"/>',
    '<path d="M14 58c3-3 6-1 8-4s5-3 7-1 4 2 7 0" stroke-dasharray="1.6 1.8"/><path d="M35 52.5l2 2M37 52.5l-2 2"/>',
    '<circle cx="54" cy="30" r="7"/><circle cx="54" cy="30" r="5.2"/><path d="M54 25.5l1.8 4.5-1.8 4.5-1.8-4.5z"/>',
    '<path d="M54 21v-2"/><circle cx="54" cy="17.6" r="1.2"/>',
  ].join(""),
};

/**
 * A portrait's SVG text: the agent as a pixel person (owner request 2026-11-29: no more
 * knights and kings; the same little people as the Projects office). The shirt is drawn in the
 * text color, so the agent's accent shows. Unknown ids get the scribe's look.
 * (AGENT_PORTRAITS above is the older line art, kept for reference.)
 * @param {string} iconId
 * @param {number} [size]  the size it's shown at, in CSS pixels
 */
export function portraitSvg(iconId, size = 72) {
  return agentPixelSvg(AGENT_ICONS.some((i) => i.id === iconId) ? iconId : "scribe", size); // every picture is a pixel person now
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

/** An icon's SVG text: the same pixel person, small (20 px). Unknown ids get the scribe. */
export function iconSvg(iconId) {
  return agentPixelSvg(AGENT_ICONS.some((i) => i.id === iconId) ? iconId : "scribe", 20);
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
 * narrow). Chat and the board both call this with the SAME width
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
 * @param {string} status  "waiting" | "running" | "revising" | "done" | "failed" | "paused" | "stopped" | "skipped"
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
  if (status === "paused") return { tone: "awaiting", border: 0.45, tint: 0.05, glow: false, pill: { text: "Paused at limit", kind: "amber" } }; // the run's spending limit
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

const CORNER = 12; // how round the corners of the board lines are, in pixels

/**
 * An SVG path through `points` with each corner rounded off (owner request:
 * no sharp 90° turns).
 * NEW CONCEPT – "Q cx cy, x y" draws a quadratic curve: it bends toward the
 * control point (cx, cy) and ends at (x, y). Using the corner itself as the
 * control point gives a smooth quarter-turn. The line stops CORNER px before
 * each corner and starts again CORNER px after it (less when a leg is short,
 * so two corners never overlap).
 * @param {number[][]} points  [[x, y], ...] with only straight (level or upright) legs
 */
export function roundedPath(points, radius = CORNER) {
  const dist = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1]);
  // A point `r` px from p toward q.
  const toward = (p, q, r) => {
    const len = dist(p, q) || 1;
    return [p[0] + ((q[0] - p[0]) * r) / len, p[1] + ((q[1] - p[1]) * r) / len];
  };
  let d = `M ${points[0][0]} ${points[0][1]}`;
  let at = points[0]; // where the pen is now
  const lineTo = ([x, y]) => {
    if (x !== at[0] || y !== at[1]) d += ` L ${x} ${y}`; // skip zero-length lines
    at = [x, y];
  };
  for (let i = 1; i < points.length - 1; i++) {
    const [prev, corner, next] = [points[i - 1], points[i], points[i + 1]];
    const r = Math.min(radius, dist(prev, corner) / 2, dist(corner, next) / 2);
    const start = toward(corner, prev, r);
    const end = toward(corner, next, r);
    lineTo(start);
    if (r > 0) {
      d += ` Q ${corner[0]} ${corner[1]}, ${end[0]} ${end[1]}`;
      at = end;
    }
  }
  lineTo(points[points.length - 1]);
  return d;
}
