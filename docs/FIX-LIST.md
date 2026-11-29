# Fix list (started 2026-11-29)

Pulled from `docs/CLAUDE-HANDOFF.md`, `docs/KNOWN_ISSUES.md`, `docs/TOMORROW.md` and `ROADMAP.md`.
Per `CLAUDE.md`: the owner OKs this list before any code changes. Mockup first for anything visual.

## A. Bugs and small fixes (code)
- [ ] A1. Esc can't close the canvas while focus is inside the preview frame (`src/ui/canvas.js`).
- [ ] A2. A spending-limit pause shows as "failed" instead of "paused" (`src/lib/workspace/costGuard.js`, `loop.js`).
- [ ] A3. Workspace file writes run without a per-write approval (they are checkpointed and undoable). Decide: add an approval, or keep it and document it.
- [ ] A4. Brain Archive search matches file names only; archived notes aren't read.
- [ ] A5. Model swap (retired-model switch) skips `thinkModels`, `hiddenModels` and `priceOverrides` (`src/lib/retired.js`).
- [ ] A6. Open question: should "Continue the run" and Retry show the remaining cost again before spending?
- [ ] A7. Gemini: Antigravity CLI (`agy`) as a replacement was never looked into (research only; ask before building).

## B. Clean-up and bookkeeping (no behavior change)
- [ ] B1. ROADMAP v0.99 to v0.99.8 has ~50 unticked items that were built, then replaced (Team tab removed, etc.). Tick them or mark "superseded".
- [ ] B2. `START-HERE.md` and `docs/HANDOFF.md` are stale (2026-11-08). Point them to `CLAUDE-HANDOFF.md`.
- [ ] B3. `docs/TOMORROW.md` items are done; mark it finished or archive it.
- [ ] B4. Check the Usage "Price unknown" / DeepSeek prices against official pricing (they were estimates).

## C. Owner hand tests (Brody)
- [ ] C1. TESTING-CHECKLIST 4k (Brain clean-up), 4j, 4i (Snap screen in the real app).
- [ ] C2. Agent office with a real run.
- [ ] C3. MCP tools and Make a picture with real keys.
- [ ] C4. A cloud key end to end (roadmap line 15), Start Ollama with Ollama stopped (line 34), a real vision model (line 246).

## E. Owner requests 2026-11-29 (office, plan review, Brain, Team chat)
Scope rule (owner): touch only the code for these items; leave every other part of Projects alone.
- [ ] E1. Plan review from the Lead: show which AI model each seat/task uses, and let the owner change it right there (today it only shows in the token strip at the bottom; the picker lives in `seatCard`, reached only through `editSeat` in `src/ui/workspaceView.js`).
- [ ] E2. Office whiteboard: fit most or all of the project goal. If it's too long, shorten it locally (Ollama or the Lead) only when the token cost is tiny, shown first, never automatic paid spend.
- [ ] E3. Office windows: kitchen and office windows are placed wrong (`WINDOWS` in `src/ui/officeView.js`) and too bright; make them a dark night-time view.
- [ ] E4. Furniture: remove odd props (the purple box by the time-machine box, etc.). Use plain office things: coffee maker, fridge, cabinets, desks, chairs. Keep the pop-culture winks, placed against walls or at the ends of walkways. Walls stay solid and turn see-through only when a person walks behind them (like a video game).
- [ ] E5. Desk ornaments by job: Builder = software things (headphones, second monitor); Reviewer (reads, doesn't code) = books, a picture frame; other workers = posters in their own area.
- [ ] E6. Real office layout (rows/pods, kitchen, meeting area) instead of the current odd one; darker outlines on decor for a more 3D look.
- [ ] E7. The droid blends into the floor; give it contrast (colors, outline).
- [ ] E8. Seated pose: bodies are at a hard 90 degrees to the legs; lean them back a little so they look natural.
- [ ] E9. Brain list: a **Select** button that shows checkboxes on notes and folders, then Delete selected (one confirm, Recycle Bin, same `brain_delete` path). No checkboxes until Select is pressed.
- [ ] E10. Team chat (regular Chats board): replace the knight/King portraits with the office's pixel people so each agent looks the same in both places.
- [ ] E11. Skin tones: everyone looks brown; use a fair mix of light and dark tones (`SKINS` in `src/lib/workspace/office.js`).

## D. Before 1.0 ships
- [ ] D1. macOS build: on the MacBook or GitHub Actions (owner chooses).
- [ ] D2. README screenshots/GIF.
- [ ] D3. Final two-machine test (Windows fresh install + MacBook).
- [ ] D4. Owner decisions still open: "First two models" and "Friends' setup" (ROADMAP top).
