// workspace/fitGate.js – a free check that a 3D model really fits the printer, BEFORE a paid Reviewer call.
// No AI and no tokens: Roundtable reads the model files itself and measures them (print3d.js fitOnBed).
//
// Why: a Reviewer once passed "fits the printer's bed" three times by comparing the Builder's own notes
// (254 x 210 mm) with a plain 256 x 256 square. Nobody measured the STL, and nobody knew that a Bambu Lab
// P1S can't print on an 18 x 28 mm area at the front-left of its plate. Centred by the slicer, the part's
// wide front edge landed on that area. Now the numbers come from the file, never from the notes:
//   - only in 3D print projects (isPrintProject), so a website with a 3D model in it is never blocked
//   - which printer: the goal first, then the "Printer:" line of printing.md, then the readme last (so a
//     Builder can't change the printer by writing another name early in its own readme)
//   - every .stl and .obj in the project is measured (.3mf is a zip file and isn't read here)
//   - FAIL (printer named, and a model written or changed this round doesn't fit): straight back to the
//     Builder with the measured numbers ($0, like syntaxGate.js)
//   - printer not named: never sent back; the Reviewer gets the measured size and "ask the person which printer"
//   - otherwise the Reviewer gets the measured facts, and what to do in the slicer when it only fits turned or moved

import { parseStl, fitOnBed, blockedText, BEDS, FIT_MARGIN } from "../print3d.js";

/** Model files the check measures. */
export const FIT_FILES = /\.(stl|obj)$/i;
/** Files bigger than this aren't measured: the same 25 MB the desktop app reads (MAX_DROP_BYTES in project_fs.rs). */
export const FIT_MAX_BYTES = 25 * 1024 * 1024;
/** The bed used for reference when the project doesn't name a printer. */
export const UNKNOWN_PRINTER_BED = "256";

const mm = (n) => (Math.round(n * 10) / 10).toFixed(1);
const sizeText = (s) => `${mm(s[0])} x ${mm(s[1])} x ${mm(s[2])} mm`;

/**
 * Which printer does one text name? The one mentioned first wins.
 * @param {string} text
 * @param {string} [fallbackId]  a bed id to use when none is named (UNKNOWN_PRINTER_BED if left out)
 * @returns {{ bed: object, named: boolean, said: string }}  said: the words that named it ("Bambu p1s")
 */
export function detectPrinter(text, fallbackId = UNKNOWN_PRINTER_BED) {
  const t = String(text ?? "");
  let best = null;
  for (const bed of BEDS) {
    if (!bed.match) continue;
    const m = bed.match.exec(t);
    if (m && (!best || m.index < best.at)) best = { bed, at: m.index, said: m[0].trim() };
  }
  if (best) return { bed: best.bed, named: true, said: best.said };
  return { bed: BEDS.find((b) => b.id === fallbackId) ?? BEDS.find((b) => b.id === UNKNOWN_PRINTER_BED), named: false, said: "" };
}

/** The "Printer ...: value" lines of printing.md that have something filled in after the colon (an empty template line doesn't count). */
export function printerLines(text) {
  const s = String(text ?? "");
  const out = [];
  const re = /^[ \t]*(?:[-*][ \t]*)?\**[ \t]*printer\b[^:\n]*:[ \t]*\**[ \t]*(\S[^\n]*)$/gim;
  for (let m = re.exec(s); m; m = re.exec(s)) out.push(m[0].trim());
  return out;
}

/**
 * Which printer does the project name? The goal first; then only the filled-in "Printer...:" line of printing.md
 * (the rest of that file is checklist text); the readme last.
 * @param {{ goal?: string, printing?: string, readme?: string }} texts
 * @returns {{ bed, named, said, from: "goal"|"printing.md"|"readme"|"" }}
 */
export function findPrinter({ goal = "", printing = "", readme = "" } = {}, fallbackId) {
  const tries = [["goal", goal], ["printing.md", printerLines(printing).join("\n")], ["readme", readme]];
  for (const [from, text] of tries) {
    const found = detectPrinter(text, fallbackId);
    if (found.named) return { ...found, from };
  }
  return { ...detectPrinter("", fallbackId), from: "" };
}

/** Is this a 3D-print project? Its kind, or a goal about printing a model (3D print, STL, OpenSCAD, a slicer, a known printer). */
export function isPrintProject(kind, goal = "") {
  if (kind === "print3d") return true;
  const g = String(goal ?? "");
  return /\b(3d[\s-]*print\w*|stl|openscad|slicer|bambu(\s*studio)?|orca\s*slicer|prusa\s*slicer|cura)\b/i.test(g) || detectPrinter(g).named;
}

/** The corners ("v x y z" lines) of an .obj model as x,y,z numbers. Faces aren't needed to measure it. */
export function objVertices(text) {
  const out = [];
  const s = String(text ?? "");
  const re = /^\s*v\s+(\S+)\s+(\S+)\s+(\S+)/gm;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const p = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (p.every(Number.isFinite)) out.push(...p);
  }
  return Float32Array.from(out);
}

/** File contents as bytes. `data` may be an ArrayBuffer, a Uint8Array or text (one character per byte). */
export function asByteArray(data) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  const text = String(data ?? "");
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0xff;
  return bytes;
}

/** A model file's numbers: { xyz, problems }. STL: its triangles; OBJ: its corners. */
export function modelNumbers(path, data) {
  const bytes = asByteArray(data);
  if (/\.obj$/i.test(path)) {
    const xyz = objVertices(new TextDecoder().decode(bytes));
    return { xyz, problems: xyz.length ? [] : ["It has no corners (\"v\" lines), so there's nothing to measure."] };
  }
  const stl = parseStl(bytes);
  return { xyz: stl.triangles, problems: [...stl.problems] };
}

/**
 * Measure every model file and check it fits the printer.
 * @param {string[]} paths  every file in the project (only .stl and .obj are measured)
 * @param {(path: string) => Promise<ArrayBuffer|Uint8Array|string>} readBytes
 * @param {{ printer?: object, fresh?: Set<string>, sizes?: Map<string, number>, margin?: number }} [o]
 *   printer: from findPrinter (unknown if left out); fresh: models written or changed this round (the others are
 *   "older files"); sizes: file sizes in bytes (to skip ones too big to read)
 * @returns {Promise<{ printer, margin, models: object[], skipped: string[], pass: boolean|null, sendBack: boolean }>}
 *   models: { path, size, fit, problems, older }; pass: null when there was nothing to measure;
 *   sendBack: the printer is named and a model from this round doesn't fit (send the task back to its Builder)
 */
export async function fitCheck(paths, readBytes, { printer = findPrinter(), fresh = new Set(), sizes = new Map(), margin = FIT_MARGIN } = {}) {
  const models = [];
  const skipped = [];
  for (const path of paths.filter((p) => FIT_FILES.test(p))) {
    if ((sizes.get(path) ?? 0) > FIT_MAX_BYTES) {
      skipped.push(`${path} is too large to measure (over ${FIT_MAX_BYTES / 1024 / 1024} MB); export it as binary STL (openscad --export-format binstl) or with fewer faces`);
      continue;
    }
    let data;
    try {
      data = await readBytes(path);
    } catch (err) {
      skipped.push(`${path} couldn't be read (${String(err?.message ?? err)})`);
      continue;
    }
    const { xyz, problems } = modelNumbers(path, data);
    const fit = fitOnBed(xyz, printer.bed, { margin });
    if (fit.sampled) problems.push("It has so many corners that its outline was worked out from a sample, so the fit is close but not exact.");
    models.push({ path, size: fit.size, fit, problems, older: !fresh.has(path) });
  }
  const pass = models.length ? models.every((m) => m.fit.fits) : null;
  const sendBack = Boolean(printer.named) && models.some((m) => !m.older && !m.fit.fits);
  return { printer, margin, models, skipped, pass, sendBack };
}

/** "Bambu Lab P1S (named in the goal: "P1S")" or the unknown-printer sentence. */
export function printerText(result) {
  const { bed, named, said, from } = result.printer;
  if (named) return `${bed.name} (named in the ${from || "project"}: "${said}")`;
  return `not named in the goal or printing.md, so ask the person which printer. The sizes below are measured; the comparison with ${bed.name} is only for reference`;
}

/** "printable area 256 x 256 mm (with the 5 mm margin: 246 x 246 mm usable), at most 250 mm high, and the front-left 18 x 28 mm area is blocked" */
export function areaText(bed, margin) {
  const blocked = blockedText(bed);
  return `printable area ${bed.w} x ${bed.d} mm (with the ${margin} mm safety margin on every side: ${bed.w - 2 * margin} x ${bed.d - 2 * margin} mm usable), at most ${bed.h} mm high${blocked ? `, and ${blocked} is blocked` : ""}`;
}

/** One line per model, with what was measured, what it means, and any problem reading it. */
function modelLines(result) {
  const bed = result.printer.bed;
  return result.models.map(({ path, size, fit, problems, older }) => {
    const name = `${path}${older ? " (older file, not changed this round)" : ""}`;
    const issues = problems?.length ? ` Problems reading it: ${problems.join(" ")}` : "";
    if (!fit.fits) {
      const verdict = result.printer.named ? "DOES NOT FIT" : `would not fit ${bed.name}`;
      return `- ${name} measures ${sizeText(size)}: ${verdict}. ${bed.name}: ${areaText(bed, result.margin)}. ${fit.problem}${issues}`;
    }
    const where = fit.note ? `${fit.note}${fit.alternative ? ` ${fit.alternative}` : ""}` : "It fits where the slicer puts it (centred).";
    return `- ${name} measures ${sizeText(size)}: fits ${bed.name}. ${where} Margin left: ${mm(fit.spare)} mm to the nearest plate edge.${issues}`;
  });
}

/** What the Builder is told when a model doesn't fit (the measured numbers, and what to do). */
export function fitFeedback(result) {
  return `The free fit check measured the model files themselves (not the notes) and a part doesn't fit the printer (fix it first):
Printer: ${printerText(result)}.
${modelLines(result).join("\n")}
Make the part fit (smaller, or shaped to clear any blocked area), export the STL again after the change, and put the measured size in printing.md.`;
}

/**
 * What the Reviewer is told: the measured facts, or that there are none. `result` may be null (nothing
 * measured) or { error } (the check itself failed); then a fit check can't pass.
 */
export function fitFacts(result) {
  if (result?.error) return `Measured fit check: none (the check hit an error: ${result.error}). A check that the part fits the printer's bed or build volume fails.`;
  if (!result?.models?.length) {
    const why = result?.skipped?.length ? `The model files couldn't be measured: ${result.skipped.join("; ")}.` : "There's no .stl or .obj file in the project, so nothing was measured.";
    return `Measured fit check: none. ${why} A check that the part fits the printer's bed or build volume fails.`;
  }
  const printer = result.printer.named ? `Printer: ${printerText(result)}; ${areaText(result.printer.bed, result.margin)}.` : `Printer: ${printerText(result)}.`;
  return `Measured fit check (Roundtable measured the model files itself, no AI):
${printer}
${modelLines(result).join("\n")}${result.skipped.length ? `\nNot measured: ${result.skipped.join("; ")}.` : ""}`;
}

/**
 * The short run message for the person ("" when there's nothing worth saying): how to place a model that only
 * fits turned or moved, problems reading a file, files too big to measure, or that no printer is named.
 * A failure that sends the task back has its own message.
 */
export function fitRunNote(result) {
  if (!result || result.error || result.sendBack) return "";
  const lines = [];
  for (const m of result.models ?? []) {
    const parts = [];
    if (m.fit.fits && m.fit.note) parts.push(`${m.fit.note}${m.fit.alternative ? ` ${m.fit.alternative}` : ""}`);
    if (!m.fit.fits && result.printer.named) parts.push(`doesn't fit: ${m.fit.problem}`);
    if (m.problems?.length) parts.push(`problems reading it: ${m.problems.join(" ")}`);
    if (parts.length) lines.push(`${m.path} (${sizeText(m.size)}${m.older ? ", older file" : ""}): ${parts.join(" ")}`);
  }
  for (const s of result.skipped ?? []) lines.push(`Not measured: ${s}.`);
  if (!result.printer.named && result.models?.length) lines.unshift("No printer is named in the goal or printing.md, so the fit wasn't checked for a real printer. Name it there (for example on the \"Printer\" line of printing.md).");
  if (!lines.length) return "";
  const who = result.printer.named ? result.printer.bed.name : "no named printer";
  return [`Free fit check (no AI, $0): measured ${result.models.length === 1 ? "the model" : `${result.models.length} models`} (${who}).`, ...lines].join("\n");
}
