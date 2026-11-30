# Handoff for 2026-11-30: outside suggestions (from Google's AI)

Four files the owner added on 2026-11-29 at night. They are suggestions, not decisions: read them, compare with the 17-item list in docs/CLAUDE-HANDOFF.md ("Next session: fixes for tomorrow"), and agree with the owner what to build before changing code. The project rules still apply (minimal changes, reviewer before done, no new dependencies without the owner's OK, never spend AI tokens automatically).

| File | What it covers |
|---|---|
| high_priority_fixes_for_claude.md | Start here. A build order: agent hand-off fixes and a "Lifeline" system (loop.js, plan.js), project-scoped Brain, a token waste audit with guardrails, a proposed answer for FIX-LIST A3 (file write safety), and risky bugs from a static review. |
| code_improvements_universal_harness_ui_optimization.md | A wider plan: a "build anything" harness (3D printing/CAD, games, desktop apps, with open-source references), splitting big files, a shared prompt/token budget module, hardened parsers, Home tab and UI polish, and tests to add. |
| pixel_office_upgrade_spec.md | Office ideas: a performance setting, six more pixel people (8 to 14), maker-studio props, more sci-fi nods, and animations for hand-offs, the Lifeline and the Brain. |
| roundtable-fixes-patch.js | Suggested code snippets grouped by target file (plan.js, actions.js, loop.js, brain/context.js, pixelPerson.js, office.js). Not part of the app and not loaded by it. Read it, don't paste it blindly: check each piece against the current code and tests (several overlap with what was built on 2026-11-29, e.g. CRLF-safe rt-edit, quote-safe rt-ask, unknownOk). |

Note: this folder is under docs/, so the emoji scan test (tests/rework-phase1.test.js) checks these files too.
