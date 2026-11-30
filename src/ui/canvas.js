// canvas.js – the artifact canvas: a panel beside the chat for bigger things an AI made.
//   - a web page or app (live preview + its code)
//   - a picture (zoom, save to Downloads, make another like it)
//   - a long document or code (easy to read and copy)
// Closing it (X or Esc) brings back the plain chat. Nothing loads until it opens.
//
// Live previews run in a locked frame (rtpreview://.../_canvas/...): the page can't
// reach the internet, the app or your files.

import { h, icon, render, announce } from "./dom.js";
import { renderMarkdown } from "./markdown.js";
import { isTauri } from "../lib/http.js";
import { newId } from "../lib/chats.js";
import { saveTextFile } from "../actions.js";
import { showMessage } from "./banner.js";
import { on } from "../state.js";
import { trapFocus } from "./focus.js";

/** Added to the end of a previewed page: passes Esc up to Roundtable so the canvas can close. */
const ESC_RELAY = '<script>addEventListener("keydown",function(e){if(e.key==="Escape")parent.postMessage({roundtableCanvas:"escape"},"*")},true)</script>';

let panel = null;
let returnTo = null;
let untrap = null;
let unhook = null; // removes the page-change and Esc listeners

const canvasUrl = (name) => (navigator.userAgent.includes("Windows") ? `http://rtpreview.localhost/_canvas/${name}` : `rtpreview://localhost/_canvas/${name}`);

export { canvasItems } from "../lib/canvasItems.js";

/** Take the panel off the page and remove its listeners (no focus change). */
function dropPanel() {
  untrap?.();
  untrap = null;
  unhook?.();
  unhook = null;
  panel?.remove();
  panel = null;
}

export function closeCanvas() {
  if (!panel) return;
  dropPanel();
  document.body.classList.remove("canvas-open");
  returnTo?.isConnected && returnTo.focus();
}

/**
 * Open (or replace) the canvas.
 * @param {{ kind: "page"|"code"|"doc"|"image", title, content, lang? }} item
 *   image content = { src, data?, mimeType? }
 * @param {{ onMore?: (prompt) => void, prompt?: string }} [opts]  "Make another like this"
 */
export async function openCanvas(item, opts = {}) {
  if (!panel) returnTo = document.activeElement;
  dropPanel(); // replacing an open canvas: its Esc, page-change and focus-trap listeners go with it
  let tab = item.kind === "page" ? "preview" : "view";
  const body = h("div", { class: "canvas-body" });
  const tabs = item.kind === "page" ? h("div", { class: "segmented", role: "group", "aria-label": "Show" }, tabBtn("preview", "Preview"), tabBtn("code", "Code")) : null;
  function tabBtn(id, label) {
    return h("button", { type: "button", "aria-pressed": String(tab === id), onclick: () => ((tab = id), tabs.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.textContent === label))), draw()) }, label);
  }
  const actions = h("div", { class: "canvas-actions" });
  panel = h(
    "aside",
    { class: "canvas-panel", role: "complementary", "aria-label": `Canvas: ${item.title}` },
    h(
      "div",
      { class: "canvas-head" },
      h("h2", {}, item.title),
      tabs,
      h("span", { class: "grow" }),
      actions,
      h("button", { type: "button", class: "icon-btn", "aria-label": "Close the canvas", title: "Close (Esc)", onclick: closeCanvas }, icon("close")),
    ),
    body,
  );
  panel.addEventListener("keydown", (e) => e.key === "Escape" && (e.stopPropagation(), closeCanvas()));
  document.body.append(panel);
  document.body.classList.add("canvas-open");
  // Esc closes it from anywhere on the page (when no other panel is open), and it closes
  // when you switch page or chat, so it never sits over something it doesn't belong to.
  const onKey = (e) => e.key === "Escape" && !document.querySelector("dialog[open]") && closeCanvas();
  const offMode = on("mode", closeCanvas);
  const offChat = on("activeChat", closeCanvas);
  let frameEl = null;
  // Esc pressed inside the live preview (passed up by ESC_RELAY). Only messages from our own frame count.
  const onFrameMsg = (e) => frameEl && e.source === frameEl.contentWindow && e.data?.roundtableCanvas === "escape" && !document.querySelector("dialog[open]") && closeCanvas();
  document.addEventListener("keydown", onKey);
  window.addEventListener("message", onFrameMsg);
  unhook = () => (document.removeEventListener("keydown", onKey), window.removeEventListener("message", onFrameMsg), offMode?.(), offChat?.());
  // On a narrow window it covers the whole screen: keep Tab inside it.
  if (window.innerWidth < 960) untrap = trapFocus(panel);

  const copyBtn = () => h("button", { type: "button", class: "btn", onclick: () => navigator.clipboard?.writeText(typeof item.content === "string" ? item.content : "").then(() => announce("Copied")) }, "Copy");
  async function draw() {
    if (item.kind === "page" && tab === "preview") {
      const html = item.lang === "svg" ? `<!doctype html><meta charset="utf-8"><body style="margin:0;display:grid;place-items:center;min-height:100vh">${item.content}</body>` : item.content;
      if (!isTauri()) return render(body, h("p", { class: "muted canvas-pad" }, "The live preview works in the desktop app. Use the Code tab here."));
      const name = (item.canvasName ??= `c-${newId().replace(/[^a-z0-9]/gi, "").slice(0, 20)}.html`); // written once per page
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        // Keys pressed inside the preview never reach this page (it's a separate, sandboxed page),
        // so a tiny script in it passes Esc up, and the canvas closes from inside the preview too.
        await invoke("canvas_write", { name, html: `${html}
${ESC_RELAY}` });
      } catch (err) {
        return render(body, h("p", { class: "muted canvas-pad" }, `Couldn't show the page (${err?.message ?? err}). Try again, or use the Code tab.`));
      }
      const frame = h("iframe", { class: "canvas-frame", title: `Preview: ${item.title}`, sandbox: "allow-scripts allow-forms allow-modals", src: canvasUrl(name) });
      render(body, frame);
      frameEl = frame;
    } else if (item.kind === "page" || item.kind === "code") {
      render(body, h("pre", { class: "canvas-code" }, h("code", {}, item.content)));
    } else if (item.kind === "doc") {
      const md = h("div", { class: "md canvas-pad" });
      md.innerHTML = renderMarkdown(item.content);
      render(body, md);
    } else if (item.kind === "image") {
      let fit = true;
      const img = h("img", { class: "canvas-img is-fit", src: item.content.src, alt: opts.prompt ? `Picture: ${opts.prompt}` : "Picture" });
      const zoom = h("button", { type: "button", class: "btn", onclick: () => ((fit = !fit), img.classList.toggle("is-fit", fit), (zoom.textContent = fit ? "Actual size" : "Fit")) }, "Actual size");
      render(body, h("div", { class: "canvas-imgwrap" }, img));
      render(
        actions,
        zoom,
        item.content.data && isTauri()
          ? h(
              "button",
              {
                type: "button",
                class: "btn",
                onclick: async () => {
                  try {
                    const { invoke } = await import("@tauri-apps/api/core");
                    const saved = await invoke("save_image_to_downloads", { fileName: (opts.prompt ?? "picture").slice(0, 40), base64: item.content.data });
                    showMessage(`Saved to Downloads as ${saved}.`);
                  } catch (err) {
                    showMessage(`Couldn't save the picture (${err?.message ?? err}). Check that the Downloads folder exists, then try again.`);
                  }
                },
              },
              "Save",
            )
          : null,
        opts.onMore ? h("button", { type: "button", class: "btn", onclick: () => opts.onMore(opts.prompt ?? "") }, "Make another") : null,
      );
      return;
    }
    render(
      actions,
      typeof item.content === "string" ? copyBtn() : null,
      item.kind === "page" ? h("button", { type: "button", class: "btn", onclick: () => saveTextFile("canvas-page.html", item.lang === "svg" ? `<!doctype html><meta charset="utf-8">${item.content}` : item.content).catch((e) => showMessage(`Couldn't save the page (${e?.message ?? e}). Try again.`)) }, "Save") : null,
    );
  }
  await draw();
  panel.querySelector(".canvas-head button, .canvas-head [aria-pressed]")?.focus();
}
