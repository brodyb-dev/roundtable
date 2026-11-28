import { test } from "node:test";
import assert from "node:assert/strict";
import { versionToAnnounce } from "../src/ui/whatsNew.js";

test("What's new shows once after an update, never on a first run", () => {
  assert.equal(versionToAnnounce("0.99.12", "0.99.11", true), "0.99.12");
  assert.equal(versionToAnnounce("0.99.12", null, true), "0.99.12"); // updated from a version before this existed
  assert.equal(versionToAnnounce("0.99.12", "0.99.12", true), null);
  assert.equal(versionToAnnounce("0.99.12", null, false), null); // first-run setup
  assert.equal(versionToAnnounce("9.9.9", "0.99.12", true), null); // no notes for that version
});
