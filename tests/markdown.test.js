// Markdown renderer tests. The XSS ("cross-site scripting") cases check that
// text from a model can never become a working HTML tag or script.
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderMarkdown, escapeHtml } from "../src/ui/markdown.js";

/** True if the HTML contains a real (unescaped) tag with this name. */
const hasTag = (html, tag) => new RegExp(`<${tag}[\\s>/]`, "i").test(html);

test("escapeHtml escapes all five special characters", () => {
  assert.equal(escapeHtml(`<a href="x">'&'</a>`), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
});

test("XSS: raw HTML tags are shown as text, never as tags", () => {
  const attacks = [
    "<script>alert(1)</script>",
    '<img src=x onerror="alert(1)">',
    "<iframe src=https://evil.example></iframe>",
    '<a href="javascript:alert(1)">click</a>',
    "<svg onload=alert(1)>",
    "**<b onmouseover=alert(1)>bold</b>**",
    "- <script>alert(1)</script>",
    "# <img src=x onerror=alert(1)>",
  ];
  for (const attack of attacks) {
    const html = renderMarkdown(attack);
    for (const tag of ["script", "img", "iframe", "svg", "b"]) assert.ok(!hasTag(html, tag), `${tag} leaked from: ${attack}`);
    assert.ok(!/<a\s[^>]*javascript:/i.test(html), `javascript link leaked from: ${attack}`);
    // No real tag may carry an event handler like onerror= or onload=.
    assert.ok(!/<[a-z][^>]*\son\w+\s*=/i.test(html), `event handler leaked from: ${attack}`);
  }
});

test("XSS: only http(s) links become links", () => {
  assert.ok(!renderMarkdown("[x](javascript:alert(1))").includes("<a"));
  assert.ok(!renderMarkdown("[x](data:text/html,<script>alert(1)</script>)").includes("<a"));
  assert.ok(!renderMarkdown("[x](vbscript:msgbox)").includes("<a"));
  assert.ok(!renderMarkdown("[x](//evil.example)").includes("<a"));
  const ok = renderMarkdown("[Ollama](https://ollama.com/download)");
  assert.equal(ok, '<p><a href="https://ollama.com/download" data-external="true" rel="noopener noreferrer">Ollama</a></p>');
});

test("XSS: a quote in a link can't break out of the href attribute", () => {
  const html = renderMarkdown('[x](https://a.example/" onclick="alert(1))');
  // The quote is escaped to &quot; so no new attribute can start.
  assert.ok(!/<a [^>]*onclick=/i.test(html));
  assert.ok(!/href="[^"]*"\s+onclick/i.test(html));
});

test("XSS: code blocks and inline code are escaped too", () => {
  const block = renderMarkdown("```html\n</code></pre><script>alert(1)</script>\n```");
  assert.ok(!hasTag(block, "script"));
  assert.ok(block.includes("&lt;/code&gt;&lt;/pre&gt;&lt;script&gt;"));
  assert.ok(!hasTag(renderMarkdown("`<script>alert(1)</script>`"), "script"));
  // A language name with odd characters is dropped, not inserted.
  assert.ok(!renderMarkdown('```" onclick="x\ncode\n```').includes("onclick=\""));
});

test("basic formatting", () => {
  assert.equal(renderMarkdown("Hello **world** and *you*"), "<p>Hello <strong>world</strong> and <em>you</em></p>");
  assert.equal(renderMarkdown("Use `ls -la` now"), "<p>Use <code>ls -la</code> now</p>");
  assert.equal(renderMarkdown("- a\n- b"), "<ul><li>a</li><li>b</li></ul>");
  assert.equal(renderMarkdown("1. a\n2. b"), "<ol><li>a</li><li>b</li></ol>");
  assert.equal(renderMarkdown("## Title"), "<h4>Title</h4>");
  assert.equal(renderMarkdown("one\ntwo\n\nthree"), "<p>one<br>two</p><p>three</p>");
  assert.equal(renderMarkdown("```js\nconst a = 1 < 2;\n```"), '<pre data-lang="js"><code>const a = 1 &lt; 2;</code></pre>');
});

test("formatting markers inside code are left alone", () => {
  assert.equal(renderMarkdown("`**not bold**`"), "<p><code>**not bold**</code></p>");
});

test("half-finished text while streaming doesn't break", () => {
  assert.equal(renderMarkdown("```py\nprint(1"), '<pre data-lang="py"><code>print(1</code></pre>');
  assert.equal(renderMarkdown("**unfinished"), "<p>**unfinished</p>");
  assert.equal(renderMarkdown(""), "");
  assert.equal(renderMarkdown(null), "");
});

import { setShowImages } from "../src/ui/markdown.js";

test("pictures: ![alt](https://...) and a bare picture address become images", () => {
  setShowImages(true);
  const a = renderMarkdown("Here: ![A red barn](https://example.com/barn.jpg)");
  assert.match(a, /<img class="chat-img" src="https:\/\/example\.com\/barn\.jpg" alt="A red barn"/);
  const b = renderMarkdown("https://example.com/photo.png?size=large");
  assert.match(b, /<img class="chat-img" src="https:\/\/example\.com\/photo\.png\?size=large"/);
  const c = renderMarkdown("![made by AI](data:image/png;base64,iVBORw0KGgo=)");
  assert.match(c, /<img class="chat-img" src="data:image\/png;base64,iVBORw0KGgo="/);
});

test("pictures: unsafe addresses never become images, and attributes can't be broken out of", () => {
  setShowImages(true);
  for (const attack of [
    "![x](javascript:alert(1))",
    "![x](data:image/svg+xml;base64,PHN2Zz4=)",
    "![x](data:text/html;base64,PHNjcmlwdD4=)",
    '![x" onerror="alert(1)](https://e.com/a.png)',
    '![x](https://e.com/a.png"onerror="alert(1))',
  ]) {
    const html = renderMarkdown(attack);
    assert.ok(!/<img[^>]*(javascript:|svg|text\/html)/i.test(html), `unsafe image from: ${attack}`);
    // Quotes are escaped (&quot;), so "onerror=" can only appear as harmless text inside a value.
    // A real break-out needs a literal quote followed by a new attribute.
    assert.ok(!/"\s*on\w+\s*=/i.test(html), `attribute break-out from: ${attack}`);
  }
});

test("pictures off (Settings > Privacy): shown as links instead", () => {
  setShowImages(false);
  const html = renderMarkdown("![A red barn](https://example.com/barn.jpg)");
  assert.ok(!/<img/.test(html));
  assert.match(html, /<a href="https:\/\/example\.com\/barn\.jpg"[^>]*>A red barn<\/a>/);
  setShowImages(true);
});
