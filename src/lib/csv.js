// csv.js – turn rows of values into CSV text (the format spreadsheets open).
// Pure: no files, no page, so it can be unit-tested (tests/csv.test.js).
//
// NEW CONCEPT – CSV ("comma-separated values") is plain text: one line per
// row, with commas between the fields. Two things can go wrong:
// 1. A field that itself has a comma, a quote or a line break would split
//    into the wrong columns. The fix is to wrap it in "double quotes" and
//    write any quote inside it twice ("").
// 2. Spreadsheets treat a field that starts with = + - or @ as a FORMULA and
//    run it. Text from outside (a model name, a comment) could abuse that
//    ("formula injection"). The fix is to put a single quote in front, which
//    tells the spreadsheet "this is just text".

/** Characters that make a spreadsheet read a text field as a formula. */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * Pure: one value as a safe CSV field.
 * - null / undefined become an empty field
 * - numbers are written as they are (so -5 stays a number)
 * - text starting with = + - @ gets a single quote in front
 * - text with a comma, quote or line break is wrapped in double quotes
 */
export function csvField(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  let text = String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replaceAll('"', '""')}"`;
  return text;
}

/**
 * Pure: CSV text with one header row, then one line per row.
 * Lines end with "\r\n", which is what the CSV standard and Excel expect.
 * @param {string[]} header  column names
 * @param {Array[]} rows  each row is a list of values in the header's order
 */
export function toCsv(header, rows) {
  const lines = [header, ...rows].map((row) => row.map(csvField).join(","));
  return `${lines.join("\r\n")}\r\n`;
}

/**
 * Pure: a date as ISO text ("2026-11-10T14:32:00.000Z", always UTC), or ""
 * if it isn't a real date. ISO sorts correctly and every tool can read it.
 */
export function isoDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}
