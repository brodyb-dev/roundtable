// CSV tests: quoting, formula-injection guard, dates, and the usage export.
import { test } from "node:test";
import assert from "node:assert/strict";
import { csvField, toCsv, isoDate } from "../src/lib/csv.js";
import { usageToCsv, reviewLookup, usageCsvFileName, USAGE_CSV_HEADER } from "../src/lib/usageExport.js";

test("csvField: plain text and numbers pass through; empty values become empty fields", () => {
  assert.equal(csvField("Coding"), "Coding");
  assert.equal(csvField(42), "42");
  assert.equal(csvField(0), "0");
  assert.equal(csvField(-5), "-5"); // a real number is not a formula
  assert.equal(csvField(null), "");
  assert.equal(csvField(undefined), "");
  assert.equal(csvField(NaN), "");
  assert.equal(csvField(""), "");
});

test("csvField: commas, quotes and line breaks are wrapped in quotes", () => {
  assert.equal(csvField("Math & Money, mostly"), '"Math & Money, mostly"');
  assert.equal(csvField('He said "hi"'), '"He said ""hi"""');
  assert.equal(csvField("line one\nline two"), '"line one\nline two"');
  assert.equal(csvField("a\r\nb"), '"a\r\nb"');
});

test("csvField: text that a spreadsheet would run as a formula gets a single quote in front", () => {
  assert.equal(csvField("=SUM(A1:A9)"), "'=SUM(A1:A9)");
  assert.equal(csvField("+1"), "'+1");
  assert.equal(csvField("-1"), "'-1"); // text, not a number
  assert.equal(csvField("@cmd"), "'@cmd");
  assert.equal(csvField("\t=1"), "'\t=1");
  // Guarded AND quoted when it also has a comma or a quote.
  assert.equal(csvField('=HYPERLINK("http://x","click")'), `"'=HYPERLINK(""http://x"",""click"")"`);
  // A sign in the middle is fine.
  assert.equal(csvField("gpt-5-mini"), "gpt-5-mini");
  assert.equal(csvField("a=b"), "a=b");
});

test("toCsv: one header row, one line per row, CRLF line ends", () => {
  assert.equal(toCsv(["A", "B"], [[1, "x,y"], ["=2", null]]), 'A,B\r\n1,"x,y"\r\n\'=2,\r\n');
  assert.equal(toCsv(["A", "B"], []), "A,B\r\n"); // no rows: just the header
});

test("isoDate: ISO text in UTC, or empty for something that isn't a date", () => {
  assert.equal(isoDate("2026-11-10T14:32:00Z"), "2026-11-10T14:32:00.000Z");
  assert.equal(isoDate(new Date(Date.UTC(2026, 0, 2, 3, 4, 5))), "2026-01-02T03:04:05.000Z");
  assert.equal(isoDate("not a date"), "");
  assert.equal(isoDate(undefined), "");
});

const events = [
  { at: "2026-11-01T10:00:00.000Z", modelId: "claude-opus-5-5", servedBy: "claude-sonnet-5-5", inTok: 10, outTok: 20, costUsd: 0.0123, kind: "chat", qid: "q1", category: "Math & Money" },
  { at: "2026-11-02T10:00:00.000Z", modelId: "ollama:qwen3:8b", servedBy: "ollama:qwen3:8b", inTok: 5, outTok: 7, costUsd: 0, kind: "compare", qid: "q2" },
  { at: "2026-11-03T10:00:00.000Z", modelId: "deepseek-chat", servedBy: "deepseek-chat", inTok: 1, outTok: 1, costUsd: 0.0000001, estimated: true, cached: true, kind: "chat", qid: "q3", category: "Coding" },
];
const chats = [
  {
    id: "c1",
    messages: [
      { role: "user", content: "hi" },
      { role: "assistant", qid: "q1", modelId: "claude-opus-5-5", servedBy: "claude-sonnet-5-5", review: "rework" },
      { role: "assistant", qid: "q3", modelId: "deepseek-chat" }, // not reviewed
    ],
  },
  { id: "c2" }, // a chat with no messages loaded must not break anything
];

test("reviewLookup: links question id + model to the review", () => {
  const lookup = reviewLookup(chats);
  assert.equal(lookup.size, 1);
  assert.equal(lookup.get("q1|claude-sonnet-5-5"), "rework");
});

test("usageToCsv: one line per record with date, model, type, tokens, cost and review", () => {
  const labelOf = (id) => (id === "claude-sonnet-5-5" ? "Claude Sonnet, 5.5" : id);
  const lines = usageToCsv(events, chats, labelOf).trimEnd().split("\r\n");
  assert.equal(lines.length, 4); // header + 3 records
  assert.equal(lines[0], USAGE_CSV_HEADER.join(","));
  // The model that really answered (servedBy) is used; its label has a comma, so it's quoted.
  assert.equal(lines[1], '2026-11-01T10:00:00.000Z,"Claude Sonnet, 5.5",claude-sonnet-5-5,Math & Money,Chat,10,20,0.012300,No,No,Accept w/ rework');
  assert.equal(lines[2], "2026-11-02T10:00:00.000Z,ollama:qwen3:8b,ollama:qwen3:8b,,Compare,5,7,0,No,No,");
  // A tiny cost is written in plain digits, never as "1e-7".
  assert.equal(lines[3], "2026-11-03T10:00:00.000Z,deepseek-chat,deepseek-chat,Coding,Chat,1,1,0.000000,Yes,Yes,");
});

test("usageToCsv: odd records don't break the file", () => {
  const odd = [{ at: "nonsense", modelId: "=cmd|' /C calc'!A0", kind: "mystery" }, {}];
  const lines = usageToCsv(odd).trimEnd().split("\r\n");
  assert.equal(lines.length, 3);
  assert.equal(lines[1], ",'=cmd|' /C calc'!A0,'=cmd|' /C calc'!A0,,mystery,0,0,0,No,No,");
  assert.equal(lines[2], ",,,,,0,0,0,No,No,");
  // No usage at all: only the header (the page shows a message instead of saving this).
  assert.equal(usageToCsv([]), `${USAGE_CSV_HEADER.join(",")}\r\n`);
});

test("usageCsvFileName: date and time in the name, .csv ending", () => {
  assert.equal(usageCsvFileName(new Date(2026, 10, 9, 8, 7, 6)), "roundtable-usage-2026-11-09-080706.csv");
});
