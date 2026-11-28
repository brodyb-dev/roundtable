// screenSnap.js – "Snap screen": take one picture of a screen or window and
// attach it to the message, like a pasted screenshot.
//
// How it works: the web view's own screen picker (getDisplayMedia) asks which
// screen or window to share. We grab one frame from that video, then stop
// sharing right away. No new dependency, and nothing is sent until Send.
// A small dialog lets you crop: drag a box over the part you want.

import { h } from "./dom.js";

/** Can this PC's web view share the screen? (Windows WebView2 can; some Mac versions can't.) */
export const canSnapScreen = () => Boolean(navigator.mediaDevices?.getDisplayMedia);

/**
 * Ask for a screen, take one frame, stop sharing.
 * @returns {Promise<HTMLCanvasElement|null>}  null if the person cancelled
 */
async function grabFrame() {
  let stream;
  const asked = Date.now();
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 }, audio: false });
  } catch (err) {
    if (err?.name === "AbortError") return null; // pressed Cancel
    // NotAllowedError is Cancel too, unless it came back instantly: then the web view blocked it.
    if (err?.name === "NotAllowedError") return Date.now() - asked < 300 ? Promise.reject(new Error("blocked")) : null;
    throw err;
  }
  try {
    const video = h("video", { muted: true, playsinline: true });
    video.srcObject = stream;
    await video.play();
    // The first frames can be black while the picker closes; wait a moment.
    await new Promise((r) => setTimeout(r, 350));
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d").drawImage(video, 0, 0);
    return canvas;
  } finally {
    for (const t of stream.getTracks()) t.stop(); // sharing ends here, always
  }
}

/** Pure: a drag from (x1,y1) to (x2,y2), in any direction, as a box clamped to w×h. */
export function dragBox(x1, y1, x2, y2, w, h) {
  const left = Math.max(0, Math.min(x1, x2));
  const top = Math.max(0, Math.min(y1, y2));
  const right = Math.min(w, Math.max(x1, x2));
  const bottom = Math.min(h, Math.max(y1, y2));
  return { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) };
}

/** Cut a box out of a canvas (box in canvas pixels). */
function cropCanvas(src, box) {
  const out = document.createElement("canvas");
  out.width = Math.round(box.w);
  out.height = Math.round(box.h);
  out.getContext("2d").drawImage(src, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
  return out;
}

const toFile = (canvas) =>
  new Promise((resolve) =>
    canvas.toBlob((blob) => {
      const stamp = new Date().toISOString().slice(0, 16).replace("T", " ").replace(":", ".");
      resolve(blob ? new File([blob], `Screen snap ${stamp}.png`, { type: "image/png" }) : null);
    }, "image/png"),
  );

/**
 * The crop dialog. Resolves to a File, or null if cancelled.
 * @param {HTMLCanvasElement} shot
 */
function cropDialog(shot, title = "Screen snap") {
  return new Promise((resolve) => {
    const returnTo = document.activeElement;
    let box = null; // in canvas pixels
    let start = null;
    const view = h("div", { class: "snap-view" });
    const preview = h("img", { class: "snap-img", alt: "The screen you picked", draggable: "false", src: shot.toDataURL("image/png") });
    const sel = h("div", { class: "snap-sel", hidden: true });
    const status = h("p", { class: "faint", role: "status", style: "margin:0" }, "Drag over the part you want, or attach the whole picture.");
    view.append(preview, sel);

    // Screen pixels -> picture pixels.
    const toCanvas = (e) => {
      const r = preview.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * shot.width, y: ((e.clientY - r.top) / r.height) * shot.height };
    };
    const drawSel = () => {
      if (!box || box.w < 4 || box.h < 4) return (sel.hidden = true);
      const sx = preview.clientWidth / shot.width;
      sel.hidden = false;
      Object.assign(sel.style, { left: `${preview.offsetLeft + box.x * sx}px`, top: `${preview.offsetTop + box.y * sx}px`, width: `${box.w * sx}px`, height: `${box.h * sx}px` });
    };
    view.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      start = toCanvas(e);
      view.setPointerCapture(e.pointerId);
    });
    view.addEventListener("pointermove", (e) => {
      if (!start) return;
      const p = toCanvas(e);
      box = dragBox(start.x, start.y, p.x, p.y, shot.width, shot.height);
      drawSel();
    });
    view.addEventListener("pointerup", () => {
      start = null;
      const ok = box && box.w >= 4 && box.h >= 4;
      useSel.disabled = !ok;
      status.textContent = ok ? `Selected ${Math.round(box.w)} × ${Math.round(box.h)} pixels.` : "Drag over the part you want, or attach the whole picture.";
    });

    let result = null;
    const finish = async (canvas) => {
      result = canvas ? await toFile(canvas) : null;
      dialog.close();
    };
    const useSel = h("button", { type: "button", class: "btn btn-primary", disabled: true, onclick: () => finish(cropCanvas(shot, box)) }, "Attach selection");
    const dialog = h(
      "dialog",
      { class: "snap-dialog", "aria-labelledby": "snap-title" },
      h(
        "div",
        { class: "dialog-body" },
        h("h2", { id: "snap-title" }, title),
        view,
        status,
        h(
          "div",
          { class: "dialog-actions" },
          h("button", { type: "button", class: "btn", onclick: () => finish(null) }, "Cancel"),
          h("button", { type: "button", class: "btn", onclick: () => finish(shot) }, "Attach whole picture"),
          useSel,
        ),
      ),
    );
    dialog.addEventListener("close", () => {
      window.removeEventListener("resize", drawSel);
      dialog.remove();
      returnTo?.focus?.();
      resolve(result);
    });
    document.body.append(dialog);
    dialog.showModal();
    window.addEventListener("resize", drawSel);
  });
}

/** Crop a picture file (a pasted screenshot). Resolves to a File, or null if cancelled. */
export async function cropPicture(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext("2d").drawImage(img, 0, 0);
    return await cropDialog(canvas, "Pasted picture");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * The whole flow: pick a screen, crop, get a File. Null if cancelled.
 * Throws a plain-English Error when the PC can't share its screen.
 */
export async function snapScreen() {
  if (!canSnapScreen()) throw new Error("This computer's web view can't share the screen. Take a screenshot (Windows: Win+Shift+S) and paste it with Ctrl+V instead.");
  let shot;
  try {
    shot = await grabFrame();
  } catch {
    throw new Error("Couldn't take a picture of the screen. Try again, or take a screenshot (Win+Shift+S) and paste it with Ctrl+V.");
  }
  if (!shot || !shot.width) return null;
  return cropDialog(shot);
}
