// workspace/templates.js – how a new project starts, so the table never starts
// from an empty chat. Each template has a short brief, 3 to 5 suggested done
// checks (the same ones the Brain's "New project" uses) and a few starter files.

import { PROJECT_KINDS } from "../brain/projects.js";

/** Checks for a Blank project, which has none of its own in the Brain. */
const BLANK_CHECKS = ["It does what the goal says", "A readme explains what it is and how to use it", "It opens or runs with no errors"];

const page = (title, body) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="stylesheet" href="styles.css">
</head>
<body>
${body}
</body>
</html>
`;

/** The project's name made safe inside HTML. */
const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Starter files per kind, as { path: text }. `name` is the project's name. */
const STARTERS = {
  website: (name) => ({
    "index.html": page(esc(name), `<main>\n  <h1>${esc(name)}</h1>\n  <p>The table will build this page.</p>\n</main>`),
    "styles.css": "body {\n  margin: 0;\n  font-family: system-ui, sans-serif;\n  line-height: 1.5;\n}\nmain {\n  max-width: 760px;\n  margin: 0 auto;\n  padding: 24px 16px;\n}\n",
  }),
  python: (name) => ({
    "main.py": `"""${name.replace(/["\\]/g, "")}: the table will write this script."""\n\n\ndef main():\n    print("Hello from ${name.replace(/["\\]/g, "")}")\n\n\nif __name__ == "__main__":\n    main()\n`,
  }),
  data: () => ({ "data/README.txt": "Put the CSV file(s) to analyse in this folder.\n" }),
  map: () => ({ "sources.md": "# Sources\n\nEvery layer: where it came from, its date, and its licence.\n" }),
  game: (name) => ({
    "index.html": page(esc(name), `<main>\n  <h1>${esc(name)}</h1>\n  <canvas id="game" width="480" height="320"></canvas>\n  <p id="help">The table will build this game.</p>\n</main>\n<script src="game.js"></script>`),
    "styles.css": "body {\n  margin: 0;\n  font-family: system-ui, sans-serif;\n  background: #111;\n  color: #eee;\n}\nmain {\n  max-width: 520px;\n  margin: 0 auto;\n  padding: 16px;\n  text-align: center;\n}\ncanvas {\n  background: #000;\n  max-width: 100%;\n}\n",
    "game.js": "// The table will write the game here.\n",
  }),
  document: (name) => ({ "report.md": `# ${name}\n\n## Summary\n\n(The table will write this.)\n` }),
  // 3D printing: OpenSCAD is free and text-based, so every seat can read and change the model.
  // With OpenSCAD installed, the Builder can export the STL itself: <rt-run>openscad -o model.stl model.scad</rt-run>
  print3d: (name) => ({
    "model.scad": `// ${name.replace(/[\r\n]/g, " ")}\n// Every size in millimetres. Change these, then export: openscad -o model.stl model.scad\n\nwidth = 40;\ndepth = 30;\nheight = 10;\nwall = 2;\n\n// The table will build the part here.\ncube([width, depth, height]);\n`,
    // The printer the person writes on the "Printer" line is how the free fit check (fitGate.js) knows which plate to
    // measure against, so this text names no printer model itself (it would be found in every new project).
    "printing.md": "# Printing checklist\n\n- Printer (exact maker and model):\n- Printable area from the slicer profile (not the brochure size), and any blocked area of the plate (some printers can't print on a small area at one corner, for example 18 x 28 mm at the front-left):\n- Measured STL size, with at least 5 mm to spare from every plate edge and blocked area:\n- How to place it in the slicer (turned or moved, if it only fits that way):\n- Material (PLA, PETG...):\n- Which way up it prints, and whether it needs supports:\n- Exported STL checked as one closed solid (no holes or loose pieces):\n- Looked at on the Preview tab (size, fits the printer, \"Closed model\"):\n",
  }),
  sheet: () => ({
    "data.csv": "item,quantity,unit_price_usd,total_usd\n",
    "sheet-notes.md": "# Sheet notes\n\n## Columns\n\n## Where the numbers came from\n\n## Checks done by hand\n\nFor an Excel file (.xlsx), the Builder can write a Python script with openpyxl (it asks before installing it).\n",
  }),
  pictures: () => ({
    "brief.md": "# Picture brief\n\n## What each picture is for\n\n## Size and format\n\n## Style (colors, mood, what to avoid)\n",
    "prompts.md": "# Prompts tried\n\nOne line per try: the prompt, the picture tool, what changed, keep or not.\n",
  }),
  desktop: (name) => ({
    "app.py": `"""${name.replace(/["\\\r\n]/g, "")}: a small desktop app (tkinter comes with Python)."""\n\nimport tkinter as tk\n\n\ndef main():\n    window = tk.Tk()\n    window.title("${name.replace(/["\\\r\n]/g, "")}")\n    tk.Label(window, text="The table will build this app.", padx=24, pady=24).pack()\n    window.mainloop()\n\n\nif __name__ == "__main__":\n    main()\n`,
  }),
  blank: () => ({}),
};

/** Every template: { id, name, brief, checks }. */
export const TEMPLATES = PROJECT_KINDS.map((k) =>
  k.checks.length ? { id: k.id, name: k.name, brief: k.brief, checks: k.checks } : { id: k.id, name: k.name, brief: "Just a folder and the table. You describe the goal; change the starter checks any time.", checks: BLANK_CHECKS },
);

/**
 * Life templates: projects that are mostly things the person does (the "You" seat),
 * with the AIs researching, drafting, comparing and reminding.
 */
export const LIFE_TEMPLATES = [
  { id: "trip", name: "Trip or event", brief: "Plan a trip, party or event: budget, dates, bookings and a packing or to-do list.", checks: ["Dates and budget are written down", "Every booking is made and its confirmation saved", "A day-by-day plan or run sheet exists", "A packing or prep list is ready"] },
  { id: "job", name: "Job search", brief: "Find and apply for jobs: target roles, a tailored resume and cover letters, and follow-ups.", checks: ["Target roles and places are listed", "The resume is updated for those roles", "Each application is sent and logged with its date", "Follow-ups are scheduled"] },
  { id: "move", name: "Move or big purchase", brief: "A move, a car, a big appliance: compare options, decide, and do the paperwork.", checks: ["The options are compared on price and must-haves", "A decision is made and written down with why", "Every step (calls, forms, payments) is done", "Important papers are saved in one place"] },
  { id: "learn", name: "Learn a skill", brief: "A learning plan with small weekly steps and a way to practice and check progress.", checks: ["The goal says what 'able to' looks like", "There's a weekly plan of small steps", "Each week's practice is logged", "A small finished piece shows the new skill"] },
  { id: "habit", name: "Health or habit goal", brief: "Build a habit or reach a health goal with a simple plan and a log.", checks: ["The goal is specific and has a date", "A simple daily or weekly plan exists", "Progress is logged at least weekly", "What helped and what didn't is written down"] },
  { id: "paperwork", name: "Paperwork", brief: "Taxes, forms, renewals or applications: what's needed, by when, and done.", checks: ["Every document needed is listed", "Each one is found or requested", "Forms are filled in and checked", "Everything is sent or filed before its deadline"] },
];

/** Starter files for a life project: a plan note the table keeps up to date. */
const LIFE_STARTER = (name) => ({ "plan.md": `# ${name}

## What done looks like

## Steps

## Notes and links
` });
for (const t of LIFE_TEMPLATES) STARTERS[t.id] = LIFE_STARTER;
TEMPLATES.splice(TEMPLATES.length - 1, 0, ...LIFE_TEMPLATES); // before Blank

export function templateById(id) {
  return TEMPLATES.find((t) => t.id === id) ?? TEMPLATES.at(-1);
}

/**
 * The files a new project starts with: a README with the goal and done checks,
 * plus the kind's starter files.
 * @returns {{ path: string, text: string }[]}
 */
export function starterFiles(name, kindId, goal = "") {
  const t = templateById(kindId);
  const title = String(name).replace(/\s+/g, " ").trim() || "New project";
  const readme = `# ${title}\n\nKind: ${t.name}\n\n## Goal\n\n${goal.trim() || t.brief}\n\n## Done checks\n\n${t.checks.map((c) => `- [ ] ${c}`).join("\n")}\n`;
  const extra = (STARTERS[t.id] ?? STARTERS.blank)(title);
  return [{ path: "README.md", text: readme }, ...Object.entries(extra).map(([path, text]) => ({ path, text }))];
}
