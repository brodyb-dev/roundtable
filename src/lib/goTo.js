// goTo.js – the "Go to anything" box (Ctrl+K): ranking only, so it's tested.
// Items look like { kind: "Chat", label: "Trip budget", detail?: "...", run() }.

/**
 * Pure: the items that match, best first. Empty query = the first `limit` items as given.
 * A match at the start of the label beats a match at the start of a word,
 * which beats a match anywhere; every word typed has to appear.
 */
export function rankItems(items, query, limit = 12) {
  const words = String(query ?? "").toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!words.length) return items.slice(0, limit);
  const scored = [];
  for (const item of items) {
    const label = item.label.toLowerCase();
    const hay = `${label} ${(item.detail ?? "").toLowerCase()} ${item.kind.toLowerCase()}`;
    if (!words.every((w) => hay.includes(w))) continue;
    const first = words[0];
    const score = label.startsWith(first) ? 0 : new RegExp(`\\b${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(label) ? 1 : label.includes(first) ? 2 : 3;
    scored.push({ item, score });
  }
  return scored
    .sort((a, b) => a.score - b.score || a.item.label.length - b.item.label.length)
    .slice(0, limit)
    .map((s) => s.item);
}
