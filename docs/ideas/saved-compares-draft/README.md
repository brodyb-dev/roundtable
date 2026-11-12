# Draft: Save comparisons, Trash, Export all (parked 2026-11-08)

Half-built and NOT wired in. It was stopped when the owner said the feature should only go on the roadmap
(ROADMAP.md, v0.95: "Save comparisons, Trash, and Export all").

- `items.partial.js.txt`: was `src/lib/items.js`. Pure helpers: liveItems / trashedItems, expiredTrashIds
  (30-day purge), compare index entries (`kind: "compare"`, data under `compare:<id>`), allToMarkdown.
  No tests were written yet.
- `compareView.partial.js.txt`: the version of `src/ui/compareView.js` that saved each finished comparison
  and could reopen a saved one.

Also removed from `src/state.js` at the same time: `trashItems`, `restoreItems`, `purgeOldTrash`, `saveCompare`,
`loadCompareData`, `state.activeCompareId`, and a compare branch in `deleteChats` (it deleted `compare:<id>`
and its pictures). Rebuild those from the notes above.
The sidebar part (Compare chip, Trash view, Move to trash, Export all) was never written.
Renamed to .txt so Vite and the tests ignore them.
