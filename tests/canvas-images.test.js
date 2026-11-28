import { test } from "node:test";
import assert from "node:assert/strict";
import { canvasItems } from "../src/lib/canvasItems.js";
import { findImageData, imageCost, imageModelsFor, IMAGE_MODELS, imageCostText } from "../src/lib/images.js";

test("pages, drawings, long code and pictures open in the canvas", () => {
  const items = canvasItems("Here:\n```html\n<h1>Hi</h1>\n```\nand\n```svg\n<svg></svg>\n```\n" + "```py\n" + "x=1\n".repeat(30) + "```\n", [{ src: "data:," }]);
  assert.deepEqual(items.map((i) => i.kind), ["page", "page", "code", "image"]);
  assert.equal(canvasItems("short answer").length, 0);
  assert.equal(canvasItems("x".repeat(5000))[0].kind, "doc");
});

test("a picture is found in OpenAI and Gemini answers", () => {
  const b64 = "A".repeat(200);
  assert.equal(findImageData({ data: [{ b64_json: b64 }] }).data, b64);
  assert.equal(findImageData({ output_image: { type: "image", data: b64, mime_type: "image/jpeg" } }).mimeType, "image/jpeg");
  assert.equal(findImageData({ steps: [{ type: "text" }, { type: "image", data: b64 }] }).data, b64);
  assert.equal(findImageData({ nothing: true }), null);
});

test("picture costs: flat for Gemini, by tokens for OpenAI", () => {
  const [gem, flare] = IMAGE_MODELS;
  assert.equal(imageCost(gem, {}), 0.0336);
  assert.equal(imageCost(flare, { usage: { output_tokens: 2000 } }), 0.06);
  assert.equal(imageCost(flare, {}), null);
  assert.match(imageCostText(flare), /3¢ to 12¢/);
  assert.deepEqual(imageModelsFor({ gemini: "k" }).map((m) => m.provider), ["gemini"]);
});
