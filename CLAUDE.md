# Roundtable – project instructions

**Start every session at `handoff/CURRENT.md`** (status and next steps; local-only, not in the repo, like `ROADMAP.md` and `docs/archive/`). Open `handoff/REFERENCE.md` only for the section you need. Don't read `handoff/history/` or `docs/archive/` unless asked or CURRENT.md points you to a section there.

## What this is
A desktop app to chat with multiple AI models (Claude, DeepSeek, Ollama local models) in one place. Its main parts are **Projects** (an AI team that plans, builds and reviews), the **Brain** (notes the AIs read and learn from) and **comparison** (side-by-side answers, "where do they disagree?"). See `README.md` for the pitch and `ROADMAP.md` for the plan.

## Who it's for
Friends who are **not** AI-savvy, often on **low-end Windows computers**.

## Rules for this project
- Simplicity beats features. Finish the current roadmap version before starting the next.
- Must run well on modest hardware; never assume a GPU. Offer a cloud-only path.
- API keys stay on the user's machine (local config file, never committed). Add a `.gitignore` entry for it before any key exists.
- No telemetry or tracking.
- Look: dark, neutral graphite greys with a neural palette (owner-approved 2026-11-28): axon blue `--accent` (buttons, selection, the agent working now), synapse violet `--synapse` (memory, Brain notes), spark amber `--spark` (activity, signals), dendrite teal `--dendrite` (projects), green `--ok` (done). Each color keeps that one meaning on every page; agents on the board may have their own accent. Generous spacing, clean sans-serif (Apple/X style).
- Errors must be written in plain English with a next step.
- I'm still learning Python and JavaScript: keep code readable and explain new concepts briefly.

## Working with the team
- `software-engineer` builds features.
- `reviewer` checks each roadmap item before it's ticked off.
- Keep `README.md` features and `ROADMAP.md` checkboxes up to date as features land.

## How we fix things (owner guidelines, 2026-11-13)
- **Agree on the fix list first.** List the planned fixes and get the owner's OK before touching code. For anything visual, show a mockup or preview first.
- **Me + reviewer.** Claude builds fixes directly (no `software-engineer` agent by default), then the `reviewer` agent checks them before they're called done.
- **Git:** commit after each fix. Rebuild/install only when the owner wants to try it. Always ask before pushing.

## Open decisions
Tracked at the top of `ROADMAP.md`. Ask me before choosing the tech stack or adding a dependency.
