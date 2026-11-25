// text.js – brain notes on disk vs. in the app.
//
// Notepad saves files with Windows line endings (CRLF) and sometimes a
// "byte order mark" (BOM, an invisible U+FEFF at the very start). Inside the
// app text uses plain "\n". These two helpers convert both ways, so a note
// edited in Notepad and in the app keeps the same text and the same style.

const BOM = "﻿";

/** Text as read from disk -> { text with "\n", bom: did it start with a BOM? } */
export function fromDisk(raw) {
  const s = String(raw ?? "");
  const bom = s.startsWith(BOM);
  return { text: (bom ? s.slice(1) : s).replace(/\r\n?/g, "\n"), bom };
}

/** App text -> what is written to disk: CRLF line endings, and the BOM back if the file had one. */
export function toDisk(text, bom = false) {
  const crlf = String(text ?? "").replace(/\r\n?/g, "\n").replace(/\n/g, "\r\n");
  return (bom ? BOM : "") + crlf;
}
