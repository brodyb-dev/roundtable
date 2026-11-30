// urls.js – which links Roundtable will open in the user's browser.
// The same rules are checked again in Rust (src-tauri/src/lib.rs,
// `is_safe_external_url`), so keep the two in step.
//
// Allowed: http:// or https:// (any letter case) followed by a host, and none
// of these anywhere: spaces or other whitespace, quotes, commas, ^ | < > `,
// or control characters. "&" is allowed only after the "?", where it joins
// search settings ("?q=maps&page=2"); the link goes straight to the browser,
// never through a command prompt, so there it's just a letter.

// NEW CONCEPT – a "character class" in a regular expression: [\s"'`,^|<>]
// matches any ONE of the characters inside the brackets. \u0000-\u001f and
// \u007f are the invisible control characters.
const FORBIDDEN = /[\s"'`,^|<>\u0000-\u001f\u007f]/;

/** True if `url` is a plain web link that's safe to hand to the operating system. */
export function isSafeExternalUrl(url) {
  if (typeof url !== "string" || url.length > 2048) return false;
  const match = /^(https?):\/\/([^/?#]+)/i.exec(url);
  if (!match) return false;
  const host = match[2];
  if (!host || host.startsWith(".") || host.includes("@")) return false;
  // Before the "?" (the address itself), "&" isn't allowed either.
  if (url.split("?")[0].includes("&")) return false;
  return !FORBIDDEN.test(url);
}
