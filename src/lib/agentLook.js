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
