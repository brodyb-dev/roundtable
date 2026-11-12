// ram.js – how much memory this computer has, and which local model fits.
//
// Local models load fully into memory (RAM). A model too big for the
// computer makes everything slow, so the setup wizard suggests one that fits.

import { isTauri } from "./http.js";

/**
 * Total RAM in GB, or null if we can't tell.
 * - Tauri app: asks Rust (exact).
 * - Browser: navigator.deviceMemory, a rough value that Chrome caps at 8,
 *   and that Firefox/Safari don't provide at all.
 */
export async function getRamGb() {
  if (isTauri()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      return await invoke("system_ram_gb");
    } catch {
      return null;
    }
  }
  if (typeof navigator !== "undefined" && navigator.deviceMemory) {
    return navigator.deviceMemory;
  }
  return null;
}

/**
 * Suggest a local model for this much RAM.
 * Windows reports a "16 GB" computer as about 15.8 GB, so we round first.
 * @param {number|null} ramGb
 * @returns {{model: string, alternative: string, reason: string}}
 */
export function suggestModel(ramGb) {
  if (!Number.isFinite(ramGb) || ramGb <= 0) {
    return {
      model: "qwen3:1.7b",
      alternative: "llama3.2:1b",
      reason: "We couldn't check your computer's memory, so we picked a small model that runs almost anywhere.",
    };
  }
  const gb = Math.round(ramGb);
  if (gb < 8) {
    return {
      model: "qwen3:1.7b",
      alternative: "llama3.2:1b",
      reason: `Your computer has about ${gb} GB of memory. A small model keeps it responsive. For harder questions, use a cloud model.`,
    };
  }
  if (gb < 16) {
    return {
      model: "qwen3:4b",
      alternative: "llama3.2:3b",
      reason: `Your computer has about ${gb} GB of memory. A medium model gives good answers without slowing it down.`,
    };
  }
  return {
    model: "qwen3:8b",
    alternative: "qwen3:4b",
    reason: `Your computer has about ${gb} GB of memory, enough for a larger model with better answers. Pick the smaller one if it feels slow.`,
  };
}

/**
 * Local models the setup wizard can offer. Sizes are Ollama's download sizes
 * (checked 2026-11-07); minRamGb is a comfortable minimum, not a hard limit.
 */
export const MODEL_CATALOG = {
  "qwen3:1.7b": { label: "Qwen3 1.7B", downloadGb: 1.4, minRamGb: 4, description: "Small and quick. Fine for simple questions." },
  "llama3.2:1b": { label: "Llama 3.2 1B", downloadGb: 1.3, minRamGb: 4, description: "The smallest option. Runs on almost any PC." },
  "qwen3:4b": { label: "Qwen3 4B", downloadGb: 2.5, minRamGb: 8, description: "Good everyday answers. A nice balance." },
  "llama3.2:3b": { label: "Llama 3.2 3B", downloadGb: 2.0, minRamGb: 8, description: "Quick everyday answers. Good on most laptops." },
  "qwen3:8b": { label: "Qwen3 8B", downloadGb: 5.2, minRamGb: 16, description: "Smarter, slower. Best on PCs with lots of memory." },
};

/** Plain-English description for a local model (generic if we don't know it). */
export function describeLocalModel(name) {
  return MODEL_CATALOG[name]?.description ?? "Runs on your PC. Free and private.";
}

/**
 * The three model cards the wizard shows: the suggestion first, then two
 * alternatives. Models too big for this PC are disabled with a reason.
 * @returns {{name, label, downloadGb, description, suggested: boolean, disabled: boolean, disabledReason: string}[]}
 */
export function wizardChoices(ramGb) {
  const tip = suggestModel(ramGb);
  const known = Number.isFinite(ramGb) && ramGb > 0;
  const gb = known ? Math.round(ramGb) : null;
  let third = "llama3.2:3b";
  if (known && gb < 8) third = "qwen3:4b";
  else if (!known) third = "qwen3:4b";
  else if (gb < 16) third = "qwen3:8b";

  return [tip.model, tip.alternative, third].map((name) => {
    const info = MODEL_CATALOG[name];
    const tooBig = known && gb < info.minRamGb;
    return {
      name,
      ...info,
      suggested: name === tip.model,
      disabled: tooBig,
      disabledReason: tooBig ? `Needs ${info.minRamGb} GB memory` : "",
    };
  });
}

/**
 * Should Compare/Blind run the local models one after another instead of
 * all at once? Two different local models at the same time need memory for
 * both, which can freeze a PC with less than 16 GB. (The same model twice
 * shares its memory, so that doesn't count.) Unknown memory: be careful.
 * @param {string[]} modelIds  one per column
 * @param {(id: string) => boolean} isLocal
 * @param {number|null} ramGb
 * @returns {{oneAtATime: boolean, note: string}}
 */
export function planColumnRuns(modelIds, isLocal, ramGb) {
  const distinctLocal = new Set(modelIds.filter(isLocal));
  const smallPc = !Number.isFinite(ramGb) || ramGb <= 0 || Math.round(ramGb) < 16;
  const oneAtATime = distinctLocal.size >= 2 && smallPc;
  return { oneAtATime, note: oneAtATime ? "Running one at a time to save memory" : "" };
}
