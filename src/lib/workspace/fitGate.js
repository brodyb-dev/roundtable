// workspace/fitGate.js – a free check that a 3D model really fits the printer, BEFORE a paid Reviewer call.
// No AI and no tokens: Roundtable reads the model files itself and measures them (print3d.js fitOnBed).
//
// Why: a Reviewer once passed "fits the printer's bed" three times by comparing the Builder's own notes
// (254 x 210 mm) with a plain 256 x 256 square. Nobody measured the STL, and nobody knew that a Bambu Lab
// P1S can't print on an 18 x 28 mm area at the front-left of its plate. Centred by the slicer, the part's
// wide front edge landed on that area. Now the numbers come from the file, never from the notes:
//   - which printer: named in the goal, printing.md or README ("P1S", "Bambu A1 mini"), else a generic
//     256 x 256 bed, and the check says the printer is unknown
//   - every .stl and .obj in the project is measured (.3mf is a zip file and isn't read here)
//   - FAIL: the task goes straight back to the Builder with the measured numbers ($0, like syntaxGate.js)
//   - PASS: the Reviewer gets the measured facts, and what to do in the slicer when it only fits turned or moved

import { parseStl, fitOnBed, blockedText, BEDS, FIT_MARGIN } from "../print3d.js";

/** Model files the check measures. */
export const FIT_FILES = /\.(stl|obj)$/i;
/** Files bigger than this aren't measured (100 MB; the check should stay quick on a small laptop). */
export const FIT_MAX_BYTES = 100 * 1024 * 1024;
/** The bed used when the project doesn't name a printer. */
export const UNKNOWN_PRINTER_BED = "256";

const mm = (n) => (Math.round(n * 10) / 10).toFixed(1);
const sizeText = (s) => `${mm(s[0])} x ${mm(s[1])} x ${mm(s[2])} mm`;

/**
 * Which printer does the project's text name? The one mentioned first wins.
 * @param {string} text  the goal, printing.md and README, joined
 * @param {string} [fallbackId]  a bed id to use when none is named (UNKNOWN_PRINTER_BED if left out)
 * @returns {{ bed: object, named: boolean, said: string }}  said: the words that named it ("Bambu p1s")
 */
export function detectPrinter(text, fallbackId = UNKNOWN_PRINTER_BED) {
  const t = String(text ?? "");
  let best = null;
  for (const bed of BEDS) {
    if (!bed.match) continue;
    const m = bed.match.exec(t);
    if (m && (!best || m.index < best.at)) best = { bed, at: m.index, said: m[0] };
  }
  if (best) return { bed: best.bed, named: true, said: best.said };
  return { bed: BEDS.find((b) => b.id === fallbackId) ?? BEDS.find((b) => b.id === UNKNOWN_PRINTER_BED), named: false, said: "" };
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
  return { xyz: stl.triangles, problems: stl.problems };
}

/**
 * Measure every model file and check it fits the printer.
 * @param {string[]} paths  every file in the project (only .stl and .obj are measured)
 * @param {(path: string) => Promise<ArrayBuffer|Uint8Array|string>} readBytes
 * @param {{ projectText?: string, fallbackId?: string, margin?: number, sizes?: Map<string, number> }} [o]
 *   projectText: goal + printing.md + README, to find the printer; sizes: file sizes in bytes (to skip huge ones)
 * @returns {Promise<{ printer: {bed, named, said}, margin: number, models: object[], skipped: string[], pass: boolean|null }>}
 *   models: { path, size, fit } (fit from fitOnBed); pass: null when there was nothing to measure
 */
export async function fitCheck(paths, readBytes, { projectText = "", fallbackId, margin = FIT_MARGIN, sizes = new Map() } = {}) {
  const printer = detectPrinter(projectText, fallbackId);
  const models = [];
  const skipped = [];
  for (const path of paths.filter((p) => FIT_FILES.test(p))) {
    if ((sizes.get(path) ?? 0) > FIT_MAX_BYTES) {
      skipped.push(`${path} (over ${FIT_MAX_BYTES / 1024 / 1024} MB)`);
      continue;
    }
    let data;
    try {
      data = await readBytes(path);
    } catch {
      skipped.push(`${path} (couldn't be read)`);
      continue;
    }
    const { xyz, problems } = modelNumbers(path, data);
    const fit = fitOnBed(xyz, printer.bed, { margin });
    models.push({ path, size: fit.size, fit, problems });
  }
  return { printer, margin, models, skipped, pass: models.length ? models.every((m) => m.fit.fits) : null };
}

/** "Bambu Lab P1S (named in the project: "P1S")" or the unknown-printer sentence. */
export function printerText(result) {
  const { bed, named, said } = result.printer;
  return named ? `${bed.name} (named in the project: "${said}")` : `Unknown: no printer is named in the goal, printing.md or README, so it was checked against ${bed.name}. Name the printer in printing.md for a real check`;
}

/** "printable area 256 x 256 mm (with the 5 mm margin: 246 x 246 mm usable), at most 250 mm high, and the front-left 18 x 28 mm area is blocked" */
export function areaText(bed, margin) {
  const blocked = blockedText(bed);
  return `printable area ${bed.w} x ${bed.d} mm (with the ${margin} mm safety margin on every side: ${bed.w - 2 * margin} x ${bed.d - 2 * margin} mm usable), at most ${bed.h} mm high${blocked ? `, and ${blocked} is blocked` : ""}`;
}

/** One line per model, with what was measured and what it means. */
function modelLines(result) {
  const bed = result.printer.bed;
  return result.models.map(({ path, size, fit }) => {
    if (!fit.fits) return `- ${path} measures ${sizeText(size)}: DOES NOT FIT. ${bed.name}: ${areaText(bed, result.margin)}. ${fit.problem}`;
    const where = fit.note ? `${fit.note}${fit.alternative ? ` ${fit.alternative}` : ""}` : "It fits where the slicer puts it (centred).";
    return `- ${path} measures ${sizeText(size)}: fits ${bed.name}. ${where} Margin left: ${mm(fit.spare)} mm to the nearest plate edge.`;
  });
}

/** What the Builder is told when a model doesn't fit (the measured numbers, and what to do). */
export function fitFeedback(result) {
  return `The free fit check measured the model files themselves (not the notes) and a part doesn't fit the printer (fix it first):
Printer: ${printerText(result)}.
${modelLines(result).join("\n")}
Make the part fit (smaller, or shaped to clear any blocked area), export the STL again, and put the measured size in printing.md.`;
}

/**
 * What the Reviewer is told: the measured facts (or that there are none). `result` may be null
 * (nothing measured), and then a fit check can't pass.
 */
export function fitFacts(result) {
  if (!result?.models?.length) {
    const why = result?.skipped?.length ? `The model files couldn't be measured: ${result.skipped.join(", ")}.` : "There's no .stl or .obj file in the project, so nothing was measured.";
    return `Measured fit check: none. ${why} A check that the part fits the printer's bed or build volume fails.`;
  }
  return `Measured fit check (Roundtable measured the model files itself, no AI):
Printer: ${printerText(result)}; ${areaText(result.printer.bed, result.margin)}.
${modelLines(result).join("\n")}${result.skipped.length ? `\nNot measured: ${result.skipped.join(", ")}.` : ""}`;
}

/**
 * Should a failed fit send this task back to its Builder? Yes when the Builder wrote a model file this round,
 * or the task is about the print fitting. (A "write the readme" task isn't sent back for the model's size;
 * its Reviewer still sees the measured facts.)
 */
export function fitMatters(task, written = []) {
  if ((written ?? []).some((p) => /\.(stl|obj|scad)$/i.test(p))) return true;
  return /\b(bed|build (plate|volume)|printable|fits?|printers?)\b/i.test(`${task?.title ?? ""} ${(task?.checks ?? []).join(" ")}`);
}

/** The short run message for the person when a model only fits turned, moved, tight, or on an unknown printer ("" otherwise). */
export function fitRunNote(result) {
  if (!result?.models?.length || result.pass === false) return "";
  const notes = result.models.filter((m) => m.fit.note).map((m) => `${m.path} (${sizeText(m.size)}): ${m.fit.note}${m.fit.alternative ? ` ${m.fit.alternative}` : ""}`);
  if (!notes.length && result.printer.named) return "";
  const head = `Free fit check (no AI, $0): measured ${result.models.length === 1 ? "the model" : `${result.models.length} models`} against ${result.printer.named ? result.printer.bed.name : "a generic 256 x 256 mm bed (no printer is named in the project)"}.`;
  return [head, ...notes].join("\n");
}
