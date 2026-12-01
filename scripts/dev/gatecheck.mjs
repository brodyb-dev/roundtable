import { checkFile } from "file:///A:/roundtable/src/lib/workspace/syntaxGate.js";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
let n = 0, bad = 0;
function walk(d) { for (const f of readdirSync(d)) { const p = join(d, f); if (f === "node_modules" || f === "target" || f === ".git") continue; const s = statSync(p); if (s.isDirectory()) walk(p); else if (/\.(m?js|json|html|scad)$/.test(f)) { n++; const r = checkFile(f, readFileSync(p, "utf8")); if (r) { bad++; console.log(p, r); } } } }
for (const d of process.argv.slice(2)) walk(d);
console.log("checked", n, "flagged", bad);
