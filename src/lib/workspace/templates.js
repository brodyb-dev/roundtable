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
  blank: () => ({}),
};

/** Every template: { id, name, brief, checks }. */
export const TEMPLATES = PROJECT_KINDS.map((k) =>
  k.checks.length ? { id: k.id, name: k.name, brief: k.brief, checks: k.checks } : { id: k.id, name: k.name, brief: "Just a folder and the table. You describe the goal; change the starter checks any time.", checks: BLANK_CHECKS },
);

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
