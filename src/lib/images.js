// images.js – "Make a picture": ask an AI image model for a picture.
// Uses your own keys (OpenAI or Gemini). The price is shown before anything is sent.
//
// Checked 2026-11-27 on the companies' pages:
//   OpenAI: gpt-image-2.6-flare / -sunburst, POST /v1/images/generations, picture in data[0].b64_json.
//           Priced by tokens ($30 per million picture tokens); there's no flat price per picture,
//           so Roundtable shows a range and then the real cost if OpenAI reports the tokens.
//   Google: gemini-nano-banana-2.1 through the Interactions API, $0.0336 per 1K picture.

import { httpFetch } from "./http.js";
import { AppError } from "./errors.js";

export const IMAGE_MODELS = [
  {
    id: "image:gemini/gemini-nano-banana-2.1",
    provider: "gemini",
    model: "gemini-nano-banana-2.1",
    label: "Gemini Nano Banana 2.1",
    note: "Google · about 3¢ per picture",
    perImageUsd: 0.0336,
  },
  {
    id: "image:openai/gpt-image-2.6-flare",
    provider: "openai",
    model: "gpt-image-2.6-flare",
    label: "GPT Image 2.6 Flare",
    note: "OpenAI · priced by size, roughly 3¢ to 12¢ per picture",
    perImageUsd: null,
    rangeUsd: [0.03, 0.12],
    outputPerMillion: 30,
  },
  {
    id: "image:openai/gpt-image-2.6-sunburst",
    provider: "openai",
    model: "gpt-image-2.6-sunburst",
    label: "GPT Image 2.6 Sunburst",
    note: "OpenAI · priced by size, roughly 3¢ to 12¢ per picture",
    perImageUsd: null,
    rangeUsd: [0.03, 0.12],
    outputPerMillion: 30,
  },
];

/** The picture models you can use now (their company's key is saved). */
export function imageModelsFor(apiKeys = {}) {
  return IMAGE_MODELS.filter((m) => Boolean(apiKeys[m.provider]?.trim()));
}

/** "about 3¢" or "about 3¢ to 12¢": shown before Make. */
export function imageCostText(m) {
  const c = (usd) => `${Math.round(usd * 100)}¢`;
  if (m.perImageUsd != null) return `about ${c(m.perImageUsd)}`;
  return `about ${c(m.rangeUsd[0])} to ${c(m.rangeUsd[1])} (OpenAI prices by size)`;
}

/** Pure: find the first base64 picture in an answer, whatever shape it came in. */
export function findImageData(json) {
  const seen = new Set();
  const walk = (v) => {
    if (!v || typeof v !== "object" || seen.has(v)) return null;
    seen.add(v);
    if (typeof v.b64_json === "string") return { data: v.b64_json, mimeType: "image/png" };
    if (v.inlineData?.data) return { data: v.inlineData.data, mimeType: v.inlineData.mimeType ?? "image/png" };
    if ((v.type === "image" || v.mime_type || v.mimeType) && typeof v.data === "string" && v.data.length > 100) return { data: v.data, mimeType: v.mime_type ?? v.mimeType ?? "image/png" };
    for (const k of Object.keys(v)) {
      const r = walk(v[k]);
      if (r) return r;
    }
    return null;
  };
  return walk(json);
}

/** Pure: what a made picture cost, if the company said. */
export function imageCost(m, json) {
  if (m.perImageUsd != null) return m.perImageUsd;
  const out = json?.usage?.output_tokens ?? json?.usage?.output_tokens_details?.image_tokens;
  return typeof out === "number" ? (out * m.outputPerMillion) / 1e6 : null;
}

/**
 * Make one picture. Returns { data (base64), mimeType, costUsd|null }.
 * `shape`: "square" | "wide" | "tall".
 */
export async function makeImage({ modelId, prompt, apiKey, shape = "square", signal }) {
  const m = IMAGE_MODELS.find((x) => x.id === modelId);
  if (!m) throw new AppError("UNKNOWN", "Pick a picture model first.");
  let res;
  if (m.provider === "openai") {
    res = await httpFetch("https://api.openai.com/v1/images/generations", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model: m.model, prompt, n: 1, size: { square: "1024x1024", wide: "1536x1024", tall: "1024x1536" }[shape] }),
      signal,
    });
  } else {
    res = await httpFetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({ model: m.model, input: prompt, response_format: { type: "image", aspect_ratio: { square: "1:1", wide: "16:9", tall: "9:16" }[shape], image_size: "1K" } }),
      signal,
    });
  }
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const why = json?.error?.message ?? `error ${res.status}`;
    if (res.status === 401 || res.status === 403) throw new AppError("BAD_KEY", `The ${m.provider === "openai" ? "OpenAI" : "Gemini"} key was refused (${why}). Check it in Settings > API keys.`);
    if (/safety|policy|blocked/i.test(why)) throw new AppError("REFUSED", `${m.label} wouldn't make that picture (${why}). Try describing it differently.`);
    throw new AppError("UNKNOWN", `${m.label} couldn't make the picture (${why}). Try again, or pick the other picture model.`);
  }
  const img = findImageData(json);
  if (!img) throw new AppError("UNKNOWN", `${m.label} answered without a picture. Try again, or pick the other picture model.`);
  return { ...img, costUsd: imageCost(m, json) };
}
