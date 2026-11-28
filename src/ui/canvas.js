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

let panel = null;
let returnTo = null;

const canvasUrl = (name) => (navigator.userAgent.includes("Windows") ? `http://rtpreview.localhost/_canvas/${name}` : `rtpreview://localhost/_canvas/${name}`);

/** Pure: the things in an answer worth opening in the canvas: [{ kind, title, content, lang }]. */
export function canvasItems(text, images = []) {
  const items = [];
  const fence = /^```([\w+#-]*)[^\n]*\n([\s\S]*?)^```/gm;
  let m;
  while ((m = fence.exec(String(text ?? "")))) {
    const lang = m[1].toLowerCase();
    const code = m[2];
    if (lang === "html" || (/^\s*<!doctype html|^\s*<html/i.test(code) && !lang)) items.push({ kind: "page", title: "Web page", content: code, lang: "html" });
    else if (lang === "svg" || /^\s*<svg[\s>]/i.test(code)) items.push({ kind: "page", title: "Drawing (SVG)", content: code, lang: "svg" });
    else if (code.split("\n").length >= 25) items.push({ kind: "code", title: `${lang || "Code"} (${code.split("\n").length} lines)`, content: code, lang });
  }
  for (const img of images ?? []) items.push({ kind: "image", title: "Picture", content: img });
  if (!items.length && String(text ?? "").length > 4000) items.push({ kind: "doc", title: "Document", content: text });
  return items;
}

export function isCanvasOpen() {
  return Boolean(panel);
}

export function closeCanvas() {
  if (!panel) return;
  panel.remove();
  panel = null;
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
  panel?.remove();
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

  const copyBtn = () => h("button", { type: "button", class: "btn", onclick: () => navigator.clipboard?.writeText(typeof item.content === "string" ? item.content : "").then(() => announce("Copied")) }, "Copy");
  async function draw() {
    if (item.kind === "page" && tab === "preview") {
      const html = item.lang === "svg" ? `<!doctype html><meta charset="utf-8"><body style="margin:0;display:grid;place-items:center;min-height:100vh">${item.content}</body>` : item.content;
      if (!isTauri()) return render(body, h("p", { class: "muted canvas-pad" }, "The live preview works in the desktop app. Use the Code tab here."));
      const name = `c-${newId().replace(/[^a-z0-9]/gi, "").slice(0, 20)}.html`;
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("canvas_write", { name, html });
      } catch (err) {
        return render(body, h("p", { class: "muted canvas-pad" }, String(err)));
      }
      render(body, h("iframe", { class: "canvas-frame", title: `Preview: ${item.title}`, sandbox: "allow-scripts allow-forms allow-modals", src: canvasUrl(name) }));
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
                    showMessage(String(err));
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
      item.kind === "page" ? h("button", { type: "button", class: "btn", onclick: () => saveTextFile(`canvas-page.${item.lang === "svg" ? "html" : "html"}`, item.lang === "svg" ? `<!doctype html><meta charset="utf-8">${item.content}` : item.content).catch((e) => showMessage(String(e))) }, "Save") : null,
    );
  }
  await draw();
  panel.querySelector(".canvas-head button, .canvas-head [aria-pressed]")?.focus();
}
