// workspace/fs.js – a project's files, as the rest of the app uses them.
//
// Projects are real folders in Documents\Round Table Projects (Rust:
// src-tauri/src/project_fs.rs, which checks every path). In the browser
// preview and in tests a small in-memory stand-in is used instead, with the
// same functions, so the Workspace and its tests run without the desktop app.

import { isTauri } from "../http.js";

const invoke = async (cmd, args) => (await import("@tauri-apps/api/core")).invoke(cmd, args);

const tauriIO = {
  listProjects: () => invoke("project_list"),
  createProject: (folder) => invoke("project_create", { folder }),
  removeProject: (folder) => invoke("project_remove", { folder }),
  listFiles: (folder) => invoke("project_files", { folder }),
  readFile: (folder, path) => invoke("project_read", { folder, path }),
  writeFile: (folder, path, text) => invoke("project_write", { folder, path, text }),
  writeBytes: (folder, path, data) => invoke("project_write_bytes", { folder, path, data }), // data = base64 text
  deleteFile: (folder, path) => invoke("project_delete", { folder, path }),
  readMeta: (folder) => invoke("project_meta_read", { folder }),
  writeMeta: (folder, text) => invoke("project_meta_write", { folder, text }),
  openFolder: (folder = "") => invoke("project_open", { folder }),
  /** Open a 3D model or G-code file with the app Windows uses for it ("Open in slicer"). */
  openInApp: (folder, path) => invoke("project_open_file", { folder, path }),
  /** Open a 3D model or G-code file in a specific slicer (e.g. "bambu"), falling back to the default app. */
  openInSlicer: (folder, path, slicer = null) => invoke("project_open_file", { folder, path, slicer }),
  /** A file's raw bytes (an ArrayBuffer), for the 3D preview. */
  readBytes: (folder, path) => invoke("project_read_bytes", { folder, path }),
  exportZip: (folder) => invoke("project_export_zip", { folder }),
  run: (folder, program, args, runId) => invoke("project_run", { folder, program, args, runId }),
  stopRun: (runId) => invoke("project_run_stop", { runId }),
  checkpoint: (folder, label, paths = null) => invoke("checkpoint_save", { folder, label, paths }),
  listCheckpoints: (folder) => invoke("checkpoint_list", { folder }),
  restoreCheckpoint: (folder, id) => invoke("checkpoint_restore", { folder, id }),
  /** "Try another way": a new project folder with the files from before checkpoint `id`. Returns its folder name. */
  branchCheckpoint: (folder, id) => invoke("checkpoint_branch", { folder, id }),
  /** The Preview tab's address for a file (Windows uses http://<scheme>.localhost). */
  previewUrl(folder, path = "index.html") {
    const file = path.split("/").map(encodeURIComponent).join("/");
    const windows = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);
    return windows ? `http://rtpreview.localhost/${folder}/${file}` : `rtpreview://localhost/${folder}/${file}`;
  },
};

/** Same rules as safe_file in project_fs.rs, so the stand-in refuses what Rust refuses. */
export function cleanFilePath(rel) {
  const text = String(rel ?? "").trim();
  if (!text || text.length > 240) return null;
  const parts = text.split(/[\\/]/);
  for (const part of parts) {
    if (!part || part === "." || part === ".." || part.startsWith(".") || part.endsWith(".") || part.endsWith(" ") || /[:*?"<>|\u0000-\u001f]/.test(part) || isDeviceName(part)) return null;
  }
  return parts.join("/");
}

/** Windows' reserved device names ("CON", "CON .md", "nul.txt", "COM1"...), never usable as file names. */
export function isDeviceName(part) {
  const stem = String(part ?? "").split(".")[0].trimEnd().toUpperCase();
  return ["CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"].includes(stem) || /^(COM|LPT)\d$/.test(stem);
}

/** A project folder name: "Bakery website!" -> "bakery-website". Same rule as valid_folder_name in Rust. */
export function folderFor(name) {
  const s = String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^[-_]+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/g, "");
  return s || "project";
}

/**
 * An in-memory stand-in for tests and the browser preview.
 * @param {Record<string, Record<string, string>>} [start]  folder -> { path: text }
 */
export function memoryIO(start = {}) {
  const projects = new Map(Object.entries(start).map(([f, files]) => [f, new Map(Object.entries(files))]));
  const metas = new Map();
  const checkpoints = new Map(); // folder -> [{ id, label, kind, files: [{ path, text|null }] }]
  let stamp = 1;
  const project = (folder) => {
    if (!projects.has(folder)) throw new Error("That project folder isn't there any more.");
    return projects.get(folder);
  };
  const safe = (path) => {
    const clean = cleanFilePath(path);
    if (!clean) throw new Error(`"${path}" isn't a file name the app can use inside the project.`);
    return clean;
  };
  return {
    memory: { projects, metas, checkpoints }, // for tests
    commands: [], // commands that "ran", for tests
    async listProjects() {
      return [...projects.keys()].map((f) => [f, 0]);
    },
    async createProject(folder) {
      let name = folder;
      for (let n = 2; projects.has(name); n++) name = `${folder}-${n}`;
      projects.set(name, new Map());
      return name;
    },
    async removeProject(folder) {
      project(folder);
      projects.delete(folder);
      metas.delete(folder);
      checkpoints.delete(folder);
      return `.deleted/${folder}`;
    },
    async listFiles(folder) {
      return [...project(folder).entries()].sort(([a], [b]) => a.localeCompare(b)).map(([p, t]) => [p, t.length, 0]);
    },
    async readFile(folder, path) {
      const files = project(folder);
      const p = safe(path);
      if (!files.has(p)) throw new Error(`${p} isn't in the project any more.`);
      return files.get(p);
    },
    async writeFile(folder, path, text) {
      project(folder).set(safe(path), String(text));
    },
    async writeBytes(folder, path, data) {
      project(folder).set(safe(path), atob(data)); // the stand-in keeps bytes as a "binary string"
    },
    async deleteFile(folder, path) {
      const files = project(folder);
      const p = safe(path);
      if (!files.has(p)) throw new Error(`${p} isn't in the project any more.`);
      files.delete(p);
    },
    async readMeta(folder) {
      project(folder);
      return metas.get(folder) ?? "";
    },
    async writeMeta(folder, text) {
      project(folder);
      metas.set(folder, text);
    },
    async openFolder() {},
    opened: [], // files "opened in their app", for tests
    openedSlicers: [], // { folder, path, slicer } for tests
    async openInApp(folder, path) {
      if (!/\.(stl|3mf|obj|amf|step|stp|gcode|bgcode)$/i.test(String(path))) throw new Error("Roundtable only opens 3D model and G-code files this way.");
      if (!project(folder).has(safe(path))) throw new Error(`${path} isn't in the project any more.`);
      this.opened.push(`${folder}/${path}`);
    },
    async openInSlicer(folder, path, slicer = null) {
      await this.openInApp(folder, path);
      this.openedSlicers.push({ folder, path, slicer });
    },
    async readBytes(folder, path) {
      const files = project(folder);
      const p = safe(path);
      if (!files.has(p)) throw new Error(`${p} isn't in the project any more.`);
      // The stand-in keeps bytes as a "binary string" (one character per byte).
      const text = files.get(p);
      const bytes = new Uint8Array(text.length);
      for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0xff;
      return bytes.buffer;
    },
    async exportZip(folder) {
      project(folder);
      return `Downloads/${folder}.zip`;
    },
    async run(folder, program, args) {
      project(folder);
      this.commands.push([program, ...args]);
      return [0, `(${program} ran in the preview)`];
    },
    async stopRun() {},
    async checkpoint(folder, label, paths = null) {
      const files = project(folder);
      const list = paths ?? [...files.keys()];
      const id = String(stamp++);
      const entry = { id, label, kind: paths ? "some" : "all", files: list.map((p) => ({ path: safe(p), text: files.has(safe(p)) ? files.get(safe(p)) : null })) };
      checkpoints.set(folder, [entry, ...(checkpoints.get(folder) ?? [])]);
      return id;
    },
    async listCheckpoints(folder) {
      return (checkpoints.get(folder) ?? []).map((c) => [c.id, c.label, c.files.length]);
    },
    async restoreCheckpoint(folder, id) {
      const files = project(folder);
      const entry = (checkpoints.get(folder) ?? []).find((c) => c.id === id);
      if (!entry) throw new Error("That checkpoint isn't there any more.");
      await this.checkpoint(folder, `Undo of: ${entry.label}`, entry.kind === "all" ? null : entry.files.map((f) => f.path)); // like Rust: Undo can be undone
      const changed = [];
      for (const f of entry.files) {
        if (f.text === null) files.delete(f.path);
        else files.set(f.path, f.text);
        changed.push(f.path);
      }
      if (entry.kind === "all") {
        const kept = new Set(entry.files.map((f) => f.path));
        for (const p of [...files.keys()]) if (!kept.has(p)) (files.delete(p), changed.push(p));
      }
      return changed;
    },
    async branchCheckpoint(folder, id) {
      // Like checkpoint_branch in Rust: copy the files, then put back every checkpoint from the newest down to `id`.
      const list = checkpoints.get(folder) ?? []; // newest first
      const at = list.findIndex((c) => c.id === id);
      if (at < 0) throw new Error("That checkpoint isn't there any more.");
      const copy = new Map(project(folder));
      for (const entry of list.slice(0, at + 1)) {
        for (const f of entry.files) {
          if (f.text === null) copy.delete(f.path);
          else copy.set(f.path, f.text);
        }
        if (entry.kind === "all") {
          const kept = new Set(entry.files.map((f) => f.path));
          for (const p of [...copy.keys()]) if (!kept.has(p)) copy.delete(p);
        }
      }
      const name = await this.createProject(`${folder.slice(0, 50).replace(/[-_]+$/, "")}-try`);
      projects.set(name, copy);
      return name;
    },
    previewUrl() {
      return null; // no preview address outside the desktop app; the Preview tab shows the page's text instead
    },
  };
}

let io = null;
/** Which folder system to use (tests pass memoryIO()). */
export function setProjectIO(next) {
  io = next;
}
/** The current folder system (the desktop app's, or the in-memory stand-in). */
export function projectIO() {
  io ??= isTauri() ? tauriIO : memoryIO();
  return io;
}
