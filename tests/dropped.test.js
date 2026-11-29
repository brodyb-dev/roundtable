import { test } from "node:test";
import assert from "node:assert/strict";
import { planDrop, dropNote } from "../src/lib/workspace/dropped.js";

test("planDrop: text stays text, PDF/Word get a text copy, the rest is saved as it is", () => {
  const plan = planDrop([{ name: "notes.md", size: 10 }, { name: "Resume.pdf", size: 1000 }, { name: "photo.png", size: 5000 }, { name: "data.xlsx", size: 99 }]);
  assert.deepEqual(plan.map((p) => [p.path, p.how, p.textPath]), [["notes.md", "text", undefined], ["Resume.pdf", "document", "Resume.pdf.txt"], ["photo.png", "bytes", undefined], ["data.xlsx", "bytes", undefined]]);
});

test("planDrop: names already there (any case) are flagged; bad names and huge files are refused", () => {
  const plan = planDrop([{ name: "README.md", size: 1 }, { name: "cv.docx", size: 1 }, { name: ".env", size: 1 }, { name: "big.zip", size: 30 * 1024 * 1024 }], ["readme.md", "cv.docx.txt"]);
  assert.deepEqual(plan[0].replaces, ["README.md"]);
  assert.deepEqual(plan[1].replaces, ["cv.docx.txt"]);
  assert.match(plan[2].problem, /can't use/);
  assert.match(plan[3].problem, /over 25 MB/);
});

test("dropNote lists what was added", () => {
  assert.equal(dropNote([]), "");
  assert.equal(dropNote([{ path: "a.pdf", textPath: "a.pdf.txt" }, { path: "b.png" }]), "You added 2 files to the project: a.pdf (+ a.pdf.txt with its text), b.png.");
});

test("planDrop: two files with the same name in one drop: only the first is added", () => {
  const plan = planDrop([{ name: "a.txt", size: 1 }, { name: "A.txt", size: 2 }]);
  assert.equal(plan[0].problem, undefined);
  assert.match(plan[1].problem, /same name/);
  assert.deepEqual(plan.map((p) => p.index), [0, 1]);
});
