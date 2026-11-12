// Tests for the features ported from AI Hub v0.2: theme, notes, saved prompts, history search.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveTheme, zoomFor } from "../src/lib/theme.js";
import { addNote, updateNote, removeById, addPrompt, searchNotes, MAX_PROMPTS } from "../src/lib/notes.js";
import { chatToText, matchExcerpt } from "../src/lib/chats.js";

test("resolveTheme: explicit choice wins, 'system' follows the computer", () => {
  assert.equal(resolveTheme("light", false), "light");
  assert.equal(resolveTheme("dark", true), "dark");
  assert.equal(resolveTheme("system", true), "light");
  assert.equal(resolveTheme("system", false), "dark");
  assert.equal(resolveTheme(undefined, false), "dark");
});

test("zoomFor: known sizes, unknown falls back to normal", () => {
  assert.equal(zoomFor("large"), 1.15);
  assert.equal(zoomFor("nope"), 1);
});

test("notes: add, edit, blank edit deletes, remove, search", () => {
  let notes = addNote([], "  Claude is good at emails ");
  notes = addNote(notes, "   "); // ignored
  assert.equal(notes.length, 1);
  assert.equal(notes[0].text, "Claude is good at emails");
  const id = notes[0].id;
  notes = updateNote(notes, id, "Claude rewrites emails well");
  assert.equal(notes[0].text, "Claude rewrites emails well");
  assert.equal(searchNotes(notes, "EMAILS").length, 1);
  assert.equal(searchNotes(notes, "math").length, 0);
  assert.equal(updateNote(notes, id, "").length, 0);
  assert.equal(removeById(notes, id).length, 0);
});

test("addPrompt: newest first, no blanks or repeats, capped", () => {
  let prompts = addPrompt([], "Summarize this");
  prompts = addPrompt(prompts, "Summarize this");
  prompts = addPrompt(prompts, "");
  assert.equal(prompts.length, 1);
  for (let i = 0; i < MAX_PROMPTS + 5; i++) prompts = addPrompt(prompts, `q${i}`);
  assert.equal(prompts.length, MAX_PROMPTS);
  assert.equal(prompts[0].text, `q${MAX_PROMPTS + 4}`);
});

test("matchExcerpt finds text inside answers, with context", () => {
  const messages = [
    { role: "user", content: "hello" },
    { role: "assistant", content: "The capital of France is Paris, a city on the Seine." },
  ];
  assert.match(matchExcerpt(messages, "paris", 10), /Paris/);
  assert.ok(matchExcerpt(messages, "paris", 10).startsWith("…"));
  assert.equal(matchExcerpt(messages, "berlin"), null);
  assert.equal(matchExcerpt(messages, "  "), null);
});

test("chatToText uses Windows line endings and skips failed answers", () => {
  const chat = {
    title: "Test",
    messages: [
      { role: "user", content: "Hi" },
      { role: "assistant", content: "oops", error: true },
      { role: "assistant", content: "Hello!", modelId: "m1" },
    ],
  };
  const text = chatToText(chat, (id) => `Bot ${id}`);
  assert.ok(text.includes("You:\r\nHi"));
  assert.ok(text.includes("Bot m1:\r\nHello!"));
  assert.ok(!text.includes("oops"));
});

// WCAG contrast of the light theme's text colors on its backgrounds.
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test("light theme text colors pass WCAG AA (4.5:1) on every background", () => {
  const css = readFileSync(new URL("../src/styles/tokens.css", import.meta.url), "utf8");
  const block = css.slice(css.indexOf(':root[data-theme="light"]'));
  const token = (name) => block.match(new RegExp(`--${name}: (#[0-9a-f]{6})`))[1];
  for (const fg of ["text", "muted", "faint", "accent", "danger"]) {
    for (const bg of ["bg", "surface", "raised"]) {
      const ratio = contrast(token(fg), token(bg));
      assert.ok(ratio >= 4.5, `--${fg} on --${bg} is ${ratio.toFixed(2)}:1`);
    }
  }
  assert.ok(contrast(token("bg"), token("accent")) >= 4.5, "text on accent buttons");
  assert.ok(contrast(token("control-border"), token("surface")) >= 3, "control borders");
});
