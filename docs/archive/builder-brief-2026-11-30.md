# Shared brief for every Roundtable builder (read fully first)

Repo: A:\roundtable (Tauri v2 + Vite + vanilla JS; Rust in src-tauri). Read A:\roundtable\CLAUDE.md (project rules)
and the relevant parts of A:\roundtable\docs\audit-2026-11-30\CLAUDE-APPLY-HANDOFF.md (the fix plan written by
an outside AI, Gemini). Companion docs in the same folder: TOKEN-EFFICIENCY-AND-CACHE-AUDIT.md,
MOCKUPS-MAJOR-CHANGES.md (Section 0 = Non-Regression Contract, mandatory), OPEN-SOURCE-GAPS-AND-IMPROVEMENTS.md.
Owner's own notes: A:\roundtable\docs\next-time\*.md. The owner has APPROVED the whole list and the mockups.

Rules:
1. VERIFY every claim in the code before changing anything. Line numbers in the audit may be off; the audit may be
   wrong. If a claim is wrong or a fix would break something, skip it and say why in your report.
2. Minimal, surgical edits. Reuse existing helpers. Keep code readable (the owner is learning JS). No new npm or
   cargo dependencies. Zero emoji anywhere (a test enforces this). Plain-English errors with a next step.
3. Never remove existing features, Easter eggs/nods, controls or data displays (see MOCKUPS Section 0).
4. ONLY edit the files listed in your assignment ("owned files"). Other builders are editing other files in the
   same working tree at the same time. If you truly need a change in a file you don't own, make the smallest
   additive edit, re-read the file right before editing, and list it in your report.
5. Add tests for what you fix (node:test files in tests/, Rust #[cfg(test)]). Then run, from A:/roundtable:
   npm test ; and if you touched Rust: cargo test --manifest-path src-tauri/Cargo.toml
   (Other builders' half-finished work may cause unrelated failures; if a failure is outside your files, note it,
   don't fix it.) Do NOT run npm run build / test:ui unless told; do NOT rebuild/install the app.
6. Do NOT git commit, push, stash, reset or checkout. The manager commits.
7. Git Bash pitfall: heredocs turn "\\" into "\", and a `cat >` with no stdin hangs. Use the Edit/Write tools.
8. No paid API calls. Local Ollama (http://localhost:11434) may be used for free live checks if it's running.

Report back (short): what you fixed (file:line), what you skipped and why, tests added, test results, and any
edits outside your owned files.
