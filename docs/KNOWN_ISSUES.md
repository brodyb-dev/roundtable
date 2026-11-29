# Known issues and how they were found

Problems found while testing Projects with real AI models (owner's trip project and a
"Token test" project, 2026-11-28). Each entry: what failed, why, and status.

## Why "create hello.txt and a README" failed

| # | What happened | Why | Status |
|---|---|---|---|
| 1 | The task was given to the Reviewer seat; it failed 3 rounds. | The Lead's plan put a Reviewer as the doer. Reviewers can't change files, so the answer was saved as a note and hello.txt never appeared. | Fixed: Reviewers never do tasks (plan reader and Plan tab). |
| 2 | The Builder asked "please share the note" instead of working; 3 failed rounds. | A token-saving cap kept the project's earlier note out of the Builder's view. | Fixed: the project's notes, plan and README always reach the AI. |
| 3 | A Researcher task failed every round ("I can't edit files"). | The checks asked for files to be saved, but Researchers can't write files. | Fixed: a Researcher's result is saved to notes/task-N.md for it. |
| 4 | Failed rounds repeat blindly, paying each time, when a seat simply can't do the task. | The Reviewer only says pass or fail; nothing notices "this seat can't do this". | Fixed: after a failed round where the seat changed no files and only asked for something (to see a file, "I can't...") or gave no answer, the task stops and waits on the person (no more paid rounds). The message quotes what the seat said and says what to do: add the missing file or note, or Plan again, then Continue (which starts fresh rounds). A long, useful answer that ends with a question doesn't stop, and neither does a "can't" hedge inside a real answer. Two limits: a Builder round that only runs a command and writes no words also stops as needs-you, unless the command added, removed or resized a file; and for a subscription app in agent mode (it edits files itself), only files that appear, disappear or change size count as changed. |
| 5 | The Lead's summary named the losing Builder's folder after a comparison. | The summary read the last result saved (the second Builder). | Fixed: the winner's result is what later tasks and the summary read. |

## Other things found in the same tests

| # | What happened | Why | Status |
|---|---|---|---|
| 6 | The Reviewer failed research as "stale". | No seat knew today's date. | Fixed: every prompt has today's date. |
| 7 | Prices and sources couldn't be "verified". | No seat can browse the web. | Fixed: labeled estimates pass; live prices and bookings go to the person. An MCP web-search tool server would let the Researcher look things up. |
| 8 | A second message replaced the whole goal. | The goal was overwritten, not added to. | Fixed. |
| 9 | A one-file goal got a 3-task plan. | The Lead added unrequested work (a README). | Fixed: "as few tasks as the goal needs". |
| 10 | DeepSeek V4 Pro wrote 5,000–13,000 output tokens per research call. | A thinking model plus long answers. | Eased: helpers are asked for about 500 words. Prefer a fast model for the Researcher seat. |
| 11 | A new request was refused while the table waited on the person's task. | The "waiting" state blocked new plans. | Fixed: it offers a new plan. |
| 12 | Trip planning through the whole team cost about $0.30 and got stuck. | A team is overkill for life tasks. | Fixed: Simple mode (one AI, one call, remembers the conversation), default for life projects. |
| 13 | Each Researcher answer was sent twice in later prompts (about 1/3 of the input in a 3-task research run). | The answer was saved as a note, which every prompt shows, and it was also repeated as "what the team did before" (the Reviewer and the done check got it twice too). | Fixed 2026-11-29: prompts point to the note instead ("saved in notes/..., shown below"). Guarded by tests/token-audit.test.js. |
| 14 | The Reviewer failed "Define the test runs in README.md" 6 times (6 paid calls) while the Builder kept saying the file was there. | README.md was 27 KB, over the Reviewer's 24,000-character file budget, and a file over the budget was skipped completely, so the Reviewer only saw the file name. | Fixed 2026-11-29 (d5d6d31): a named file that's too big is shortened to fit, with a note not to replace the whole file. Checked live: the same task passed in round 1 (DeepSeek Flash Reviewer, 5,331 tokens in, $0.0028). |

## Where to look when something goes wrong
- **Error log:** Settings > About > Open the log folder (logs/roundtable.log in Roundtable's data folder). Keys and tokens are blanked out.
- **A project's full record:** Documents\Round Table Projects\<project>\.roundtable\project.json (plan, every message, costs).
- **Per-call tokens and costs:** the Usage page.
