import { test } from "node:test";
import assert from "node:assert/strict";

test("Home card widths: saved, then the old size menu, then defaults; drags snap to columns", async () => {
  const { spanOf, orderCards, spanFromWidth } = await import("../src/ui/todayView.js");
  assert.equal(spanOf("Your tasks", {}), 8);
  assert.equal(spanOf("Calendar", { homeSizes: { Calendar: "l" } }), 8); // carried over from the old menu
  assert.equal(spanOf("Calendar", { homeSpans: { Calendar: 20 } }), 12); // clamped
  assert.equal(spanOf("Calendar", { homeSpans: { Calendar: 1 } }), 3);
  assert.deepEqual(orderCards(["Calendar", "Your tasks", "Weekly review"], ["Weekly review"]), ["Weekly review", "Your tasks", "Calendar"]);
  // a 1200 px grid, 16 px gaps: one column is 85.3 px
  assert.equal(spanFromWidth(589, 1200), 6);
  assert.equal(spanFromWidth(50, 1200), 3);
  assert.equal(spanFromWidth(5000, 1200), 12);
});
