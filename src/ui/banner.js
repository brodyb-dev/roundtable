// banner.js – the error banner under the top bar.
// One message at a time: what happened + one button that fixes it + [x].

import { logEvent } from "../lib/applog.js";
import { h, icon, render } from "./dom.js";
import { friendlyError } from "../lib/errors.js";

let el = null;
let runAction = () => {};

/** Set up the banner element and the function that runs its button's action. */
export function initBanner(container, actionRunner) {
  el = container;
  runAction = actionRunner;
  el.hidden = true;
}

/**
 * Show an error. Accepts anything thrown, or a ready-made
 * {message, actionLabel, action} object.
 */
export function showBanner(errOrInfo) {
  const info = errOrInfo?.message && "actionLabel" in errOrInfo ? errOrInfo : friendlyError(errOrInfo);
  if (info.code === "ABORTED") return; // pressing Stop isn't an error
  if (!info.ok) logEvent(info.warn ? "warn" : "error", "shown", `${info.code ? `[${info.code}] ` : ""}${info.message}${errOrInfo?.cause?.message ? ` (cause: ${errOrInfo.cause.message})` : ""}`);
  // Good news (like "Discussion saved") uses the calm style with a check mark.
  el.classList.toggle("banner-ok", Boolean(info.ok));
  el.classList.toggle("banner-warn", Boolean(info.warn) && !info.ok); // a heads-up, not an error
  render(
    el,
    icon(info.ok ? "check" : "alert"),
    h("span", { class: "banner-text" }, info.message),
    info.actionLabel
      ? h(
          "button",
          {
            type: "button",
            class: "btn",
            onclick: () => {
              hideBanner();
              runAction(info.action, info);
            },
          },
          info.actionLabel,
        )
      : null,
    h("button", { type: "button", class: "icon-btn", "aria-label": "Dismiss", onclick: hideBanner }, icon("close")),
  );
  el.hidden = false;
}

export function hideBanner() {
  if (el) el.hidden = true;
}

/** Show a plain message with no action button. */
export function showMessage(message) {
  showBanner({ message, actionLabel: null, action: null });
}
