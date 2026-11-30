# Office people walk backwards and sideways

- **Found:** 2026-11-30
- **Where:** Office view, walking animation for the sheriff and the other people (`src/ui/officeView.js`)
- **Priority:** medium

## What's wrong

When people walk around the office, the head keeps pointing at the user (the camera)
instead of the way they're going. They look like they're walking backwards or sideways.
It should look like they're walking forward, in the direction they're moving.

## How to see it

1. Open a project's Office view.
2. Watch the sheriff or anyone else walk to a desk, the tray, or the break room.

## Leads (not checked yet)

- `person()` (around line 193) draws only 3 facings: `"l"` (toward the viewer),
  `"r"` (turned a quarter, +x), and `"b"` (back). Walking in the other directions has no pose of its own.
- Workers choose a facing around line 736: `a.face = ... (mx > 0 ? "r" : "b") : my > 0 ? "l" : "b"`.
  Moving -x and moving -y both turn into `"b"`, so two different directions share one pose.
- The guest uses a separate rule around line 764. It only sets `"r"` or `"l"`. Walking -x or -y
  keeps whichever facing came before, so a guest can slide backwards.
- The leg swing (`step`, line 207) may not follow the facing either. Check it while fixing this.

## Ideas for a fix

- Add a 4th facing (a left/away quarter turn, the mirror of `"r"`) so each direction of travel has its own pose.
- Use the same facing rule for workers and guests (one helper function).
