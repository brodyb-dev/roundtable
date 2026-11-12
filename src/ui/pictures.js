// pictures.js – pictures you attach: shrink them before saving, show them
// in the chat, and open a bigger view when one is clicked (or Enter is pressed).
// The rules (sizes, types, limits) are in ../lib/files.js; where pictures are
// kept (files in the desktop app) is in ../lib/pictureStore.js.

import { h } from "./dom.js";
import { infoDialog } from "./focus.js";
import { openExternal } from "../actions.js";
import { pictureData } from "../lib/pictureStore.js";
import {
  fitWithin,
  hasTransparency,
  outputMediaType,
  parseDataUrl,
  pictureSrc,
  imageDimensions,
  nameForType,
  base64Size,
  JPEG_QUALITY,
  MAX_IMAGE_SIDE,
  MAX_PIXELS,
  MAX_SAVED_PNG_BYTES,
} from "../lib/files.js";

/**
 * Shrink a picture file so its longest side is at most 1568 px, and save it as
 * JPEG (or PNG if it has see-through parts). A phone photo of 4 MB usually
 * becomes about 200–400 KB, so saved chats stay small and uploads stay quick.
 * A GIF becomes a still picture of its first frame (and gets a .jpg name).
 *
 * Memory: the picture's size is read from its first bytes BEFORE decoding,
 * and huge pictures (over 40 megapixels) are refused. The others are decoded
 * with a smaller target size, which lets the browser avoid holding a big
 * photo at full size (how much it saves is up to the browser).
 *
 * NEW CONCEPT – <canvas>: a drawing surface in the page. We draw the picture
 * onto it at the smaller size, then ask the canvas for the result as a
 * "data URL" (data:image/jpeg;base64,...), which is text we can save.
 *
 * @param {File} file
 * @returns {Promise<{name: string, mediaType: string, data: string}>}
 */
export async function prepareImage(file) {
  const original = file.name && file.name !== "image.png" ? file.name : "Pasted picture";

  // 1. Read the width and height from the file's first bytes (no decoding).
  // Usually the first 512 KB is plenty; some camera photos carry big extras
  // first, so then the whole file (at most 10 MB) is checked.
  const size =
    imageDimensions(new Uint8Array(await file.slice(0, 512 * 1024).arrayBuffer())) ??
    (file.size > 512 * 1024 ? imageDimensions(new Uint8Array(await file.arrayBuffer())) : null);
  if (!size) throw new Error(`Couldn't open ${original}. The file may be damaged. Try saving it again as a PNG or JPG.`);
  if (size.width * size.height > MAX_PIXELS) {
    const mp = Math.round((size.width * size.height) / 1_000_000);
    throw new Error(`${original} is too large to add (${mp} megapixels; up to 40 work). Try a screenshot or a smaller copy.`);
  }

  // 2. Decode it straight to the smaller size. Only the width is given, so the
  // browser keeps the shape even if the photo is stored sideways (phone photos).
  const target = fitWithin(size.width, size.height, MAX_IMAGE_SIDE);
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { resizeWidth: target.width, resizeQuality: "high" });
  } catch {
    throw new Error(`Couldn't open ${original}. The file may be damaged. Try saving it again as a PNG or JPG.`);
  }

  // 3. Draw it on a canvas and save it as JPEG (or PNG when see-through).
  const { width, height } = fitWithin(bitmap.width, bitmap.height, MAX_IMAGE_SIDE);
  const canvas = document.createElement("canvas");
  try {
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.(); // free the decoded pixels right away (helps low-memory PCs)

    // JPEG files can't be see-through, so only check the others.
    const transparent = file.type !== "image/jpeg" && hasTransparency(ctx.getImageData(0, 0, width, height).data);
    let parsed = parseDataUrl(canvas.toDataURL(outputMediaType(transparent), JPEG_QUALITY));

    // A detailed see-through PNG can still be several MB, too big for some AIs
    // (Claude allows 5 MB per picture). Save it as JPEG on a white background instead.
    if (parsed && parsed.mediaType === "image/png" && base64Size(parsed.data) > MAX_SAVED_PNG_BYTES) {
      ctx.globalCompositeOperation = "destination-over"; // paint white BEHIND what's drawn
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      parsed = parseDataUrl(canvas.toDataURL("image/jpeg", JPEG_QUALITY));
    }
    // Still too big (very rare): lower the JPEG quality step by step.
    for (let q = 0.7; parsed && base64Size(parsed.data) > MAX_SAVED_PNG_BYTES && q >= 0.4; q -= 0.15) {
      parsed = parseDataUrl(canvas.toDataURL("image/jpeg", q));
    }
    if (!parsed) throw new Error(`Couldn't prepare ${original}. Try saving it as a PNG or JPG first.`);
    return { name: nameForType(original, parsed.mediaType), mediaType: parsed.mediaType, data: parsed.data };
  } finally {
    // Setting the size to 0 lets the browser free the canvas memory now, not later.
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * One chat picture inside a button, so it can be opened with the keyboard too.
 * Pictures saved as files are loaded after the row is shown.
 */
function pictureButton(img) {
  const src = pictureSrc(img); // inline pictures (browser preview, older chats)
  if (!src && !img.file) return null;
  const el = h("img", {
    class: "chat-img",
    alt: `Picture you attached: ${img.name}`,
    title: img.name,
    decoding: "async",
    loading: "lazy",
    "data-attached": "true", // so a failure says "missing", not "link broken"
    ...(src ? { src } : {}),
  });
  if (!src) {
    pictureData(img)
      .then((data) => {
        const loaded = pictureSrc({ mediaType: img.mediaType, data });
        if (loaded) el.src = loaded;
        else el.dispatchEvent(new Event("error"));
      })
      .catch(() => el.dispatchEvent(new Event("error")));
  }
  return h("button", { type: "button", class: "pic-btn", "aria-label": `View picture ${img.name} larger` }, el);
}

/**
 * A row of pictures (under your message, or under a Compare question).
 * Pictures that don't look right are left out instead of shown.
 * @param {{name, mediaType, data?, file?}[]} images
 * @param {string} [extraClass]  e.g. "compare-pics" to line them up on the left
 */
export function pictureRow(images, extraClass = "") {
  const buttons = (images ?? []).map(pictureButton).filter(Boolean);
  return buttons.length ? h("div", { class: `user-pics ${extraClass}`.trim() }, buttons) : null;
}

/** A linked picture (an https address in your message) inside a button, like attached ones. */
export function linkedPictureButton(src) {
  return h(
    "button",
    { type: "button", class: "pic-btn", "aria-label": "View linked picture larger" },
    h("img", { class: "chat-img", src, alt: "Picture you linked", decoding: "async", loading: "lazy", referrerpolicy: "no-referrer" }),
  );
}

/**
 * Click (or Enter/Space on) any chat picture inside `rootEl` to see it bigger.
 * The bigger view closes with Esc or Close, and focus goes back to the picture.
 * Pictures that fail to load say so.
 */
export function enablePictureViewer(rootEl) {
  rootEl.addEventListener("click", (e) => {
    const img = e.target.closest?.("button.pic-btn")?.querySelector("img.chat-img") ?? e.target.closest?.("img.chat-img");
    if (!img || !img.getAttribute("src")) return; // still loading, or failed
    const src = img.getAttribute("src");
    img.closest("button")?.focus(); // so closing the viewer returns here
    const big = h("img", { class: "chat-img-big", src, alt: img.alt, decoding: "async" });
    const close = infoDialog({
      title: img.title || img.alt || "Picture",
      content: [
        big,
        src.startsWith("http")
          ? h("div", { class: "row-actions" }, h("button", { type: "button", class: "btn", onclick: () => (close(), openExternal(src)) }, "Open in browser"))
          : null,
      ],
    });
  });
  // "error" doesn't bubble, so listen in the capture phase.
  rootEl.addEventListener(
    "error",
    (e) => {
      if (!e.target.matches?.("img.chat-img")) return;
      const attached = e.target.dataset.attached === "true";
      const note = h(
        "span",
        { class: "img-failed" },
        attached
          ? "This picture couldn't be found on this PC. It may have been deleted."
          : "Picture couldn't load (the link may be broken or private).",
      );
      // Replace the whole button, so there's no empty button left to tab to.
      (e.target.closest("button.pic-btn") ?? e.target).replaceWith(note);
    },
    true,
  );
}
