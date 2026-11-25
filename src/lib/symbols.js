// symbols.js – EXPERIMENT (off by default): one-character shortcuts typed at
// the start of a message.
//
//   *        repeat the last question
//   # text   summarize this chat (text is optional extra instructions)
//   ^ text   flag a message
//   ≡ text   pin a key insight to the Brain (learnings.md)
//
// The symbol must be followed by a space or be the whole message. That way
// normal text like "*bold*" or "#hashtag" is left alone.

const SYMBOLS = {
  "*": "repeat",
  "#": "summarize",
  "^": "flag",
  "≡": "pin",
};

/**
 * @param {string} text  what the user typed
 * @returns {{type: "repeat"|"summarize"|"flag"|"pin"|"none", rest: string}}
 * @example parseSymbol("≡ Use EPSG:4326") -> { type: "pin", rest: "Use EPSG:4326" }
 */
export function parseSymbol(text) {
  const trimmed = (text ?? "").trimStart();
  const first = trimmed.charAt(0);
  const type = SYMBOLS[first];
  const after = trimmed.slice(1);
  // /^\s/ tests "does it start with whitespace?"
  if (type && (after === "" || /^\s/.test(after))) {
    return { type, rest: after.trim() };
  }
  return { type: "none", rest: text ?? "" };
}
