// theme.js – light/dark mode and text size (ported from AI Hub v0.2's Settings).
//
// The colors themselves live in styles/tokens.css. This file only decides
// which set to use and puts it on the page as <html data-theme="light|dark">.

export const THEMES = [
  { id: "system", label: "Match my computer" },
  { id: "dark", label: "Dark" },
  { id: "light", label: "Light" },
];

// `zoom` scales the whole app, so every size grows together.
export const TEXT_SIZES = [
  { id: "small", label: "Small", zoom: 0.9 },
  { id: "normal", label: "Normal", zoom: 1 },
  { id: "large", label: "Large", zoom: 1.15 },
  { id: "xlarge", label: "Extra large", zoom: 1.3 },
];

/** Pure: "light" or "dark" from the user's choice and the computer's setting. */
export function resolveTheme(choice, computerPrefersLight) {
  if (choice === "light" || choice === "dark") return choice;
  return computerPrefersLight ? "light" : "dark";
}

/** Pure: the zoom for a text-size id (unknown ids get Normal). */
export function zoomFor(sizeId) {
  return TEXT_SIZES.find((s) => s.id === sizeId)?.zoom ?? 1;
}

let watching = false;

/** Put the theme and text size on the page. Call at startup and whenever settings change. */
export function applyAppearance(settings) {
  const media = window.matchMedia("(prefers-color-scheme: light)");
  const root = document.documentElement;
  root.dataset.theme = resolveTheme(settings.theme, media.matches);
  root.style.zoom = String(zoomFor(settings.textSize));
  // "Match my computer" should follow Windows when it switches light/dark.
  if (!watching) {
    watching = true;
    media.addEventListener("change", () => {
      root.dataset.theme = resolveTheme(root.dataset.choice, media.matches);
    });
  }
  root.dataset.choice = settings.theme ?? "system";
}
