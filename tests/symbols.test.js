import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSymbol } from "../src/lib/symbols.js";

test("each symbol maps to its action", () => {
  assert.deepEqual(parseSymbol("*"), { type: "repeat", rest: "" });
  assert.deepEqual(parseSymbol("# in 3 bullets"), { type: "summarize", rest: "in 3 bullets" });
  assert.deepEqual(parseSymbol("^ wrong date"), { type: "flag", rest: "wrong date" });
  assert.deepEqual(parseSymbol("≡ Use EPSG:4326"), { type: "pin", rest: "Use EPSG:4326" });
});

test("leading spaces are allowed", () => {
  assert.equal(parseSymbol("   #").type, "summarize");
});

test("normal text that happens to start with a symbol is left alone", () => {
  assert.deepEqual(parseSymbol("*bold* idea"), { type: "none", rest: "*bold* idea" });
  assert.deepEqual(parseSymbol("#hashtag"), { type: "none", rest: "#hashtag" });
  assert.equal(parseSymbol("^_^").type, "none");
});

test("plain messages, empty text and missing text", () => {
  assert.deepEqual(parseSymbol("What is a CRS?"), { type: "none", rest: "What is a CRS?" });
  assert.deepEqual(parseSymbol(""), { type: "none", rest: "" });
  assert.deepEqual(parseSymbol(undefined), { type: "none", rest: "" });
});
