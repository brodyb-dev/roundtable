// makePicture.js – "Make a picture" (the picture button in the message box).
// Pick a picture model you have a key for, see the price, then press Make.
// The picture is added to the chat and opens in the canvas.

import { h, announce } from "./dom.js";
import { state } from "../state.js";
import { infoDialog } from "./focus.js";
import { imageModelsFor, imageCostText, makeImage, IMAGE_MODELS } from "../lib/images.js";
import { recordUsage } from "../lib/costs.js";
import { friendlyError } from "../lib/errors.js";
import { openCanvas } from "./canvas.js";
import { hooks } from "../actions.js";

export function openMakePicture(startText = "") {
  const models = imageModelsFor(state.apiKeys);
  if (!models.length) {
    const add = h("button", { type: "button", class: "btn btn-primary", onclick: () => (close(), hooks.openSettings?.("keys")) }, "Open API keys");
    const close = infoDialog({
      title: "Make a picture",
      content: [h("p", {}, "Pictures are made by OpenAI or Google. Connect ChatGPT (an OpenAI key) or Gemini (a free AI Studio key) in Settings > API keys, then come back."), h("p", { class: "faint" }, `Models: ${IMAGE_MODELS.map((m) => m.label).join(", ")}.`)],
      actions: [h("button", { type: "button", class: "btn", onclick: () => close() }, "Cancel"), add],
    });
    return;
  }
  const prompt = h("textarea", { class: "input", id: "pic-prompt", rows: 4, placeholder: "e.g. A watercolor map of a small lakeside town at sunset" });
  prompt.value = startText;
  const model = h("select", { class: "input", id: "pic-model" }, models.map((m) => h("option", { value: m.id, selected: m.id === state.settings.lastImageModel }, `${m.label} · ${m.note}`)));
  const shape = h("select", { class: "input", id: "pic-shape" }, h("option", { value: "square" }, "Square"), h("option", { value: "wide" }, "Wide"), h("option", { value: "tall" }, "Tall"));
  const cost = h("p", { class: "faint", role: "status" });
  const showCost = () => (cost.textContent = `Cost: ${imageCostText(IMAGE_MODELS.find((m) => m.id === model.value))}, charged by the company to your key.`);
  model.addEventListener("change", showCost);
  showCost();
  const status = h("p", { class: "muted", role: "status", "aria-live": "polite" });
  const make = h("button", { type: "button", class: "btn btn-primary" }, "Make");
  const cancel = h("button", { type: "button", class: "btn" }, "Cancel");
  let ctrl = null;
  const close = infoDialog({
    title: "Make a picture",
    content: [
      h("label", { class: "field" }, h("span", {}, "Describe the picture"), prompt),
      h("label", { class: "field" }, h("span", {}, "Picture model"), model),
      h("label", { class: "field" }, h("span", {}, "Shape"), shape),
      cost,
      status,
    ],
    actions: [cancel, make],
  });
  setTimeout(() => prompt.focus(), 0);
  cancel.addEventListener("click", () => close());
  // Closing the panel any way (Cancel, X, Esc) stops a picture that's being made, so it's never charged by surprise.
  make.closest("dialog").addEventListener("close", () => ctrl?.abort());
  make.addEventListener("click", async () => {
    const text = prompt.value.trim();
    if (!text) return prompt.focus();
    const m = IMAGE_MODELS.find((x) => x.id === model.value);
    make.disabled = true;
    status.textContent = `Making the picture with ${m.label}... (usually 10 to 40 seconds)`;
    ctrl = new AbortController();
    try {
      const img = await makeImage({ modelId: m.id, prompt: text, apiKey: state.apiKeys[m.provider], shape: shape.value, signal: ctrl.signal });
      // OpenAI may not report the size: then the upper estimate shown before Make is recorded (marked "est.").
      await recordUsage({ modelId: m.id, servedBy: m.id, costUsd: img.costUsd ?? m.rangeUsd?.[1] ?? 0, estimated: img.costUsd == null, kind: "image", category: "picture" });
      hooks.saveSettingsQuiet?.({ lastImageModel: m.id });
      ctrl = null; // done: closing the panel now mustn't abort anything
      close();
      const picture = { name: `${text.slice(0, 40)}.png`, mediaType: img.mimeType, data: img.data };
      await hooks.addPictureToChat?.({ prompt: text, picture, modelId: m.id, costUsd: img.costUsd });
      openCanvas({ kind: "image", title: "Picture", content: { src: `data:${img.mimeType};base64,${img.data}`, data: img.data } }, { prompt: text, onMore: (p) => openMakePicture(p) });
      announce("Picture made. It's in the chat and the canvas.");
    } catch (err) {
      make.disabled = false;
      status.textContent = err?.name === "AbortError" ? "Stopped." : friendlyError(err).message;
    }
  });
}
