# Explain failed tasks and coach the next prompt

- **Found:** 2026-11-30
- **Where:** Workspace task loop (`src/lib/workspace/loop.js`), plus wherever a failed task shows in the UI
- **Priority:** medium
- **Type:** new feature (not a bug)

## What's wanted

When a task ends badly, a cheap or free model reviews what happened and tells the user:

1. **Why it failed**, in plain words (for example "the done checks were vague" or
   "the Builder never saw file X").
2. **How to prompt next time**: a few concrete suggestions, and maybe a rewritten prompt
   the user can copy or send with one click.

## Which model

- First choice: a local **Ollama** model (free, private).
- Fallback: **DeepSeek** (cheap) if Ollama isn't running or no local model is chosen.
- Make it a Settings option, and let the user turn it off. It should still go through `canSpend`
  like other paid calls.

## Leads (not checked yet)

- `runTask` in `loop.js` (around line 411) returns `"passed"`, `"paused"`, `"stuck"`, `"stopped"` or `"failed"`.
  The post-mortem would run on `"failed"` and probably `"stuck"`, but not on `"stopped"` (the user stopped it)
  or `"paused"` (out of budget).
- What to feed it: the original prompt, the task's done checks, the Reviewer's JSON verdicts from each round,
  and the Builder's last notes. Keep it short so a small local model can handle it.
- The project already has a Reviewer seat (`ROLE_HOW.reviewer`, line 55). This would be a separate
  "post-mortem" role, so the normal review stays the same.

## How it should show (user's answer, 2026-11-30)

- Show the review **as a chat**, like a normal question, not as a static panel.
- Add an **"Explain further"** button so the user can dig in.
- Let the user **pick the model** (for example a coding model) with the same model picker
  that normal chat questions use.
- Follow-up questions work like any other chat.

## Still open

- Should the first review run automatically, or only when the user clicks an "Explain this failure" button?
  A button is cheaper and more predictable.
