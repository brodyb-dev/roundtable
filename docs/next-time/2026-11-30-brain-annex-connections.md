# Brain annex: Builder isn't linked to the main hub

- **Found:** 2026-11-30
- **Where:** Brain annex, top right of a project's Team view (`src/ui/brainAnnex.js`, beams in `src/ui/synapseBeams.js`)
- **Priority:** medium

## What's wrong

The user likes the annex. But the Builder's lines only go to the 3 notes at the top,
not to the main hub (the Core). That makes the brain look split in two, as if the
Builder works from a separate brain. Every seat should visibly connect to the main hub.

## How to see it

1. Open a project and go to the Team view.
2. Run a task and watch the Builder's lines in the Brain annex.

## Leads (not checked yet)

- The annex shows the notes a project's seats are "likely to use" (project folder, assets, sources, map,
  corrections, learnings, agent rules). Check whether the Builder's list leaves out the Core (`map.md`).
- Beams fire from the `brain-beam` event (sent by `seatBrain.js`). The Builder may only send beams for the
  notes it actually read, so the hub never lights up for it. If so, think about drawing a lasting link from
  every seat to the hub, with beams firing on top of that.
- Check the other seats as well, in case they have the same gap.

## Ideas for a fix

- Every seat always has a faint line to the hub, and beams show what it's actively reading.
