// pixelPerson.js – the little pixel people, as SVG text. Pure (no screen code), so it's tested.
//
// The same people live in the Projects office (ui/officeView.js draws them in 3D blocks) and
// as flat pictures on the Team boards and agent cards (this file), so an agent looks the same
// everywhere: the same skin, hair, glasses or headphones, and a shirt in its color.
//
// NEW CONCEPT – pixel art in SVG: a 16 x 16 grid of <rect> squares, with
// shape-rendering="crispEdges" so the browser keeps the square edges sharp at any size.

/**
 * Skin tones. The first 7 go light to dark; 2026-11-30 added 5 more (porcelain, fair, warm olive,
 * sunlit tan, light warm tan) AT THE END, so the numbers saved seats use keep the same color.
 * The office and the agent pictures both use these.
 */
export const SKIN_TONES = ["#f6d3b3", "#f1c27d", "#e0ac69", "#c68642", "#a8693e", "#8d5524", "#5c3a21", "#fce5d4", "#f9dfc8", "#e2b48c", "#d69f72", "#eac29b"];
/** Hair colors; copper, sandy blonde and espresso were added at the end (2026-11-30). */
export const HAIR_COLORS = ["#2b1d14", "#141414", "#7a3e1d", "#c98e4a", "#5a3a28", "#9a9aa3", "#e6c27a", "#b84a27", "#d9b26f", "#2e231d"];

/**
 * How each of the 14 agent pictures looks as a pixel person (the ids are kept from the old sketches,
 * so saved agents keep their picture). A mix of light and dark skin.
 */
export const PIXEL_LOOKS = {
  king: { skin: SKIN_TONES[0], hair: "#9a9aa3", look: "suit" }, // the Manager: suit and tie
  knight: { skin: SKIN_TONES[5], hair: "#141414", look: "headphones" },
  mage: { skin: SKIN_TONES[3], hair: "#5a3a28", look: "glasses" },
  scout: { skin: SKIN_TONES[1], hair: "#c98e4a", look: "cap" },
  advisor: { skin: SKIN_TONES[6], hair: "#9a9aa3", look: "glasses" },
  guardian: { skin: SKIN_TONES[0], hair: "#7a3e1d", look: "glasses" },
  scribe: { skin: SKIN_TONES[2], hair: "#2b1d14", look: "" },
  cartographer: { skin: SKIN_TONES[4], hair: "#141414", look: "beanie" },
  // Six more (2026-11-30), so the office has 14 different people; more light and warm tan skin.
  architect: { skin: SKIN_TONES[8], hair: HAIR_COLORS[7], look: "glasses" },
  systems: { skin: SKIN_TONES[11], hair: HAIR_COLORS[8], look: "headphones" },
  designer: { skin: SKIN_TONES[9], hair: HAIR_COLORS[9], look: "" },
  analyst: { skin: SKIN_TONES[10], hair: HAIR_COLORS[1], look: "cap" },
  editor: { skin: SKIN_TONES[7], hair: HAIR_COLORS[4], look: "glasses" },
  planner: { skin: SKIN_TONES[11], hair: HAIR_COLORS[0], look: "suit" },
};

const HEX = /^#[0-9a-f]{6}$/i;
const safe = (c, fallback, allowText = false) => (HEX.test(String(c)) || (allowText && c === "currentColor") ? c : fallback);
function darker(hex, f = 0.8) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v) => Math.max(0, Math.min(255, Math.round(v * f))).toString(16).padStart(2, "0");
  return `#${ch(n >> 16)}${ch((n >> 8) & 255)}${ch(n & 255)}`;
}

/**
 * Pure: a pixel person's SVG text, from the head to the shoulders.
 * @param {{skin?: string, hair?: string, look?: string, shirt?: string, jacket?: string|null}} p
 *   look: "" | "glasses" | "headphones" | "suit" | "cap" | "beanie"; shirt: a hex or "currentColor" (the text color)
 * @param {number} [size]  the size it's shown at, in CSS pixels
 */
export function pixelPersonSvg(p = {}, size = 48) {
  const skin = safe(p.skin, SKIN_TONES[2]);
  const hair = safe(p.hair, HAIR_COLORS[0]);
  const shirt = safe(p.shirt, "currentColor", true); // only the shirt may use the text color
  const look = p.look ?? "";
  const jacket = look === "suit" ? safe(p.jacket, "#2b2f3d") : null;
  const out = [];
  const r = (x, y, w, h, c) => out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c}"/>`);
  const line = "#1b1d24"; // the dark outline that makes them read as solid
  // shoulders and body (the shirt, or a jacket with the shirt as a tie)
  r(2, 12, 12, 4, line);
  r(3, 12, 10, 4, jacket ?? shirt);
  if (jacket) { r(6, 12, 4, 4, "#f4f4f6"); r(7, 12, 2, 4, shirt); }
  else r(6, 12, 4, 1, darker(skin, 0.85)); // the neckline
  // neck
  r(7, 11, 2, 1, darker(skin, 0.85));
  // head with an outline
  r(4, 3, 8, 9, line);
  r(5, 4, 6, 7, skin);
  r(5, 10, 6, 1, darker(skin, 0.9)); // jaw shadow
  // hair (or a hat)
  if (look === "cap") { r(4, 2, 8, 3, line); r(5, 3, 6, 2, shirt); r(10, 4, 3, 1, line); r(4, 5, 1, 2, hair); }
  else if (look === "beanie") { r(4, 1, 8, 4, line); r(5, 2, 6, 3, shirt); r(5, 4, 6, 1, darker("#9aa0ab", 1)); }
  else { r(4, 2, 8, 3, line); r(5, 3, 6, 2, hair); r(5, 5, 1, 2, hair); r(10, 5, 1, 2, hair); }
  // eyes, mouth
  r(6, 7, 1, 1, line); r(9, 7, 1, 1, line);
  r(7, 9, 2, 1, darker(skin, 0.7));
  if (look === "glasses") { r(5, 6, 3, 1, line); r(8, 6, 3, 1, line); r(5, 7, 1, 1, line); r(10, 7, 1, 1, line); r(7, 7, 2, 1, line); }
  if (look === "headphones") { r(4, 1, 8, 1, "#3b404c"); r(3, 2, 1, 4, "#3b404c"); r(12, 2, 1, 4, "#3b404c"); r(2, 5, 2, 4, "#3b404c"); r(12, 5, 2, 4, "#3b404c"); }
  // Framed on the head and shoulders (not the whole 16 x 16 grid), so the pixels show bigger on cards.
  return `<svg viewBox="1.5 1 13 13" width="${size}" height="${size}" shape-rendering="crispEdges">${out.join("")}</svg>`;
}

/** Pure: the pixel person for one of the 8 agent pictures, in the text color (the agent's accent). */
export function agentPixelSvg(iconId, size = 48) {
  const look = PIXEL_LOOKS[iconId] ?? PIXEL_LOOKS.scribe;
  return pixelPersonSvg({ ...look, shirt: "currentColor" }, size);
}
