// projects.js – the kinds of project you can start in the Brain.
//
// In the Brain a project is a folder of notes: projects/<name>/ with
//   README.md     the goal, the kind of project, and its done checks
//   decisions.md  choices made along the way, and why
//   progress.md   what's done and what's next
// Every AI that works on it reads these (they match questions by name), so
// the project never starts from an empty chat.
//
// The project's real files (code, pages, data) come with Phase 4 of the
// rework: a real folder in Documents\Round Table Projects that the agents
// build in, with Preview and Export. This file's kinds are the same ones.

import { slug } from "./paths.js";

/** The kinds of project, with a short brief and the done checks they start with. */
export const PROJECT_KINDS = [
  {
    id: "website",
    name: "Website",
    brief: "A small site you can preview in the app and export as a zip.",
    checks: ["Every page opens with no errors", "It works on a phone-width screen", "Text has enough contrast to read", "Every link goes somewhere real", "A short readme says how to open it"],
  },
  {
    id: "python",
    name: "Python script",
    brief: "A script that does one job, with a plain-English readme.",
    checks: ["It runs from start to end on sample data", "Errors say what went wrong in plain words", "The readme lists what to install and how to run it", "Settings (file paths, names) are at the top, not buried"],
  },
  {
    id: "data",
    name: "Data analysis",
    brief: "Load a CSV, clean it, chart it, and write up what it shows.",
    checks: ["Where the data came from is written down", "Cleaning steps are listed (rows dropped, fixes made)", "Each chart has a title, axis labels and units", "The write-up states what the data shows and what it can't", "Numbers in the write-up match the data"],
  },
  {
    id: "map",
    name: "Map or GIS project",
    brief: "A map or spatial analysis from public data, with its sources and coordinate system written down.",
    checks: ["Every layer's source and date are listed", "The coordinate system is named and fits the area", "The map has a title, legend, scale and north arrow (or says why not)", "Public or portfolio data only"],
  },
  {
    id: "game",
    name: "Small game",
    brief: "A browser game that runs in the Preview tab.",
    checks: ["It starts, can be won or lost, and restarts", "Controls are explained on screen", "It runs smoothly on this PC", "It works with the keyboard alone"],
  },
  {
    id: "document",
    name: "Document or report",
    brief: "A clear write-up with headings, sources and a summary.",
    checks: ["It opens with a short summary", "Every claim that needs a source has one", "Headings let a reader skim it"],
  },
  {
    id: "print3d",
    name: "3D print or CAD part",
    brief: "A part for a 3D printer: an OpenSCAD model with its sizes at the top, exported as an STL.",
    checks: ["Every size the part needs is at the top of the model, in millimetres", "The model exports to an STL with no errors", "The part is one closed solid (no holes or loose pieces in the mesh)", "The measured STL fits the named printer's printable area (blocked areas and a 5 mm margin included), and the readme says which way up to print it and whether it needs supports", "A readme says how to open, change and print it"],
  },
  {
    id: "sheet",
    name: "Spreadsheet",
    brief: "A spreadsheet (CSV, or Excel through a Python script) with clear columns and checked totals.",
    checks: ["Every column has a clear name and unit", "Each total or formula is checked against a count by hand", "Where the numbers came from is written down", "It opens in Excel or LibreOffice with no errors"],
  },
  {
    id: "pictures",
    name: "Pictures or visual assets",
    brief: "A set of pictures: a written brief, each prompt tried, and the ones picked.",
    checks: ["A brief says what each picture is for, its size and its style", "Each prompt tried is saved with what changed", "The chosen pictures are listed with why", "Nothing copies a real brand, person or someone else's art"],
  },
  {
    id: "desktop",
    name: "Desktop app",
    brief: "A small Python app with its own window (tkinter: nothing extra to install).",
    checks: ["It starts with one command and shows its window", "Every button does what its label says", "Errors show in plain words instead of a crash", "The readme says how to run it"],
  },
  {
    id: "blank",
    name: "Blank",
    brief: "Just the folder. You describe the goal and set the done checks.",
    checks: [],
  },
];

/** The folder name for a project ("Bakery website!" -> "bakery-website"). */
export function projectFolder(name) {
  return `projects/${slug(name, "project")}`;
}

/**
 * The starter notes for a new project.
 * @returns {{ path: string, text: string }[]}
 */
export function projectFiles(name, kindId, goal = "", today = new Date()) {
  const kind = PROJECT_KINDS.find((k) => k.id === kindId) ?? PROJECT_KINDS.at(-1);
  const folder = projectFolder(name);
  const title = String(name).replace(/\s+/g, " ").trim() || "New project";
  const p2 = (n) => String(n).padStart(2, "0");
  const day = `${today.getFullYear()}-${p2(today.getMonth() + 1)}-${p2(today.getDate())}`; // local date, like the changelog
  const checks = kind.checks.length ? kind.checks.map((c) => `- [ ] ${c}`).join("\n") : "- [ ] (Write what \"done\" means for this project.)";
  return [
    {
      path: `${folder}/README.md`,
      text: `# ${title}\n\nKind: ${kind.name}\nStarted: ${day}\n\n## Goal\n\n${goal.trim() || kind.brief}\n\n## Done checks\n\n${checks}\n\n## Notes for the AIs\n\nRead decisions.md and progress.md in this folder before working on ${title}.\n`,
    },
    { path: `${folder}/decisions.md`, text: `# ${title}: decisions\n\nChoices made along the way, and why.\n` },
    { path: `${folder}/progress.md`, text: `# ${title}: progress\n\n- ${day}: Project started (${kind.name}).\n` },
  ];
}
