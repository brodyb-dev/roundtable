// connect.js – "Connect" cards for cloud services (Claude, DeepSeek).
// Used in the setup wizard and in Settings > API keys.
//
// Connecting is a guided 3-step panel:
//   1. open the service's sign-in page in the browser
//   2. plain-English instructions (create a key, copy it; credit is needed)
//   3. paste the key: we test it right away and save it ONLY if it works
//
// Privacy: we never read the clipboard on our own. Only the
// "Paste from clipboard" button reads it, when the user clicks it.

import { h, icon, render, announce } from "./dom.js";
import { state, saveApiKeys } from "../state.js";
import { testKey } from "../lib/providers/index.js";
import { friendlyError } from "../lib/errors.js";
import { SERVICES, cleanPastedKey, checkKeyShape, connectionStatus } from "../lib/keys.js";
import { confirmDialog } from "./focus.js";
import { openExternal } from "../actions.js";

/**
 * One card per service: name, status, and Connect / Disconnect.
 * @param {"claude"|"deepseek"} provider
 * @param {() => void} onChange  redraw whatever holds the card
 */
export function connectCard(provider, onChange) {
  const service = SERVICES[provider];
  const key = state.apiKeys[provider];
  const status = key
    ? h("p", { class: "ok-line status-ok" }, icon("check"), connectionStatus(key))
    : h("p", { class: "muted" }, "Not connected");

  const button = key
    ? h(
        "button",
        {
          type: "button",
          class: "btn",
          "data-connect": provider,
          onclick: async () => {
            const ok = await confirmDialog({
              title: `Disconnect ${service.name}?`,
              message: `Roundtable will forget this key. ${service.name} models disappear from the picker until you connect again. Your ${service.company} account isn't changed.`,
              confirmLabel: "Disconnect",
              danger: true,
            });
            if (!ok) return;
            delete state.apiKeys[provider];
            await saveApiKeys();
            announce(`${service.name} disconnected`);
            onChange();
            document.querySelector(`[data-connect="${provider}"]`)?.focus();
          },
        },
        "Disconnect",
      )
    : h("button", { type: "button", class: "btn btn-primary", "data-connect": provider, onclick: (e) => openConnectPanel(provider, e.currentTarget, onChange) }, "Connect");

  return h(
    "div",
    { class: "connect-card" },
    h("div", {}, h("div", { class: "setting-title" }, service.name), status),
    button,
  );
}

/** The guided 3-step panel (a modal <dialog>). */
export function openConnectPanel(provider, returnTo, onDone) {
  const service = SERVICES[provider];
  const input = h("input", {
    class: "input",
    type: "password",
    autocomplete: "off",
    spellcheck: "false",
    "aria-label": `${service.name} key`,
    "aria-describedby": "connect-result",
    placeholder: "Paste your key here",
  });
  const result = h("p", { id: "connect-result", role: "status", class: "muted" });
  const hint = h("p", { class: "faint", hidden: true }, "Copied your key? Click “Paste from clipboard”, or click the box and press Ctrl+V.");
  const pasteBtn = h("button", { type: "button", class: "btn" }, "Paste from clipboard");
  let busy = false;

  /** Test the key and save it only if it works. */
  async function tryKey(raw) {
    if (busy) return;
    const key = cleanPastedKey(raw);
    input.value = key;
    const shape = checkKeyShape(provider, key);
    if (!shape.ok) return showError(shape.message);
    busy = true;
    render(result, "Checking the key...");
    result.className = "muted";
    try {
      await testKey(provider, key);
      state.apiKeys[provider] = key;
      await saveApiKeys();
      render(result, icon("check"), ` Connected: key ending ${key.slice(-4)}`);
      result.className = "ok-line status-ok";
      announce(`${service.name} connected`);
      setTimeout(close, 900);
    } catch (err) {
      showError(friendlyError(err).message);
    } finally {
      busy = false;
    }
  }

  function showError(message) {
    render(
      result,
      icon("alert"),
      ` ${message} `,
      h(
        "button",
        {
          type: "button",
          class: "btn-text",
          onclick: () => {
            input.value = "";
            render(result);
            input.focus();
          },
        },
        "Try again",
      ),
    );
    result.className = "status-bad";
  }

  // Pasting into the box tests the key straight away. `setTimeout` waits
  // until the pasted text is actually in the box.
  input.addEventListener("paste", () => setTimeout(() => tryKey(input.value), 0));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      tryKey(input.value);
    }
  });
  pasteBtn.addEventListener("click", async () => {
    try {
      // Reads the clipboard only because the user clicked this button.
      tryKey(await navigator.clipboard.readText());
    } catch {
      showError("Couldn't read the clipboard. Click the box and press Ctrl+V instead.");
    }
  });

  const creditNote =
    provider === "claude"
      ? "Cloud use is pay-as-you-go: add a little credit to your account first (a few dollars lasts a long time). A Claude.ai Pro or Max subscription doesn't cover it."
      : "Cloud use is pay-as-you-go: top up your account with a little credit first (a few dollars lasts a long time).";

  const dialog = h(
    "dialog",
    { class: "sheet", "aria-labelledby": "connect-title" },
    h(
      "div",
      { class: "dialog-body connect-panel" },
      h("h2", { id: "connect-title" }, `Connect ${service.name}`),
      h(
        "ol",
        { class: "connect-steps" },
        h(
          "li",
          {},
          h("strong", {}, "Open the sign-in page"),
          h("div", {}, h("button", { type: "button", class: "btn", onclick: () => openExternal(service.signInUrl) }, "Open the sign-in page")),
        ),
        h("li", {}, h("strong", {}, "Make a key"), h("p", {}, "Sign in or create an account, click Create key, then copy the key."), h("p", { class: "faint" }, creditNote)),
        h("li", {}, h("strong", {}, "Paste it here"), input, h("div", { class: "row-actions" }, pasteBtn), hint, result),
      ),
      h("p", { class: "faint" }, "The key is saved only on this PC."),
      h("div", { class: "dialog-actions" }, h("button", { type: "button", class: "btn", onclick: () => close() }, "Close")),
    ),
  );

  // When the user comes back from the browser, point them at the paste
  // button. We do NOT read the clipboard here.
  const onFocusBack = () => {
    if (!state.apiKeys[provider]) {
      hint.hidden = false;
      pasteBtn.focus();
    }
  };
  window.addEventListener("focus", onFocusBack);

  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    close();
  });
  function close() {
    if (!dialog.isConnected) return;
    window.removeEventListener("focus", onFocusBack);
    dialog.close();
    dialog.remove();
    onDone?.();
    // The card may have been redrawn (Connect became Disconnect), so find its button again.
    const target = returnTo?.isConnected ? returnTo : document.querySelector(`[data-connect="${provider}"]`);
    target?.focus();
  }
  document.body.append(dialog);
  dialog.showModal();
  dialog.querySelector(".connect-steps button")?.focus();
}
