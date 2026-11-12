// files.js – rules for files you add to a message (paperclip, drag-and-drop, paste).
//
// Two kinds are allowed:
//   - Text files (.txt, .md, .csv, and plain-text code and data files such as
//     .json, .py or .html): shown as a file card above the box and under your
//     message. Their text is added to what the AI receives (every AI can read
//     text). Saved on the message as files: [{ name, text }].
//   - Documents (.pdf, .docx): their text is pulled out in the app (see
//     documents.js) and then treated exactly like a text file card.
//   - Pictures (.png, .jpg, .jpeg, .gif, .webp): shown as thumbnails above the
//     box and sent to AIs that can see pictures.
// Everything here is a "pure" function (no screen, no files read), so it's tested.
//
// Never SVG: an SVG picture is really a little program (it can hold scripts),
// so it isn't safe to show inside the app.

// Every file type here is plain text inside, so it can be read with no extra
// library. Grouped only to make the list easy to scan.
// Left out on purpose: ".env" (it usually holds passwords and keys) and ".svg" (see above).
export const TEXT_EXTENSIONS = [
  // notes and documents
  ".txt", ".md", ".markdown", ".rst", ".tex", ".log",
  // data
  ".csv", ".tsv", ".json", ".jsonl", ".geojson", ".xml", ".yaml", ".yml", ".toml", ".ini", ".cfg", ".sql",
  // web pages
  ".html", ".htm", ".css",
  // code
  ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".py", ".java", ".r", ".c", ".h", ".cpp", ".cs", ".go", ".rs", ".rb", ".php", ".kt", ".swift",
  // scripts
  ".sh", ".bat", ".ps1",
];

/**
 * Documents people will try that Roundtable can't read yet. Pulling the text
 * out of these needs an extra library, so they get their own clear message.
 * File ending -> the name people know it by.
 */
export const NOT_YET_TYPES = {
  ".doc": "Old Word (.doc)",
  ".rtf": "Word",
  ".odt": "Word",
  ".xls": "Excel",
  ".xlsx": "Excel",
  ".ppt": "PowerPoint",
  ".pptx": "PowerPoint",
};

/**
 * Documents whose text Roundtable pulls out itself (documents.js), then sends
 * like a text file. File ending -> the name people know it by.
 */
export const DOCUMENT_TYPES = { ".pdf": "PDF", ".docx": "Word" };
export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024; // 25 MB per PDF or Word file (checked before opening it)

/** The short list of working file types, for messages and tooltips (the full list is too long to read). */
export const WORKS_TEXT =
  "Text files (.txt, .md, .csv), PDF and Word (.docx) files, and pictures (.png, .jpg, .gif, .webp) work, and so do code and data files such as .json, .py and .html.";
/** Kept for older code: the text file types. */
export const ALLOWED_EXTENSIONS = TEXT_EXTENSIONS;
export const MAX_FILE_BYTES = 200 * 1024; // 200 KB of text per file
export const MAX_TEXT_FILES = 4; // text files per message
export const MAX_TEXT_TOTAL_BYTES = 500 * 1024; // all text files of one message together (keeps chats within what AIs can read)

/** Picture types we accept, by file ending, with their "media type" (MIME type). */
export const IMAGE_TYPES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};
const IMAGE_MEDIA_TYPES = new Set(Object.values(IMAGE_TYPES));

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB, checked before the picture is shrunk
export const MAX_IMAGES = 4; // per message
export const MAX_IMAGE_SIDE = 1568; // px: the longest side after shrinking (Claude's recommended size)
export const JPEG_QUALITY = 0.85; // 0–1: good-looking photos at a fraction of the size
export const MAX_PIXELS = 40_000_000; // 40 megapixels: bigger pictures are refused before decoding (memory)
export const MAX_SAVED_PNG_BYTES = 3.5 * 1024 * 1024; // a shrunk PNG bigger than this is saved as JPEG instead

/** The file ending in lower case, dot included: "Notes.TXT" -> ".txt". "" if there is none. */
export function extensionOf(name) {
  const lower = (name ?? "").toLowerCase();
  const dot = lower.lastIndexOf(".");
  return dot >= 0 ? lower.slice(dot) : "";
}

/** Is this a plain-text file type we accept? Goes by the file ending only. */
export function isTextFileName(name) {
  return TEXT_EXTENSIONS.includes(extensionOf(name));
}

/** The value for a file picker's `accept` attribute: every ending we take, comma-separated. */
export const ACCEPT_ATTRIBUTE = [...TEXT_EXTENSIONS, ...Object.keys(DOCUMENT_TYPES), ...Object.keys(IMAGE_TYPES)].join(",");

/**
 * Does this text look like it came from a file that isn't really text
 * (for example a video that happens to be named ".ts")? Real text files
 * never contain the "NUL" character (code 0); other kinds of file almost always do.
 */
export function looksBinary(text) {
  return (text ?? "").includes("\u0000");
}

/** What to do with a file: paste its text, attach it as a picture, or refuse it. */
export function fileKind(file) {
  const name = (file?.name ?? "").toLowerCase();
  const type = (file?.type ?? "").toLowerCase();
  if (name.endsWith(".svg") || type.includes("svg")) return "unsupported";
  if (isTextFileName(name)) return "text";
  if (DOCUMENT_TYPES[extensionOf(name)]) return "document";
  if (Object.keys(IMAGE_TYPES).some((ext) => name.endsWith(ext))) return "image";
  // A picture pasted from the clipboard may have no useful name, only a type.
  if (IMAGE_MEDIA_TYPES.has(type)) return "image";
  return "unsupported";
}

/** "2.4 MB", "180 KB" or "1 KB" for messages and file cards. */
export function sizeText(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round((bytes ?? 0) / 1024))} KB`;
}

/**
 * Check one file before reading it.
 * @param {{name: string, size: number, type?: string}} file
 * @returns {{ok: true, kind: "text"|"image"} | {ok: false, message: string}}
 */
export function checkDroppedFile(file) {
  const kind = fileKind(file);
  const name = file?.name || "That file";
  if (kind === "unsupported") {
    const isSvg = /\.svg$/i.test(file?.name ?? "") || /svg/i.test(file?.type ?? "");
    if (isSvg) return { ok: false, message: `${name}: SVG pictures can't be added, because they can hold hidden code. Save it as a PNG or JPG first.` };
    // PDF, Word and similar: say plainly that it's "not yet", and what to do meanwhile.
    const notYet = NOT_YET_TYPES[extensionOf(file?.name)];
    if (notYet) {
      return {
        ok: false,
        message: `${name} can't be added: ${notYet} files aren't supported yet. For now, copy the text out of it and paste it into the message box. ${WORKS_TEXT}`,
      };
    }
    return { ok: false, message: `${name} can't be added. ${WORKS_TEXT}` };
  }
  if (kind === "text" && file.size > MAX_FILE_BYTES) {
    return { ok: false, message: `${name} is too big (${sizeText(file.size)}). Text files up to 200 KB work. Try pasting just the part you need.` };
  }
  if (kind === "document" && file.size > MAX_DOCUMENT_BYTES) {
    return { ok: false, message: `${name} is too big (${sizeText(file.size)}). PDF and Word files up to 25 MB work. Try saving just the pages you need.` };
  }
  if (kind === "image" && file.size > MAX_IMAGE_BYTES) {
    return { ok: false, message: `${name} is too big (${sizeText(file.size)}). Pictures up to 10 MB work. Try a screenshot or a smaller copy.` };
  }
  return { ok: true, kind };
}

/**
 * Check several files at once (a multi-pick, a drop or a paste), including the
 * per-message rules: at most 4 pictures, and at most 4 text files of 500 KB together.
 * @param {object[]} files
 * @param {number} [picturesAlready=0]  pictures already waiting in the message box
 * @param {{count: number, bytes: number}} [textAlready]  text files already waiting, and their total size
 * @returns {{texts: object[], images: object[], messages: string[]}}  files to use, and why any were left out
 */
export function sortFiles(files, picturesAlready = 0, textAlready = { count: 0, bytes: 0 }) {
  const texts = [];
  const images = [];
  const messages = [];
  const skipped = []; // pictures over the limit
  const skippedText = []; // text files over the limit
  let textBytes = textAlready.bytes;
  for (const file of files ?? []) {
    const check = checkDroppedFile(file);
    if (!check.ok) messages.push(check.message);
    else if (check.kind === "text" || check.kind === "document") {
      const tooMany = textAlready.count + texts.length >= MAX_TEXT_FILES;
      // A document's size on disk says little about its text, so its text is checked after reading (documentTextCheck).
      const size = check.kind === "document" ? 0 : file.size;
      if (tooMany || textBytes + size > MAX_TEXT_TOTAL_BYTES) skippedText.push(file.name || "a file");
      else {
        texts.push(file);
        textBytes += size;
      }
    } else if (picturesAlready + images.length >= MAX_IMAGES) skipped.push(file.name || "a picture");
    else images.push(file);
  }
  if (skipped.length) {
    messages.push(`You can add up to ${MAX_IMAGES} pictures per message, so ${skipped.join(", ")} ${skipped.length === 1 ? "wasn't" : "weren't"} added.`);
  }
  if (skippedText.length) {
    messages.push(
      `You can add up to ${MAX_TEXT_FILES} text files per message (500 KB together), so ${skippedText.join(", ")} ${skippedText.length === 1 ? "wasn't" : "weren't"} added. Send it in another message.`,
    );
  }
  return { texts, images, messages };
}

/**
 * After a PDF or Word file's text is pulled out: is it usable, and does it fit?
 * @param {{name: string, text: string, pages?: number, kind: "PDF"|"Word"}} doc
 * @param {number} bytesAlready  bytes of text files already waiting in the message box
 * @returns {{ok: true, summary: string} | {ok: false, message: string}}
 *          summary: "12 pages · 3,400 words · about 4,500 tokens"
 */
export function documentTextCheck({ name, text, pages, kind }, bytesAlready = 0) {
  const clean = (text ?? "").trim();
  if (!clean) {
    return kind === "PDF"
      ? { ok: false, message: `${name} has no text to read: this PDF is pictures only (for example a scan). Take a screenshot of the page and attach it as a picture instead.` }
      : { ok: false, message: `${name} has no text in it.` };
  }
  const bytes = new TextEncoder().encode(clean).length;
  if (bytesAlready + bytes > MAX_TEXT_TOTAL_BYTES) {
    return {
      ok: false,
      message: `${name} has too much text (${sizeText(bytes)}); a message can carry up to 500 KB of text. Copy just the part you need into the message box, or split the file.`,
    };
  }
  const words = clean.split(/\s+/).length;
  const tokens = Math.ceil(clean.length / 4); // same rough rule as pricing.js estimateTokens
  const parts = [];
  if (pages) parts.push(`${pages} ${pages === 1 ? "page" : "pages"}`);
  parts.push(`${words.toLocaleString("en-US")} ${words === 1 ? "word" : "words"}`, `about ${tokens.toLocaleString("en-US")} ${tokens === 1 ? "token" : "tokens"}`);
  return { ok: true, summary: parts.join(" · ") };
}

/** How a text file's text is written for the AI (and in exports). */
export function fileBlock(name, text) {
  return `--- ${name} ---\n${text.trimEnd()}\n--- end of ${name} ---`;
}

/** Every file block of a message, one after another (empty text if none). */
export function filesBlock(files) {
  return (files ?? []).map((f) => fileBlock(f.name || "file", f.text ?? "")).join("\n\n");
}

/** "[file: notes.md] [file: data.csv]" – the short form, for lists (Usage > Your questions). */
export function fileNote(files) {
  return (files ?? []).map((f) => `[file: ${f.name || "file"}]`).join(" ");
}

/**
 * Messages ready for an AI: the text of attached files goes in front of the
 * question (a long document first, then the question, tends to get better
 * answers). The `files` list itself is removed, so every provider, including
 * the subscription apps, just sees plain text. Messages without files are unchanged.
 */
export function expandFiles(messages) {
  return (messages ?? []).map((m) => {
    if (!m.files?.length) return m;
    const { files, ...rest } = m; // copy every field except `files`
    const question = (m.content ?? "").trim();
    return { ...rest, content: question ? `${filesBlock(files)}\n\n${question}` : filesBlock(files) };
  });
}

/**
 * The size to shrink a picture to: the longest side at most `maxSide`, same
 * shape, and never bigger than it already is.
 * @example fitWithin(4000, 3000, 1568) -> { width: 1568, height: 1176 }
 */
export function fitWithin(width, height, maxSide = MAX_IMAGE_SIDE) {
  const longest = Math.max(width, height);
  if (!longest || longest <= maxSide) return { width, height };
  const scale = maxSide / longest;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/**
 * Does a picture have see-through pixels? `pixels` is canvas data: 4 numbers
 * per pixel (red, green, blue, alpha), so every 4th number is the alpha.
 * Alpha 255 = solid; anything less = partly see-through.
 */
export function hasTransparency(pixels) {
  for (let i = 3; i < pixels.length; i += 4) if (pixels[i] < 255) return true;
  return false;
}

/**
 * Which format to save a shrunk picture in. JPEG is much smaller for photos and
 * screenshots, but it can't be see-through (clear areas would turn black), so
 * pictures with transparency stay PNG.
 */
export function outputMediaType(transparent) {
  return transparent ? "image/png" : "image/jpeg";
}

/**
 * Split a "data URL" (what canvas.toDataURL gives) into its parts.
 * "data:image/png;base64,iVBOR..." -> { mediaType: "image/png", data: "iVBOR..." }
 * Returns null for anything that isn't an allowed picture type.
 */
export function parseDataUrl(url) {
  const m = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/.exec(url ?? "");
  return m ? { mediaType: m[1], data: m[2] } : null;
}

/**
 * The address to show a saved picture with, or null if it doesn't look right.
 * Saved chats are plain files, so we re-check before putting anything in <img src>.
 * @param {{mediaType: string, data: string}} image
 */
export function pictureSrc(image) {
  if (!IMAGE_MEDIA_TYPES.has(image?.mediaType) || typeof image.data !== "string") return null;
  if (!/^[A-Za-z0-9+/=]+$/.test(image.data)) return null;
  return `data:${image.mediaType};base64,${image.data}`;
}

/** "[picture: cat.jpg] [picture: dog.png]" – how pictures appear in text (exports, lists). */
export function pictureNote(images) {
  return (images ?? []).map((img) => `[picture: ${img.name || "picture"}]`).join(" ");
}

/**
 * A message as plain text, for places that only show text: the question first
 * (easiest for a person to read), then each attached file, then "[picture: ...]" notes.
 * @param {object} msg
 * @param {{short?: boolean}} [opts]  short: "[file: name]" instead of the whole file (lists)
 */
export function messageText(msg, { short = false } = {}) {
  const files = short ? fileNote(msg?.files) : filesBlock(msg?.files);
  return [msg?.content ?? "", files, pictureNote(msg?.images)].filter((s) => s.trim()).join("\n\n");
}

/**
 * Give a picture the file ending that matches how it was saved, e.g. a GIF
 * saved as JPEG: "funny.gif" -> "funny.jpg". A name without an ending gets one.
 */
export function nameForType(name, mediaType) {
  const ext = mediaType === "image/png" ? ".png" : mediaType === "image/jpeg" ? ".jpg" : null;
  if (!ext || !name) return name;
  if (ext === ".jpg" && /\.jpe?g$/i.test(name)) return name; // .jpeg is fine too
  if (name.toLowerCase().endsWith(ext)) return name;
  const dot = name.lastIndexOf(".");
  const isPictureEnding = dot > 0 && Object.keys(IMAGE_TYPES).includes(name.slice(dot).toLowerCase());
  return (isPictureEnding ? name.slice(0, dot) : name) + ext;
}

/** How many bytes a base64 text stands for (4 letters = 3 bytes, minus the "=" padding). */
export function base64Size(data) {
  const s = data ?? "";
  const padding = s.endsWith("==") ? 2 : s.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((s.length * 3) / 4) - padding);
}

/**
 * Read a picture's width and height from the start of its file, without
 * decoding the picture (a huge one could need gigabytes of memory).
 * Knows PNG, JPEG, GIF and WebP. Returns null if it can't tell.
 *
 * NEW CONCEPT – file headers: picture formats start with a few fixed "magic"
 * bytes saying what they are, followed by the size as numbers.
 * A Uint8Array is a list of bytes (0–255); a DataView reads 2- or 4-byte
 * numbers out of it ("big-endian" = biggest byte first, "little-endian" = last).
 * @param {Uint8Array} bytes
 * @returns {{width: number, height: number} | null}
 */
export function imageDimensions(bytes) {
  if (!bytes || bytes.length < 26) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (at, len) => String.fromCharCode(...bytes.subarray(at, at + len));
  const ok = (w, h) => (w > 0 && h > 0 ? { width: w, height: h } : null);

  // PNG: 8 magic bytes, then the IHDR chunk with width and height (big-endian).
  if (bytes[0] === 0x89 && ascii(1, 3) === "PNG") return ok(view.getUint32(16), view.getUint32(20));
  // GIF: "GIF87a" or "GIF89a", then width and height (little-endian, 2 bytes each).
  if (ascii(0, 3) === "GIF") return ok(view.getUint16(6, true), view.getUint16(8, true));
  // WebP: "RIFF....WEBP", then one of three kinds of chunk.
  if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") {
    const kind = ascii(12, 4);
    if (kind === "VP8X" && bytes.length >= 30) {
      const w = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const h = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return ok(w, h);
    }
    if (kind === "VP8 " && bytes.length >= 30) return ok(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
    if (kind === "VP8L") {
      const b = view.getUint32(21, true);
      return ok((b & 0x3fff) + 1, ((b >> 14) & 0x3fff) + 1);
    }
    return null;
  }
  // JPEG: starts FF D8, then "segments" that each say their own length. The size
  // is in the "start of frame" segment (markers C0–CF, except C4, C8 and CC).
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let at = 2;
    while (at + 9 < bytes.length) {
      if (bytes[at] !== 0xff) return null; // lost track: not a JPEG we understand
      const marker = bytes[at + 1];
      if (marker === 0xff) {
        at++; // a padding byte
        continue;
      }
      const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
      if (isFrame) return ok(view.getUint16(at + 7), view.getUint16(at + 5));
      at += 2 + view.getUint16(at + 2);
    }
  }
  return null;
}

/**
 * Saved picture files are "<id>.jpg" or "<id>.png": 8–64 lower-case letters,
 * digits and dashes. (At least 8, so a name can never be a Windows device name like "con" or "com1".)
 */
export const PICTURE_FILE = /^[a-z0-9-]{8,64}\.(jpg|png)$/;

/** A file name for a picture saved in the app's data folder, e.g. "k3x9f2a1m0.jpg". */
export function pictureFileName(id, mediaType) {
  const name = `${id}.${mediaType === "image/png" ? "png" : "jpg"}`;
  if (!PICTURE_FILE.test(name)) throw new Error(`Not a safe picture file name: ${name}`);
  return name;
}

/** Every saved picture file named in these messages (no repeats). */
export function pictureFilesIn(messages) {
  const files = new Set();
  for (const m of messages ?? []) for (const img of m.images ?? []) if (PICTURE_FILE.test(img.file ?? "")) files.add(img.file);
  return [...files];
}
