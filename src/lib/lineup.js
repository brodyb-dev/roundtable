// lineup.js – small shared rules for Compare and the Blind test:
// how many models may take part, their A/B/C letters, and the order they run in.
// Everything here is a pure function (no screen, no saving), so it's easy to test.

/** Fewest and most models in one comparison or blind test. */
export const MIN_MODELS = 2;
export const MAX_MODELS = 6;

/** Column letter for a position: 0 -> "A", 1 -> "B", ... */
export function letterFor(index) {
  return String.fromCharCode(65 + index); // 65 is the character code of "A"
}

/**
 * Decide how the columns run.
 * - Cloud models all start at once (they don't use this PC's memory).
 * - Local models run one after another, so only one has to fit in memory
 *   at a time. Columns that use the same local model are put next to each
 *   other in the queue, so Ollama doesn't unload and reload it in between.
 *
 * @param {string[]} modelIds  one per column, in column order
 * @param {(id: string) => boolean} isLocal
 * @returns {{together: number[], queue: number[], note: string}}
 *          `together` and `queue` hold column positions (0 = first column).
 * @example planRuns(["ollama:a", "claude", "ollama:b", "ollama:a"], isLocal)
 *          -> { together: [1], queue: [0, 3, 2], note: "Local models run one at a time to save memory" }
 */
export function planRuns(modelIds, isLocal) {
  const together = [];
  const byModel = new Map(); // local model id -> its column positions (a Map keeps the order things were added)
  modelIds.forEach((id, i) => {
    if (!isLocal(id)) return together.push(i);
    if (!byModel.has(id)) byModel.set(id, []);
    byModel.get(id).push(i);
  });
  const queue = [...byModel.values()].flat();
  return { together, queue, note: queue.length > 1 ? "Local models run one at a time to save memory" : "" };
}
