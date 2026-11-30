# Chat screen cleanup spec (v0.95)

From the `ux-designer`, 2026-11-10. Based on the code only; the app was not run and nothing was measured.
All colours are existing tokens. `tauri.conf.json` sets `minWidth: 800`, so the 480px layout only applies if that is lowered.

Covers four roadmap items: Clean up the chat window, Discuss / Combine button, speaking order, clearer "Show thinking".

## 1. Inventory

| Element today | Decision | Reason |
|---|---|---|
| `.answer-head`: brand dot, name, agent chip, kind chip | Keep | Identifies who answered |
| Chip "Roundtable · round N" | Shorten to "Round N" | Less width |
| Chip "Summary" | Rename "Combined answer" | Matches the new button |
| Chip "vN (reworked)" | Keep | |
| `details.thinking` | Restyle as a button (section 4) | Roadmap item |
| Stats text in `.answer-foot` | Keep | |
| Chips "Saved answer · $0", "Text only (…)", `.flag-note`, "Answered by … (backup)" | Keep | Rare and informative |
| "Re-ask" `.btn-text` | Move into ⋯ as "Ask again (fresh answer)" | Rare |
| Copy, Retry | Keep | |
| "Compare this" | Move into ⋯ | Rare |
| `.review-row` ("Review" + 3-button `.review-seg`) | Merge into one "Review" menu button in `.answer-actions` | Biggest repeated clutter |
| `.review-comment`, `.rework-box` | Keep, shown only when used | |
| `.cat-chip` | Keep; full opacity on the latest question, hover/focus on earlier ones | Same pattern as `.answer-actions` |
| `.rt-bar` (both buttons, folder link) | Remove | Replaced by the new button and dialog |
| `.to-label`, `.picker-btn`, `.persona-select` | Keep; raise `min-height` 28px to 32px | ux-spec says 32px targets |
| `.route-note` | Keep | |
| Paperclip, bookmark, help (`.box-btn`), `.send-btn`, `.composer-hint` | Keep | |
| `.composer-hint-line` | Show only when the chat has no messages | Reference text, not needed every turn |

## 2. Layouts

Sending-to row. The new button is `button.btn.discuss-btn` with `margin-left:auto`, last child of `.composer-to`.

```
Wide:
Sending to [Llama 3.2 3B v] [No agent v] → route…    [Discuss / Combine…]

Narrow (wraps; needs `.picker-btn{max-width:100%}`):
Sending to [Llama 3.2 3B v] [No agent v]
→ route…                                 [Discuss / Combine…]
```

Answer footer:

```
Wide:
1.2 s · 84 tokens · Free · Thinking not shared   [Copy][Retry][Review v][⋯]

Narrow (below 560px, `.answer-actions{margin-left:0;width:100%}`):
1.2 s · 84 tokens · Free · Thinking not shared
[Copy] [Retry] [Review v] [⋯]
```

- Review button text: "Review", or the chosen state with a check icon: "Accepted", "Rework asked", "Rejected".
- Review menu items (`menuitemradio`): "Accept", "Accept with rework", "Reject", "Clear review".
- ⋯ menu: "Compare this", "Ask again (fresh answer)" (cached answers only).

## 3. Discuss / Combine

**Decision:** the button replaces `.rt-bar` and opens one dialog, which replaces both `openDiscussDialog` and `openSummaryDialog`. Nothing calls an AI until the primary button is pressed.

Button: chat icon + "Discuss / Combine…", `aria-label="Discuss or combine the answers"`, `aria-haspopup="dialog"`, Chat mode only. When there are no answers or an answer is streaming, set `aria-disabled="true"`; clicking announces "Get an answer first, then you can discuss or combine."

Dialog title: "Discuss or combine answers". Fields in order:

1. **What to do**: `.segmented`, "Discuss" (default) | "Combine". Helper text:
   - Discuss: "Each AI reads your question and every answer so far, then replies. One at a time."
   - Combine: "One AI reads every answer and writes a single final answer."
   - With fewer than 2 answers, Combine is `aria-disabled`, with "Combine needs at least two answers."
2. **Who takes part, in speaking order** (Discuss only). One list; each row is: checkbox, name, kind chip, [Move up], [Move down].
   - Default order and ticks: the saved order, otherwise the AIs that already answered.
   - Below the list, a checkbox: "Random order each round" (off).
3. **Rounds** (Discuss only): stepper [−] 1 [+], range 1–5, default 1. Helper: "1 round is usually enough. More rounds take longer."
4. **Final answer**: a `select` labelled "Combine into one final answer with".
   - Discuss: first option "Don't combine" (default).
   - Combine: required; defaults to the first local model, otherwise the chat's model.
5. **Cost line** (`role="status"`, recalculated on every change). Use the first that applies:
   - "Cost: Free. Every AI picked runs on this PC."
   - "Estimated cost: about $0.04 for 6 turns. The real cost depends on how long the answers are."
   - If a plan model is included, append: "Claude (your plan) uses your plan: no extra charge, but it counts toward your limits."
   - If a price is missing: "Cost unknown for {name}. Set its price in Settings > Pricing."
   - Estimate (existing `estimateTokens`, `priceFor`): per turn, input = thread text so far + 300 tokens per earlier new turn; output = 300 tokens.
6. **Actions**, right-aligned: [Cancel], then the primary button "Start discussion" or "Combine answers".
   - Add an `actions` option to `infoDialog` so it doesn't also show "Close".
   - Validation message: "Pick at least two AIs, so they have someone to discuss with."
   - Bottom-left, only if `chat.discussionFile` exists: text button "Open discussions folder".

Remember with `set("discussionPrefs", { order, random, rounds })`.

## 4. Show thinking

- Keep `<details class="thinking">` (native, no JS). Style `summary` like `.btn`: `min-height:32px`, `--control-border` outline, `--text`, `list-style:none`, chevron icon rotated 90° when open, no transition.
- Two label spans switched by `details[open]`: "Show thinking (142 words)" and "Hide thinking".
- Closed by default. Sits under `.answer-head`, in chat answers and every discussion turn.
- In Chat, when `msg.thinking` is empty, add "Thinking not shared" to the footer stats line instead of a separate paragraph. (Compare and Blind columns keep the short "This model doesn't show its thinking." note from `thinkingPanel`.)

## 5. Keyboard and screen reader

- **Tab order in the composer:** model, agent, Discuss / Combine, paperclip, saved prompts, message, send.
- **Dialog:** focus starts on the "Discuss" segment. Esc cancels. Focus returns to the Discuss / Combine button.
- **Segmented control:** `role="group"` with `aria-pressed`, as existing.
- **Order list:** `<ol aria-label="Speaking order">`.
  - Buttons are 32px `.icon-btn` with `aria-label="Move {name} up"` / "…down".
  - First Up and last Down are `aria-disabled`.
  - After a move, keep focus on the same button and `announce("{name} is now 2 of 3")`.
  - Alt+Up / Alt+Down on a row does the same. No drag.
- **Stepper:** buttons "Fewer rounds" / "More rounds"; the value is an `<output aria-live="polite">` reading "2 rounds".
- **Review and ⋯:** `aria-haspopup="menu"` via the existing `openPopover`; arrow keys move, Esc closes. ⋯ has `aria-label="More actions"`. The Review button's name includes its state, e.g. "Review: Accepted".
- **Thinking:** native `summary` (Enter/Space, expanded state announced).
- **Everything:** `:focus-visible` uses `--focus`. No state is shown by colour alone: each has words or an icon.

## 6. Build order

1. `thinking.js` + CSS: the button-style summary; "Thinking not shared" in `answerFoot`.
2. Chip wording; hint line only in an empty chat; 32px pickers.
3. Footer: ⋯ menu, then the Review menu (reuse `saveReview`, `openRework`, `openReject`).
4. `discussion.js`: pure `orderForRound(ids, random, rng)` and `estimateDiscussionCost(...)`, with tests.
5. The new dialog (mode, list, stepper, cost line, prefs); `runDiscussion` uses `orderForRound`.
6. Add `.discuss-btn` to `composer.js` (export the dialog opener from `chatView.js`); delete `roundtableBar`, `refreshBar` and the `.rt-bar` CSS.
7. Narrow-width CSS; check both themes; update README and ROADMAP.
