# Fix list (started 2026-11-29)

> 2026-11-29 evening: A1, A2, A4, A5, B1-B3 and all of E were built (commits b765a6a..df815a2) after the owner said "implement everything". Still open: A3 and A6 (owner decisions), A7 (research), B4 (price check against official pages), and C/D (owner tests, Mac build).

Pulled from `docs/CLAUDE-HANDOFF.md`, `docs/KNOWN_ISSUES.md`, `docs/archive/TOMORROW.md` and `ROADMAP.md`.
Per `CLAUDE.md`: the owner OKs this list before any code changes. Mockup first for anything visual.

## A. Bugs and small fixes (code)
- [x] A1. Esc can't close the canvas while focus is inside the preview frame (`src/ui/canvas.js`).
- [x] A2. A spending-limit pause shows as "failed" instead of "paused" (`src/lib/workspace/costGuard.js`, `loop.js`).
- [ ] A3. Workspace file writes run without a per-write approval (they are checkpointed and undoable). Decide: add an approval, or keep it and document it.
- [x] A4. Brain Archive search matches file names only; archived notes aren't read.
- [x] A5. Model swap (retired-model switch) skips `thinkModels`, `hiddenModels` and `priceOverrides` (`src/lib/retired.js`).
- [ ] A6. Open question: should "Continue the run" and Retry show the remaining cost again before spending?
- [ ] A7. Gemini: Antigravity CLI (`agy`) as a replacement was never looked into (research only; ask before building).

## B. Clean-up and bookkeeping (no behavior change)
- [x] B1. ROADMAP v0.99 to v0.99.8 has ~50 unticked items that were built, then replaced (Team tab removed, etc.). Tick them or mark "superseded".
- [x] B2. `START-HERE.md` and `docs/HANDOFF.md` are stale (2026-11-08). Point them to `CLAUDE-HANDOFF.md`.
- [x] B3. `docs/archive/TOMORROW.md` items are done; mark it finished or archive it.
- [ ] B4. Check the Usage "Price unknown" / DeepSeek prices against official pricing (they were estimates).

## C. Owner hand tests (Brody)
- [ ] C1. TESTING-CHECKLIST 4k (Brain clean-up), 4j, 4i (Snap screen in the real app).
- [ ] C2. Agent office with a real run.
- [ ] C3. MCP tools and Make a picture with real keys.
- [ ] C4. A cloud key end to end (roadmap line 15), Start Ollama with Ollama stopped (line 34), a real vision model (line 246).

## E. Owner requests 2026-11-29 (office, plan review, Brain, Team chat)
Scope rule (owner): touch only the code for these items; leave every other part of Projects alone.
- [x] E1. Plan review from the Lead: show which AI model each seat/task uses, and let the owner change it right there (today it only shows in the token strip at the bottom; the picker lives in `seatCard`, reached only through `editSeat` in `src/ui/workspaceView.js`).
- [x] E2. Office whiteboard: fit most or all of the project goal. If it's too long, shorten it locally (Ollama or the Lead) only when the token cost is tiny, shown first, never automatic paid spend.
- [x] E3. Office windows: kitchen and office windows are placed wrong (`WINDOWS` in `src/ui/officeView.js`) and too bright; make them a dark night-time view.
- [x] E4. Furniture: remove odd props (the purple box by the time-machine box, etc.). Use plain office things: coffee maker, fridge, cabinets, desks, chairs. Keep the pop-culture winks, placed against walls or at the ends of walkways. Walls stay solid and turn see-through only when a person walks behind them (like a video game).
- [x] E5. Desk ornaments by job: Builder = software things (headphones, second monitor); Reviewer (reads, doesn't code) = books, a picture frame; other workers = posters in their own area.
- [x] E6. Real office layout (rows/pods, kitchen, meeting area) instead of the current odd one; darker outlines on decor for a more 3D look.
- [x] E7. The droid blends into the floor; give it contrast (colors, outline).
- [x] E8. Seated pose: bodies are at a hard 90 degrees to the legs; lean them back a little so they look natural.
- [x] E9. Brain list: a **Select** button that shows checkboxes on notes and folders, then Delete selected (one confirm, Recycle Bin, same `brain_delete` path). No checkboxes until Select is pressed.
- [x] E10. Team chat (regular Chats board): replace the knight/King portraits with the office's pixel people so each agent looks the same in both places.
- [x] E11. Skin tones: everyone looks brown; use a fair mix of light and dark tones (`SKINS` in `src/lib/workspace/office.js`).

## D. Before 1.0 ships
- [ ] D1. macOS build: on the MacBook or GitHub Actions (owner chooses).
- [ ] D2. README screenshots/GIF.
- [ ] D3. Final two-machine test (Windows fresh install + MacBook).
- [ ] D4. Owner decisions still open: "First two models" and "Friends' setup" (ROADMAP top).

## F. Devil's-advocate review (blind agent, 2026-11-29) — built 2026-11-29 (ae10281, fixes 6f13a7c)
Fixed already: fix rounds now respect "Don't give me tasks" (541d7c7). The rest, ranked by the reviewer:
- [x] F1. The Lead handles escalations (stuck task, needs-you, Reviewer can't see) with one cheap call before the user is asked. Large; fewer dead-end rounds.
- [x] F2. Find/replace edits for the Builder instead of rewriting whole files every fix round. Medium; much cheaper output.
- [x] F3. Stable text first in prompts + Anthropic prompt caching. Small–medium; cheaper.
- [x] F4. Re-ask the Reviewer (and Lead) once when its JSON can't be read, instead of failing every check. Small; cheaper.
- [x] F5. Honest estimates: real prompt size, output scaled to files, fix rounds counted, unknown prices ask instead of $0. Small.
- [x] F6. Reviewer memory: send its last verdict; tell the Builder which checks passed. Small.
- [x] F7. One "Autopilot" switch (run to the end, no user tasks, teammate questions, Lead writes the project done checks, one budget per project). Medium.
- [x] F8. Continue after a fix-round pause shouldn't re-buy the final check; restart mid-task shouldn't redo paid work. Small.
- [x] F9. A shared notes/team-log.md every seat reads and adds to; longer hand-offs. Medium.
- [x] F10. Mid-tier Lead instead of cheapest; minimum size for a local Researcher; maybe rename Researcher (it can't browse). Small.


## G. Office interior (owner, 2026-11-29) — built (ae7779d, 8ab2e8b)
- [x] G1 spider / "ceiling light" removed; the kitchen-wall car poster (also read as a light) removed
- [x] G2 modern frosted-glass front door; G3 no salt line or mail slot
- [x] G4 rugs and a door mat; G5 clock flat on the wall with the real time
- [x] G6 workers talk about the project; G7 weather small talk (no internet); G8 a break-room visitor (visor engineer, town sheriff or pilot)
- Not done: Anthropic prompt caching (F3 only reorders prompts); "one budget per project" for Autopilot; renaming the Researcher seat.

## H. Tomorrow (2026-11-30)
The list is in handoff/history/2026-12-01-claude-handoff.md, "Next session: fixes for tomorrow" (17 items). Nothing built yet.
