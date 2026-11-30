# Start here (for Claude, or anyone picking this up)

> **Newest (2026-11-30 night): read `docs/CLAUDE-HANDOFF.md` first.** It has the current status, what's installed and pushed, open work, decisions already made, the stack, commands, how to check work, and pitfalls. Then `CLAUDE.md` (rules). The owner's guide is `READ.md`. Everything below this box is the 2026-11-08 history.
>
> Quick start: `cd A:/roundtable && npm test && npm run build && npm run test:ui`. Rust: `export PATH="$HOME/.cargo/bin:$PATH" && cargo test --manifest-path src-tauri/Cargo.toml`. Installer: `npx tauri build --bundles nsis`.

## Status (2026-11-11): v0.95 built, v0.98 version built. Waiting on the owner's tests.

Everything on the v0.95 list is built (see `docs/HANDOFF.md`, newest section at the bottom). Next: the owner tests with real AIs (`docs/TESTING-CHECKLIST.md` sections 4 and 4b), then the optional agent-team review, then the v1.0 device tests (Windows + Mac) and the first commit and GitHub release, which the owner approves.

**The plan, in order** (all in `ROADMAP.md`):
1. **v0.95: build the 16 owner items** (the list is in the "v0.95 – Before going live" section). Ask the owner which to start with, or go top to bottom. Get a `ux-designer` spec first where the item says so.
2. **v0.98: optimize + full code review** with the agent team, once all of v0.95 is built. No new features in this phase.
3. **v1.0:** installers (Windows + a Mac build), README screenshots, and then, **last**, the owner's hands-on test on their Windows laptop (fresh install) and a MacBook. Claude writes the step-by-step test lists. GitHub release only after both pass.

**Adding new ideas while testing:** put owner requests under v0.95 in `ROADMAP.md` as `- [ ] **Name** (added YYYY-MM-DD): …`, with what exists today and which files are involved. Bugs from testing go in `docs/TESTING-CHECKLIST.md` results and get fixed before v0.98. **Don't start building unless the owner says "build"**; "add it" means roadmap only.

**State on 2026-11-08 (end of session):**
- 177 tests pass, `vite build` works. Nothing is committed (no git commits yet).
- Changed since the v0.9.0 installer was built (so the installed app doesn't have these yet): a bigger "Accept w/ rework" box, and a new optional "Reason for rejecting" box (both in `reviewRow`, `src/ui/chatView.js`; style `.review-box-input` in `app.css`). Rebuild the installer to test them.
- A half-built draft of "Save comparisons, Trash, Export all" is parked in `docs/ideas/saved-compares-draft/` (not in `src/`). Reuse it when building that v0.95 item.

Roundtable is a Tauri v2 + Vite + vanilla JS desktop app. It lets non-technical people on low-end Windows PCs chat with local Ollama models and cloud AIs, compare answers, run blind tests and see usage. Owner: BrucieTheG. License: MIT.

## Read in this order
1. `CLAUDE.md`: project rules (simplicity, low-end PCs, keys stay local, no telemetry, plain-English errors, ask before adding dependencies).
2. `docs/HANDOFF.md`: what's done, what's unverified, and the **build queue** (round 2 leftovers, then round 3, then round 4). **Start here for work.** The newest section is v0.9.0 (ready for testing).
   - `docs/TESTING-CHECKLIST.md`: the owner's own test list with real AI models. Fix what it turns up before 1.0.
3. `docs/ideas/BACKLOG.md`: every idea collected so far, ranked. Pull from it once the handoff queue is done.
4. `docs/ux-spec.md`: design tokens, layouts, keyboard and accessibility rules.
5. `README.md`, `ROADMAP.md`: what's public and what's ticked. Keep both honest; tick only what's verified.
6. Reference only: `docs/reference/ai-hub-v0.2.zip`, the owner's earlier Python version. Unzip it into a scratch folder (never into this repo) to borrow ideas. Its README and screenshots show the feature level the owner expects.

## Hard requirements from the owner
- **RAM:** under 1 GB before any Ollama model loads. Measure with `scripts/measure-ram.ps1` after each feature. The baseline on 2026-11-08 was about 170 MB private.
- **Look:** dark and light modes; a color per bot is allowed. Page content is centered; long text is left-aligned inside the centered column.
- **Honesty:** never claim a subscription or plan the app can't verify. No unofficial logins or cookie scraping.
- **The owner approves each commit and push.** Nothing is committed yet. Ask before the first commit (the GitHub repo would be `BrucieTheG/roundtable`).
- **Data files:** ask before deleting, overwriting or moving them.

## Team workflow (from the owner's global setup)
1. Plan: restate the goal in one line and break it into steps.
2. Delegate:
   - `software-engineer` builds.
   - `ux-designer` writes specs (advisory only).
   - `gis-analyst` isn't needed here.
3. Check: `reviewer` signs off before anything is called done.
4. Report: keep it short (what changed, what the reviewer flagged, what's left).
The owner has hit usage limits before, so batch work, test only what's needed, and keep `docs/HANDOFF.md` up to date at the end of every session.

## Machine setup (if this is a new PC or drive)
- **Node 20.12 or newer.** Vite is pinned to 6.4.5 because Node 20.12 can't run Vite 7. If Node is 20.19 or newer, Vite can be upgraded.
- **Rust (rustup) and MSVC Build Tools 2022 (C++ workload)**, plus WebView2, which is built into Windows 11. Install:
  `winget install Rustlang.Rustup` and `winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"`
- **Ollama**, optional but used for local models: https://ollama.com. Pull a small model, e.g. `ollama pull qwen3:4b`.
- After cloning or copying: `npm install`.
  - `npm test`: unit tests (177 passing on 2026-11-08, v0.9.0).
  - `npm run dev`: browser preview at http://localhost:1420.
  - `npm run tauri dev`: the desktop app.
  - `npm run tauri build -- --debug`: debug exe at `src-tauri/target/debug/roundtable.exe`.
  - `npm run tauri build`: release exe plus installers in `src-tauri/target/release/bundle/` (`nsis/*.exe`, `msi/*.msi`).
- In bash shells cargo may need `export PATH="$HOME/.cargo/bin:$PATH"`.
- **If you copy this folder between drives:** `node_modules/` and `src-tauri/target/` are huge and rebuildable. It's fine to leave them out and rerun `npm install` and the build.

## Known gotchas
- Ollama returns 403 for the app's `http://tauri.localhost` origin. The app strips the Origin header through plugin-http's `unsafe-headers` feature. If it comes back, see the `OLLAMA_FORBIDDEN` banner text.
- Ollama `think: false` is the default (much faster on low-end PCs). Each model has a toggle in Settings > Models.
- Claude goes through `@anthropic-ai/sdk` with `fallbacks: "default"` and beta `server-side-fallback-2026-07-01`. It has never been tested with a real key.
- DeepSeek prices are unverified estimates; the app marks them "est.".
- A CSP is on in `src-tauri/tauri.conf.json` (since v0.9). If you add a new AI service, add its address to BOTH `capabilities/default.json` and the CSP's `connect-src`; a test (`tests/attachments.test.js`) fails if they differ. A wrong CSP can leave the window blank, so check the desktop app after changing it.
- Attached pictures are files in `%APPDATA%\com.brucietheg.roundtable\pictures\` in the desktop app; the chat only stores the file name.
