// project_fs.rs – the Workspace's projects: real folders in
// Documents\Round Table Projects that the AIs build in.
//
// The one rule: every path is checked HERE, in Rust, before anything is read or
// written. A path must be plain names joined by / or \ (no "..", no drive
// letter, no leading slash, no links that point out of the project), so an AI
// can never touch a file outside its project folder, whatever it writes.
//
// Also here:
//   - checkpoints: copies of files taken before the AIs change them, kept in
//     Roundtable's own data folder, so "Undo last change" can put them back (D2)
//   - Export as zip (a plain "stored" zip, written by hand: no extra crate)
//   - the Preview tab's files (see `serve_preview`)
//   - running a command in the project (always after the person clicks Approve)

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;
use tauri::Manager;

pub const FOLDER_NAME: &str = "Round Table Projects";
/// Hidden folder inside each project for Roundtable's own data (the plan, seats, the conversation).
pub const META_DIR: &str = ".roundtable";
/// Folders the file list skips: Roundtable's data, Git's data and big tool folders.
const SKIP_DIRS: &[&str] = &[".roundtable", ".git", "node_modules", "__pycache__", ".venv", "venv"];
/// Most files the list returns, so a huge folder can't slow the app down.
const MAX_FILES: usize = 2000;
/// Largest file the AIs can read or write (2 MB). Projects are small text files.
const MAX_BYTES: u64 = 2_000_000;
/// Largest project a full checkpoint or zip will copy (50 MB).
const MAX_TOTAL: u64 = 50_000_000;
/// Checkpoints kept per project (the oldest are removed).
const KEEP_CHECKPOINTS: usize = 40;

// ---------- Where things are ----------

fn projects_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let docs: PathBuf = app.path().document_dir().map_err(|_| "Couldn't find your Documents folder.".to_string())?;
    Ok(docs.join(FOLDER_NAME))
}

fn checkpoints_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|_| "Couldn't find Roundtable's data folder.".to_string())?.join("checkpoints"))
}

/// A project's folder name: one plain name like "bakery-website" (letters, digits, - and _).
pub fn valid_folder_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 60 && !name.starts_with(['-', '_']) && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// The full path of a project, or an error if the name isn't a plain folder name.
pub fn project_dir(root: &Path, folder: &str) -> Result<PathBuf, String> {
    if !valid_folder_name(folder) {
        return Err(format!("\"{folder}\" isn't a project folder name the app can use."));
    }
    let dir = root.join(folder);
    // A project folder that is a link (or junction) could point anywhere on the PC.
    if std::fs::symlink_metadata(&dir).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err(format!("\"{folder}\" is a link to another folder, so Roundtable won't use it as a project. Move the real folder into Round Table Projects instead."));
    }
    Ok(dir)
}

/// Turn "pages/menu.html" into a full path inside the project, or refuse.
/// Refuses "..", ".", names starting with "." (hidden, like .roundtable or .git),
/// drive letters and leading slashes, Windows' reserved characters, and any
/// part of the path that is a link (a link could point out of the project).
pub fn safe_file(project: &Path, rel: &str) -> Result<PathBuf, String> {
    checked_path(project, rel, false)
}

/// Windows' reserved device names ("CON", "nul.txt", ...): never usable as file names.
/// (Also used by brain.rs.) The same check is in src/lib/workspace/actions.js (isDeviceName).
pub(crate) fn is_device_name(part: &str) -> bool {
    let stem = part.split('.').next().unwrap_or("").to_ascii_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$")
        || ((stem.starts_with("COM") || stem.starts_with("LPT")) && stem.len() == 4 && stem.as_bytes()[3].is_ascii_digit())
}

/// The path checks. `allow_dot` (checkpoints only) also allows names like ".claude",
/// so Undo covers hidden files an app made; ".." and "." are always refused.
fn checked_path(project: &Path, rel: &str, allow_dot: bool) -> Result<PathBuf, String> {
    let bad = || format!("\"{rel}\" isn't a file name the app can use inside the project.");
    let rel = rel.trim();
    if rel.is_empty() || rel.len() > 240 {
        return Err(bad());
    }
    let mut path = project.to_path_buf();
    for part in rel.split(['/', '\\']) {
        let ok = !part.is_empty()
            && part != "."
            && part != ".."
            && (allow_dot || !part.starts_with('.'))
            && !part.ends_with('.')
            && !part.ends_with(' ')
            && !is_device_name(part)
            && part.chars().all(|c| !c.is_control() && !matches!(c, ':' | '*' | '?' | '"' | '<' | '>' | '|'));
        if !ok {
            return Err(bad());
        }
        path.push(part);
        // A link anywhere along the way could lead outside the project.
        if let Ok(meta) = std::fs::symlink_metadata(&path) {
            if meta.file_type().is_symlink() {
                return Err(format!("\"{rel}\" goes through a link, so the app won't touch it."));
            }
        }
    }
    Ok(path)
}

/// The path with / between parts, relative to the project ("pages/menu.html").
fn rel_name(project: &Path, path: &Path) -> String {
    path.strip_prefix(project).unwrap_or(path).to_string_lossy().replace('\\', "/")
}

// ---------- Projects ----------

/// One project in the list: (folder name, last change in seconds since 1970).
pub type ProjectRow = (String, u64);

fn modified_secs(meta: &std::fs::Metadata) -> u64 {
    meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0)
}

pub fn list_projects(root: &Path) -> Vec<ProjectRow> {
    let mut out = Vec::new();
    let Ok(entries) = std::fs::read_dir(root) else { return out };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_dir() && valid_folder_name(&name) {
            // The project's own data file changes with every step, so it's the best "last worked on" time.
            let meta_file = entry.path().join(META_DIR).join("project.json");
            let when = std::fs::metadata(&meta_file).map(|m| modified_secs(&m)).unwrap_or_else(|_| modified_secs(&meta));
            out.push((name, when));
        }
    }
    out.sort_by(|a, b| b.1.cmp(&a.1));
    out
}

/// Make a new project folder named after `wanted` ("bakery-website", then "bakery-website-2", ...).
pub fn create_project(root: &Path, wanted: &str) -> Result<String, String> {
    if !valid_folder_name(wanted) {
        return Err(format!("\"{wanted}\" isn't a project folder name the app can use."));
    }
    std::fs::create_dir_all(root).map_err(|e| format!("Couldn't make the projects folder ({e})."))?;
    for n in 1..100 {
        let name = if n == 1 { wanted.to_string() } else { format!("{wanted}-{n}") };
        let dir = root.join(&name);
        if !dir.exists() {
            std::fs::create_dir_all(dir.join(META_DIR)).map_err(|e| format!("Couldn't make the project folder ({e})."))?;
            return Ok(name);
        }
    }
    Err("There are too many projects with that name. Pick another name.".to_string())
}

/// One file: (path inside the project with /, size in bytes, last change in seconds since 1970).
pub type FileRow = (String, u64, u64);

/// Every file in the project, skipping hidden names and big tool folders.
pub fn list_files(project: &Path) -> Vec<FileRow> {
    let mut out = Vec::new();
    let mut stack = vec![project.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') || SKIP_DIRS.contains(&name.as_str()) {
                continue;
            }
            // symlink_metadata: a link is listed as a link, never followed.
            let Ok(meta) = std::fs::symlink_metadata(entry.path()) else { continue };
            if meta.file_type().is_symlink() {
                continue;
            }
            if meta.is_dir() {
                stack.push(entry.path());
            } else if out.len() < MAX_FILES {
                out.push((rel_name(project, &entry.path()), meta.len(), modified_secs(&meta)));
            }
        }
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

/// Folders a whole-project checkpoint leaves out (Roundtable's data, Git's data, big tool folders).
const CHECKPOINT_SKIP: &[&str] = &[".roundtable", ".git", "node_modules", "__pycache__", ".venv", "venv"];

/// Every file for a whole-project checkpoint: like list_files, but hidden files are
/// included (an app may make ".claude/..."), and it refuses rather than stopping at the cap,
/// so Undo never deletes a file that wasn't saved.
pub fn checkpoint_files(project: &Path) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    let mut stack = vec![project.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if CHECKPOINT_SKIP.contains(&name.as_str()) {
                continue;
            }
            let Ok(meta) = std::fs::symlink_metadata(entry.path()) else { continue };
            if meta.file_type().is_symlink() {
                continue;
            }
            if meta.is_dir() {
                stack.push(entry.path());
            } else {
                if out.len() >= MAX_FILES {
                    return Err(format!("The project has more than {MAX_FILES} files, too many for a checkpoint, so nothing was changed."));
                }
                out.push(rel_name(project, &entry.path()));
            }
        }
    }
    out.sort();
    Ok(out)
}

pub fn read_file(project: &Path, rel: &str) -> Result<String, String> {
    let path = safe_file(project, rel)?;
    let meta = std::fs::metadata(&path).map_err(|_| format!("{rel} isn't in the project any more."))?;
    if meta.len() > MAX_BYTES {
        return Err(format!("{rel} is too big to open here (over 2 MB)."));
    }
    let bytes = std::fs::read(&path).map_err(|e| format!("Couldn't read {rel} ({e})."))?;
    String::from_utf8(bytes).map_err(|_| format!("{rel} isn't a text file, so it can't be shown here."))
}

pub fn write_file(project: &Path, rel: &str, text: &str) -> Result<(), String> {
    if text.len() as u64 > MAX_BYTES {
        return Err(format!("{rel} is too big to save (over 2 MB)."));
    }
    write_bytes(project, rel, text.as_bytes())
}

/// Files the person drops into a project (pictures, PDFs, anything) may be bigger than what the AIs write.
pub const MAX_DROP_BYTES: u64 = 25 * 1024 * 1024;

/// Save raw bytes at a safe path inside the project (used by write_file and by dropped files).
pub fn write_bytes(project: &Path, rel: &str, bytes: &[u8]) -> Result<(), String> {
    if bytes.len() as u64 > MAX_DROP_BYTES {
        return Err(format!("{rel} is too big to add (over 25 MB)."));
    }
    let path = safe_file(project, rel)?;
    if path.is_dir() {
        return Err(format!("{rel} is a folder, not a file."));
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("Couldn't make the folder for {rel} ({e})."))?;
    }
    std::fs::write(&path, bytes).map_err(|e| format!("Couldn't save {rel} ({e})."))
}

pub fn delete_file(project: &Path, rel: &str) -> Result<(), String> {
    let path = safe_file(project, rel)?;
    if !path.is_file() {
        return Err(format!("{rel} isn't in the project any more."));
    }
    std::fs::remove_file(&path).map_err(|e| format!("Couldn't delete {rel} ({e})."))
}

/// Where deleted projects go: a .deleted folder inside the projects folder.
/// The project list skips it (its name starts with "."), and the files stay
/// there so a project deleted by mistake can still be moved back by hand.
pub const DELETED_DIR: &str = ".deleted";

/// "Delete" a project: move its whole folder into .deleted\<folder>-<time in ms>.
/// Returns where it went. Nothing is erased.
pub fn remove_project(root: &Path, folder: &str, stamp: u128) -> Result<PathBuf, String> {
    let dir = project_dir(root, folder)?;
    let meta = std::fs::symlink_metadata(&dir).map_err(|_| format!("The project \"{folder}\" isn't there any more."))?;
    if meta.file_type().is_symlink() {
        return Err(format!("\"{folder}\" is a link to another folder, so Roundtable won't move it. Delete the link in File Explorer instead."));
    }
    if !meta.is_dir() {
        return Err(format!("The project \"{folder}\" isn't there any more."));
    }
    let bin = root.join(DELETED_DIR);
    std::fs::create_dir_all(&bin).map_err(|e| format!("Couldn't make the deleted-projects folder ({e})."))?;
    let target = bin.join(format!("{folder}-{stamp}"));
    std::fs::rename(&dir, &target).map_err(|e| {
        format!("Couldn't delete the project ({e}). Close any program or File Explorer window using its files (or restart Roundtable), then try again.")
    })?;
    Ok(target)
}

// ---------- Commands the JavaScript side calls ----------

#[tauri::command(async)]
pub fn project_list(app: tauri::AppHandle) -> Result<Vec<ProjectRow>, String> {
    Ok(list_projects(&projects_root(&app)?))
}

#[tauri::command(async)]
pub fn project_create(app: tauri::AppHandle, folder: String) -> Result<String, String> {
    create_project(&projects_root(&app)?, &folder)
}

#[tauri::command(async)]
pub fn project_files(app: tauri::AppHandle, folder: String) -> Result<Vec<FileRow>, String> {
    Ok(list_files(&project_dir(&projects_root(&app)?, &folder)?))
}

#[tauri::command(async)]
pub fn project_read(app: tauri::AppHandle, folder: String, path: String) -> Result<String, String> {
    read_file(&project_dir(&projects_root(&app)?, &folder)?, &path)
}

#[tauri::command(async)]
pub fn project_write(app: tauri::AppHandle, folder: String, path: String, text: String) -> Result<(), String> {
    write_file(&project_dir(&projects_root(&app)?, &folder)?, &path, &text)
}

/// A file the person dropped into the project, sent from JavaScript as base64 text.
#[tauri::command(async)]
pub fn project_write_bytes(app: tauri::AppHandle, folder: String, path: String, data: String) -> Result<(), String> {
    // Check the size before decoding, so a huge drop is refused without copying it.
    if crate::base64_too_big(&data, MAX_DROP_BYTES as usize) {
        return Err(format!("{path} is too big to add (over 25 MB)."));
    }
    let bytes = crate::base64_decode(&data).ok_or_else(|| format!("{path} came through damaged, so it wasn't added. Try dropping it again."))?;
    write_bytes(&project_dir(&projects_root(&app)?, &folder)?, &path, &bytes)
}

#[tauri::command(async)]
pub fn project_delete(app: tauri::AppHandle, folder: String, path: String) -> Result<(), String> {
    delete_file(&project_dir(&projects_root(&app)?, &folder)?, &path)
}

/// Delete a whole project: its folder moves to Round Table Projects\.deleted
/// (kept, not erased) and its Undo checkpoints are removed, so a new project
/// with the same name starts clean. Returns where the files went.
#[tauri::command(async)]
pub fn project_remove(app: tauri::AppHandle, folder: String) -> Result<String, String> {
    let moved = remove_project(&projects_root(&app)?, &folder, now_ms())?;
    // The checkpoints were only for Undo inside this project; a failure here doesn't matter.
    if let Ok(store) = checkpoints_root(&app) {
        let _ = std::fs::remove_dir_all(store.join(&folder));
    }
    Ok(moved.to_string_lossy().into_owned())
}

/// Roundtable's own data for a project (plan, seats, conversation) as JSON text, or "" if none yet.
#[tauri::command(async)]
pub fn project_meta_read(app: tauri::AppHandle, folder: String) -> Result<String, String> {
    let file = project_dir(&projects_root(&app)?, &folder)?.join(META_DIR).join("project.json");
    match std::fs::read_to_string(&file) {
        Ok(text) => Ok(text),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(format!("Couldn't read the project's data ({e})."))
    }
}

#[tauri::command(async)]
pub fn project_meta_write(app: tauri::AppHandle, folder: String, text: String) -> Result<(), String> {
    if text.len() as u64 > 20 * MAX_BYTES {
        return Err("The project's data got too big to save.".to_string());
    }
    let project = project_dir(&projects_root(&app)?, &folder)?;
    // A late save must never bring a deleted project back.
    if !project.is_dir() {
        return Err("That project isn't there any more (it may have been deleted).".to_string());
    }
    let dir = project.join(META_DIR);
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't save the project's data ({e})."))?;
    // Write to a temporary file first, then swap it in, so a crash can't leave half a file.
    // Each save gets its own temporary name, so two saves at once never write the same file.
    let tmp = dir.join(format!("project.json.{}.tmp", unique_number()));
    let saved = std::fs::write(&tmp, &text).and_then(|_| std::fs::rename(&tmp, dir.join("project.json")));
    if let Err(e) = saved {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("Couldn't save the project's data ({e}). Close any program using the project's files, then try again."));
    }
    Ok(())
}

/// A number no other call in this run of Roundtable gets (time + a counter), for temporary names.
fn unique_number() -> String {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    format!("{}-{}", now_ms(), NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed))
}

/// Open the project folder (or the projects folder when `folder` is empty) in File Explorer.
#[tauri::command]
pub fn project_open(app: tauri::AppHandle, folder: String) -> Result<(), String> {
    let root = projects_root(&app)?;
    std::fs::create_dir_all(&root).map_err(|e| format!("Couldn't make the projects folder ({e})."))?;
    let target = if folder.is_empty() { root } else { project_dir(&root, &folder)? };
    open_in_files(&target)
}

fn open_in_files(target: &Path) -> Result<(), String> {
    #[cfg(windows)]
    let program = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Windows")).join("explorer.exe");
    #[cfg(target_os = "macos")]
    let program = "open";
    #[cfg(all(unix, not(target_os = "macos")))]
    let program = "xdg-open";
    Command::new(program).arg(target).spawn().map(|_| ()).map_err(|e| format!("Couldn't open it ({e})."))
}

/// File types "Open in slicer" may hand to their app (3D models and G-code). Nothing that runs
/// by itself when opened (.exe, .bat, .html...) is on the list.
const OPEN_IN_APP: &[&str] = &["stl", "3mf", "obj", "amf", "step", "stp", "gcode", "bgcode"];

/// True for a project file "Open in slicer" may open with its app.
pub fn can_open_in_app(rel: &str) -> bool {
    let lower = rel.to_ascii_lowercase();
    OPEN_IN_APP.iter().any(|e| lower.ends_with(&format!(".{e}")))
}

/// Standard Windows install paths where Bambu Studio may live, in order of preference.
pub fn bambu_studio_candidates(
    program_files: Option<&Path>,
    program_files_x86: Option<&Path>,
    local_app_data: Option<&Path>,
) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let mut push_path = |base: &Path, sub: &[&str]| {
        if base.as_os_str().is_empty() {
            return;
        }
        let mut p = base.to_path_buf();
        for part in sub {
            p.push(part);
        }
        if !out.contains(&p) {
            out.push(p);
        }
    };
    let pf = program_files.unwrap_or_else(|| Path::new(r"C:\Program Files"));
    let pf86 = program_files_x86.unwrap_or_else(|| Path::new(r"C:\Program Files (x86)"));
    push_path(pf, &["Bambu Studio", "bambu-studio.exe"]);
    push_path(pf86, &["Bambu Studio", "bambu-studio.exe"]);
    if let Some(local) = local_app_data {
        push_path(local, &["Programs", "Bambu Studio", "bambu-studio.exe"]);
    }
    out
}

/// Find the Bambu Studio executable on this PC, if installed.
fn find_bambu_studio() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        let pf = std::env::var_os("ProgramFiles").map(PathBuf::from);
        let pf86 = std::env::var_os("ProgramFiles(x86)").map(PathBuf::from);
        let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
        for candidate in bambu_studio_candidates(pf.as_deref(), pf86.as_deref(), local.as_deref()) {
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    crate::cli::find_program("bambu-studio")
}

/// "Open in slicer": open one 3D model or G-code file of the project with the app Windows
/// uses for it (PrusaSlicer, OrcaSlicer, Bambu Studio, Cura...), the same way File Explorer would.
/// When `slicer` is `Some("bambu")`, launches Bambu Studio directly if installed, falling back
/// cleanly to the system default association if not found.
#[tauri::command]
pub fn project_open_file(app: tauri::AppHandle, folder: String, path: String, slicer: Option<String>) -> Result<(), String> {
    if !can_open_in_app(&path) {
        return Err(format!("Roundtable only opens 3D model and G-code files this way ({}).", OPEN_IN_APP.join(", ")));
    }
    let file = safe_file(&project_dir(&projects_root(&app)?, &folder)?, &path)?;
    if !file.is_file() {
        return Err(format!("{path} isn't in the project any more."));
    }
    if slicer.as_deref() == Some("bambu") {
        if let Some(bambu) = find_bambu_studio() {
            return Command::new(bambu)
                .arg(&file)
                .spawn()
                .map(|_| ())
                .map_err(|e| format!("Couldn't start Bambu Studio ({e}). Open the file in your slicer manually, or try again."));
        }
    }
    open_in_files(&file)
}

/// A project file's raw bytes (a binary .stl for the 3D preview), up to `max` bytes.
pub fn read_bytes(project: &Path, rel: &str, max: u64) -> Result<Vec<u8>, String> {
    let path = safe_file(project, rel)?;
    let meta = std::fs::metadata(&path).map_err(|_| format!("{rel} isn't in the project any more."))?;
    if meta.len() > max {
        return Err(format!("{rel} is too big to preview here (over {} MB). Open it in your slicer instead.", max / (1024 * 1024)));
    }
    std::fs::read(&path).map_err(|e| format!("Couldn't read {rel} ({e})."))
}

/// The 3D preview's file, sent to JavaScript as raw bytes (an ArrayBuffer there, no base64).
#[tauri::command(async)]
pub fn project_read_bytes(app: tauri::AppHandle, folder: String, path: String) -> Result<tauri::ipc::Response, String> {
    let bytes = read_bytes(&project_dir(&projects_root(&app)?, &folder)?, &path, MAX_DROP_BYTES)?;
    Ok(tauri::ipc::Response::new(bytes))
}

// ---------- Checkpoints ----------
// Before the AIs change files, the files they're about to touch are copied to
//   %APPDATA%\com.brucietheg.roundtable\checkpoints\<project>\<time in ms>\
// with an index.txt: line 1 = what happened ("Builder: task 3"), line 2 = "some"
// or "all" (a whole-project copy, taken before a subscription app runs), then
// one line per file: "1<TAB>path" if it existed (its copy is in files\), or
// "0<TAB>path" if it didn't (Undo deletes it again).

pub fn save_checkpoint(project: &Path, store: &Path, stamp: u128, label: &str, paths: Option<&[String]>) -> Result<String, String> {
    save_checkpoint_keeping(project, store, stamp, label, paths, None)
}

/// Like save_checkpoint; `keep` is a checkpoint the clean-up of old ones must not remove
/// (the one being restored right now).
fn save_checkpoint_keeping(project: &Path, store: &Path, stamp: u128, label: &str, paths: Option<&[String]>, keep: Option<&str>) -> Result<String, String> {
    // Two checkpoints in the same millisecond get different ids.
    let mut stamp = stamp;
    while store.join(stamp.to_string()).exists() {
        stamp += 1;
    }
    let id = stamp.to_string();
    let dir = store.join(&id);
    let files_dir = dir.join("files");
    std::fs::create_dir_all(&files_dir).map_err(|e| format!("Couldn't save a checkpoint ({e})."))?;
    let (kind, list): (&str, Vec<String>) = match paths {
        Some(p) => ("some", p.to_vec()),
        None => ("all", checkpoint_files(project)?),
    };
    let mut index = format!("{}\n{kind}\n", label.replace(['\n', '\r'], " "));
    let mut total = 0u64;
    for rel in &list {
        let src = checked_path(project, rel, kind == "all")?;
        if src.is_file() {
            total += std::fs::metadata(&src).map(|m| m.len()).unwrap_or(0);
            if total > MAX_TOTAL {
                let _ = std::fs::remove_dir_all(&dir);
                return Err("The project is too big for a checkpoint (over 50 MB), so nothing was changed.".to_string());
            }
            let dest = checked_path(&files_dir, rel, true)?;
            if let Some(parent) = dest.parent() {
                std::fs::create_dir_all(parent).map_err(|e| format!("Couldn't save a checkpoint ({e})."))?;
            }
            std::fs::copy(&src, &dest).map_err(|e| format!("Couldn't save a checkpoint of {rel} ({e})."))?;
            index.push_str(&format!("1\t{rel}\n"));
        } else {
            index.push_str(&format!("0\t{rel}\n"));
        }
    }
    std::fs::write(dir.join("index.txt"), index).map_err(|e| format!("Couldn't save a checkpoint ({e})."))?;
    prune_checkpoints(store, keep);
    Ok(id)
}

fn checkpoint_ids(store: &Path) -> Vec<String> {
    let mut ids: Vec<String> = std::fs::read_dir(store)
        .map(|rd| rd.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_digit())).collect())
        .unwrap_or_default();
    ids.sort_by(|a, b| b.len().cmp(&a.len()).then(b.cmp(a))); // newest first
    ids
}

fn prune_checkpoints(store: &Path, keep: Option<&str>) {
    for old in checkpoint_ids(store).into_iter().skip(KEEP_CHECKPOINTS) {
        if Some(old.as_str()) != keep {
            let _ = std::fs::remove_dir_all(store.join(old));
        }
    }
}

/// (id, what happened, how many files) for each checkpoint, newest first.
pub fn list_checkpoints(store: &Path) -> Vec<(String, String, u32)> {
    checkpoint_ids(store)
        .into_iter()
        .filter_map(|id| {
            let text = std::fs::read_to_string(store.join(&id).join("index.txt")).ok()?;
            let mut lines = text.lines();
            let label = lines.next().unwrap_or("").to_string();
            let count = lines.skip(1).filter(|l| !l.is_empty()).count() as u32;
            Some((id, label, count))
        })
        .collect()
}

/// Put the files back as they were. The files as they are now are saved first as a
/// checkpoint of their own ("Undo of: ..."), so an Undo can be undone too.
/// Returns the paths that changed.
pub fn restore_checkpoint(project: &Path, store: &Path, id: &str) -> Result<Vec<String>, String> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
        return Err("That checkpoint isn't there any more.".to_string());
    }
    let dir = store.join(id);
    let text = std::fs::read_to_string(dir.join("index.txt")).map_err(|_| "That checkpoint isn't there any more.".to_string())?;
    let mut lines = text.lines();
    let label = lines.next().unwrap_or("").to_string();
    let kind = lines.next().unwrap_or("some");
    let entries: Vec<(String, String)> = lines.filter_map(|l| l.split_once('\t')).map(|(f, r)| (f.to_string(), r.to_string())).collect();
    let all = kind == "all";
    // Save how things are now, before changing anything.
    let now_paths: Option<Vec<String>> = if all { None } else { Some(entries.iter().map(|e| e.1.clone()).collect()) };
    save_checkpoint_keeping(project, store, now_ms(), &format!("Undo of: {label}"), now_paths.as_deref(), Some(id))?;
    let mut kept = std::collections::HashSet::new();
    let mut changed = Vec::new();
    for (flag, rel) in &entries {
        let (flag, rel) = (flag.as_str(), rel.as_str());
        let dest = checked_path(project, rel, all)?;
        kept.insert(rel.to_string());
        if flag == "1" {
            let src = checked_path(&dir.join("files"), rel, true)?;
            if let Some(parent) = dest.parent() {
                std::fs::create_dir_all(parent).map_err(|e| format!("Couldn't put {rel} back ({e})."))?;
            }
            std::fs::copy(&src, &dest).map_err(|e| format!("Couldn't put {rel} back ({e})."))?;
            changed.push(rel.to_string());
        } else if dest.is_file() {
            std::fs::remove_file(&dest).map_err(|e| format!("Couldn't remove {rel} ({e})."))?;
            changed.push(rel.to_string());
        }
    }
    if all {
        // A whole-project copy: files made after it are removed too, so the project is exactly as it was.
        for rel in checkpoint_files(project)? {
            if !kept.contains(&rel) {
                std::fs::remove_file(checked_path(project, &rel, true)?).map_err(|e| format!("Couldn't remove {rel} ({e})."))?;
                changed.push(rel);
            }
        }
    }
    Ok(changed)
}

/// True when checkpoint `a` was taken at or after checkpoint `b` (ids are times in ms).
fn same_or_newer(a: &str, b: &str) -> bool {
    a.len() > b.len() || (a.len() == b.len() && a >= b)
}

/// Copy one file, making its folder first. Both paths were checked by checked_path.
fn copy_into(src: &Path, dest: &Path, rel: &str) -> Result<(), String> {
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("Couldn't copy {rel} ({e})."))?;
    }
    std::fs::copy(src, dest).map(|_| ()).map_err(|e| format!("Couldn't copy {rel} ({e})."))
}

/// "Try another way": a NEW project folder with the files as they were before checkpoint `id`.
/// The project itself and its checkpoints are not changed at all.
///
/// How: copy the project's files as they are now, then walk back through the checkpoints,
/// newest first, down to `id`, putting each one's saved files back in the copy (the same steps
/// as pressing Undo again and again, but on the copy). Returns the new folder's name.
pub fn branch_from_checkpoint(root: &Path, folder: &str, store: &Path, id: &str, stamp_name: &str) -> Result<String, String> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) || !store.join(id).join("index.txt").is_file() {
        return Err("That checkpoint isn't there any more.".to_string());
    }
    let project = project_dir(root, folder)?;
    if !project.is_dir() {
        return Err("That project folder isn't there any more.".to_string());
    }
    let files = checkpoint_files(&project)?; // the same files a whole-project checkpoint copies
    // The new name: "<folder>-<stamp_name>" ("bakery-site-try"), cut so create_project can add "-2".
    let base: String = folder.chars().take(50).collect();
    let new_folder = create_project(root, &format!("{}-{stamp_name}", base.trim_end_matches(['-', '_'])))?;
    let dest = project_dir(root, &new_folder)?;
    let result = (|| -> Result<(), String> {
        let mut total = 0u64;
        for rel in &files {
            let src = checked_path(&project, rel, true)?;
            total += std::fs::metadata(&src).map(|m| m.len()).unwrap_or(0);
            if total > MAX_TOTAL {
                return Err("The project is too big to copy (over 50 MB).".to_string());
            }
            copy_into(&src, &checked_path(&dest, rel, true)?, rel)?;
        }
        // Newest first, down to the chosen checkpoint (checkpoint_ids lists newest first).
        for cid in checkpoint_ids(store).into_iter().filter(|cid| same_or_newer(cid, id)) {
            let dir = store.join(&cid);
            let Ok(text) = std::fs::read_to_string(dir.join("index.txt")) else { continue };
            let mut lines = text.lines();
            lines.next(); // the label
            let all = lines.next() == Some("all");
            let mut kept = std::collections::HashSet::new();
            for (flag, rel) in lines.filter_map(|l| l.split_once('\t')) {
                let target = checked_path(&dest, rel, true)?;
                kept.insert(rel.to_string());
                if flag == "1" {
                    copy_into(&checked_path(&dir.join("files"), rel, true)?, &target, rel)?;
                } else if target.is_file() {
                    std::fs::remove_file(&target).map_err(|e| format!("Couldn't remove {rel} from the copy ({e})."))?;
                }
            }
            if all {
                // A whole-project checkpoint: files made after it aren't in the copy either.
                for rel in checkpoint_files(&dest)? {
                    if !kept.contains(&rel) {
                        std::fs::remove_file(checked_path(&dest, &rel, true)?).map_err(|e| format!("Couldn't remove {rel} from the copy ({e})."))?;
                    }
                }
            }
        }
        Ok(())
    })();
    if let Err(e) = result {
        // Only the half-made copy (a folder made just now) is removed; the project is untouched.
        let _ = std::fs::remove_dir_all(&dest);
        return Err(format!("{e} Nothing was changed in \"{folder}\"."));
    }
    Ok(new_folder)
}

fn now_ms() -> u128 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
}

#[tauri::command(async)]
pub fn checkpoint_save(app: tauri::AppHandle, folder: String, label: String, paths: Option<Vec<String>>) -> Result<String, String> {
    let project = project_dir(&projects_root(&app)?, &folder)?;
    let store = checkpoints_root(&app)?.join(&folder);
    save_checkpoint(&project, &store, now_ms(), &label, paths.as_deref())
}

#[tauri::command(async)]
pub fn checkpoint_list(app: tauri::AppHandle, folder: String) -> Result<Vec<(String, String, u32)>, String> {
    project_dir(&projects_root(&app)?, &folder)?; // checks the name
    Ok(list_checkpoints(&checkpoints_root(&app)?.join(&folder)))
}

#[tauri::command(async)]
pub fn checkpoint_restore(app: tauri::AppHandle, folder: String, id: String) -> Result<Vec<String>, String> {
    let project = project_dir(&projects_root(&app)?, &folder)?;
    restore_checkpoint(&project, &checkpoints_root(&app)?.join(&folder), &id)
}

/// "Try another way": a new project with the files as they were before checkpoint `id`.
/// Returns the new project's folder name. The JavaScript side writes its record.
#[tauri::command(async)]
pub fn checkpoint_branch(app: tauri::AppHandle, folder: String, id: String) -> Result<String, String> {
    project_dir(&projects_root(&app)?, &folder)?; // checks the name before it's used as a path
    branch_from_checkpoint(&projects_root(&app)?, &folder, &checkpoints_root(&app)?.join(&folder), &id, "try")
}

// ---------- Export as zip ----------
// A "stored" zip: the files are copied in as they are (no compression), which
// needs nothing but the standard library. Every zip program can open it.

/// CRC-32, the checksum zip files use for each file.
pub fn crc32(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &byte in data {
        crc ^= byte as u32;
        for _ in 0..8 {
            crc = if crc & 1 != 0 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
        }
    }
    !crc
}

/// Build a zip of the given (name, bytes) files.
pub fn build_zip(files: &[(String, Vec<u8>)]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut central = Vec::new();
    let le16 = |v: &mut Vec<u8>, n: u16| v.extend_from_slice(&n.to_le_bytes());
    let le32 = |v: &mut Vec<u8>, n: u32| v.extend_from_slice(&n.to_le_bytes());
    for (name, data) in files {
        let offset = out.len() as u32;
        let crc = crc32(data);
        let size = data.len() as u32;
        let name_bytes = name.as_bytes();
        // Local file header
        le32(&mut out, 0x0403_4b50);
        le16(&mut out, 20); // version needed
        le16(&mut out, 0x0800); // flags: names are UTF-8
        le16(&mut out, 0); // stored, no compression
        le16(&mut out, 0); // time
        le16(&mut out, 0x21); // date: 1980-01-01
        le32(&mut out, crc);
        le32(&mut out, size);
        le32(&mut out, size);
        le16(&mut out, name_bytes.len() as u16);
        le16(&mut out, 0);
        out.extend_from_slice(name_bytes);
        out.extend_from_slice(data);
        // Central directory entry
        le32(&mut central, 0x0201_4b50);
        le16(&mut central, 20);
        le16(&mut central, 20);
        le16(&mut central, 0x0800);
        le16(&mut central, 0);
        le16(&mut central, 0);
        le16(&mut central, 0x21);
        le32(&mut central, crc);
        le32(&mut central, size);
        le32(&mut central, size);
        le16(&mut central, name_bytes.len() as u16);
        le16(&mut central, 0);
        le16(&mut central, 0);
        le16(&mut central, 0);
        le16(&mut central, 0);
        le32(&mut central, 0);
        le32(&mut central, offset);
        central.extend_from_slice(name_bytes);
    }
    let central_offset = out.len() as u32;
    let central_size = central.len() as u32;
    out.extend_from_slice(&central);
    le32(&mut out, 0x0605_4b50);
    le16(&mut out, 0);
    le16(&mut out, 0);
    le16(&mut out, files.len() as u16);
    le16(&mut out, files.len() as u16);
    le32(&mut out, central_size);
    le32(&mut out, central_offset);
    le16(&mut out, 0);
    out
}

/// Zip every file of the project into Downloads\<folder>.zip (or <folder>-2.zip, ...). Returns the full path.
#[tauri::command(async)]
pub fn project_export_zip(app: tauri::AppHandle, folder: String) -> Result<String, String> {
    let project = project_dir(&projects_root(&app)?, &folder)?;
    let mut files = Vec::new();
    let mut total = 0u64;
    for (rel, bytes, _) in list_files(&project) {
        total += bytes;
        if total > MAX_TOTAL {
            return Err("The project is too big to zip here (over 50 MB).".to_string());
        }
        let data = std::fs::read(safe_file(&project, &rel)?).map_err(|e| format!("Couldn't read {rel} ({e})."))?;
        files.push((format!("{folder}/{rel}"), data));
    }
    let downloads = app.path().download_dir().map_err(|_| "Couldn't find your Downloads folder.".to_string())?;
    for n in 1..1000 {
        let name = if n == 1 { format!("{folder}.zip") } else { format!("{folder}-{n}.zip") };
        let path = downloads.join(name);
        if !path.exists() {
            std::fs::write(&path, build_zip(&files)).map_err(|e| format!("Couldn't save the zip ({e})."))?;
            return Ok(path.to_string_lossy().into_owned());
        }
    }
    Err("Couldn't find a free name for the zip in Downloads.".to_string())
}

// ---------- Preview ----------
// The Preview tab shows a project's pages through a private address,
// rtpreview://<project>/<file> (on Windows: http://rtpreview.localhost/<project>/<file>).
// Only files inside that project are served; nothing on the internet is involved.

pub fn content_type(path: &str) -> &'static str {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "txt" | "md" | "csv" | "py" | "scad" => "text/plain; charset=utf-8",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        _ => "application/octet-stream",
    }
}

/// Answer one Preview request: "/bakery-website/index.html" -> (status, content type, bytes).
pub fn serve_preview(root: &Path, url_path: &str) -> (u16, &'static str, Vec<u8>) {
    let not_found = (404, "text/plain; charset=utf-8", b"Not found in this project.".to_vec());
    let decoded = percent_decode(url_path.split(['?', '#']).next().unwrap_or(""));
    let trimmed = decoded.trim_start_matches('/');
    let (folder, rest) = trimmed.split_once('/').unwrap_or((trimmed, ""));
    let Ok(project) = project_dir(root, folder) else { return not_found };
    let rel = if rest.is_empty() || rest.ends_with('/') { format!("{rest}index.html") } else { rest.to_string() };
    let Ok(path) = safe_file(&project, &rel) else { return not_found };
    match std::fs::metadata(&path) {
        Ok(meta) if meta.is_file() && meta.len() <= MAX_TOTAL => {}
        _ => return not_found,
    }
    match std::fs::read(&path) {
        Ok(bytes) => (200, content_type(&rel), bytes),
        Err(_) => not_found,
    }
}

fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = |b: u8| (b as char).to_digit(16);
            if let (Some(hi), Some(lo)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                out.push((hi * 16 + lo) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Called by the custom protocol (lib.rs) for each Preview request.
pub fn preview_response(app: &tauri::AppHandle, request: &tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
    // The chat's canvas: rtpreview://localhost/_canvas/<name>.html, from the app's data folder.
    let path = request.uri().path().to_string();
    let (status, kind, body) = if let Some(name) = path.strip_prefix("/_canvas/") {
        match canvas_dir(app) {
            Ok(dir) => serve_canvas(&dir, name),
            Err(_) => (404, "text/plain; charset=utf-8", b"Not found.".to_vec()),
        }
    } else {
        match projects_root(app) {
            Ok(root) => serve_preview(&root, &path),
            Err(_) => (404, "text/plain; charset=utf-8", b"Not found.".to_vec()),
        }
    };
    tauri::http::Response::builder()
        .status(status)
        .header("Content-Type", kind)
        // The page can't load anything from the internet or reach the app.
        .header("Content-Security-Policy", "default-src 'self' 'unsafe-inline' data:; connect-src 'none'")
        .header("Cache-Control", "no-store")
        .body(body)
        .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
}

// ---------- The chat's canvas (a page an AI wrote, shown beside the chat) ----------

fn canvas_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|_| "Couldn't find Roundtable's data folder.".to_string())?.join("canvas"))
}

/// Pure: a canvas page name is letters, digits and dashes plus ".html", nothing else.
pub fn canvas_name_ok(name: &str) -> bool {
    let Some(stem) = name.strip_suffix(".html") else { return false };
    !stem.is_empty() && stem.len() <= 64 && stem.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn serve_canvas(dir: &Path, name: &str) -> (u16, &'static str, Vec<u8>) {
    if !canvas_name_ok(name) {
        return (404, "text/plain; charset=utf-8", b"Not found.".to_vec());
    }
    match std::fs::read(dir.join(name)) {
        Ok(bytes) => (200, "text/html; charset=utf-8", bytes),
        Err(_) => (404, "text/plain; charset=utf-8", b"Not found.".to_vec()),
    }
}

/// Save a page for the canvas. Keeps the newest 30 pages; at most 2 MB each.
#[tauri::command]
pub fn canvas_write(app: tauri::AppHandle, name: String, html: String) -> Result<(), String> {
    if !canvas_name_ok(&name) {
        return Err("That page name isn't allowed.".to_string());
    }
    if html.len() > 2_000_000 {
        return Err("That page is too big to show (over 2 MB).".to_string());
    }
    let dir = canvas_dir(&app)?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't make the canvas folder ({e})."))?;
    std::fs::write(dir.join(&name), html).map_err(|e| format!("Couldn't save the page ({e})."))?;
    // Tidy: keep the 30 newest.
    if let Ok(entries) = std::fs::read_dir(&dir) {
        let mut files: Vec<_> = entries.flatten().filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path()))).collect();
        files.sort_by(|a, b| b.0.cmp(&a.0));
        for (_, path) in files.into_iter().skip(30) {
            let _ = std::fs::remove_file(path);
        }
    }
    Ok(())
}

// ---------- Running a command (always after Approve) ----------
// Only these programs can run, started directly (never through a shell), in
// the project folder, with a time limit. The JavaScript side shows the exact
// command and waits for the person's Approve click before calling this.

pub const ALLOWED_PROGRAMS: &[&str] = &["python", "py", "node", "npm", "git", "openscad", "prusa-slicer-console", "orca-slicer"];

/// Read a program's output, keeping only the first MAX_OUTPUT bytes (the rest is read and dropped,
/// so a chatty program can't fill the PC's memory, and it never blocks on a full pipe).
fn read_capped(r: &mut impl Read) -> Vec<u8> {
    let mut kept = Vec::new();
    let mut buf = [0u8; 8192];
    while let Ok(n) = r.read(&mut buf) {
        if n == 0 {
            break;
        }
        let room = MAX_OUTPUT.saturating_sub(kept.len());
        kept.extend_from_slice(&buf[..n.min(room)]);
    }
    kept
}
const COMMAND_TIME_LIMIT: Duration = Duration::from_secs(180);
const MAX_OUTPUT: usize = 64_000;

pub fn program_allowed(program: &str) -> bool {
    ALLOWED_PROGRAMS.contains(&program)
}

/// Running commands, so Stop can end them. run id -> process.
fn runs() -> &'static std::sync::Mutex<std::collections::HashMap<String, std::process::Child>> {
    static RUNS: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, std::process::Child>>> = std::sync::OnceLock::new();
    RUNS.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

/// A second layer of safety for Roundtable's private repository: hook scripts,
/// a file-monitor program, credential and signing programs are all switched off
/// for every git run (on Windows the normal Git Credential Manager is put back, so
/// GitHub sign-in still works), and git never treats a folder as a bare repository.
pub fn git_safety_args(empty_hooks_dir: &Path) -> Vec<String> {
    let mut args = vec![
        "-c".to_string(),
        format!("core.hooksPath={}", empty_hooks_dir.to_string_lossy()),
        "-c".to_string(),
        "core.fsmonitor=false".to_string(),
        "-c".to_string(),
        "credential.helper=".to_string(),
        "-c".to_string(),
        "commit.gpgSign=false".to_string(),
        "-c".to_string(),
        "tag.gpgSign=false".to_string(),
        "-c".to_string(),
        "safe.bareRepository=explicit".to_string(),
    ];
    if cfg!(windows) {
        args.push("-c".to_string());
        args.push("credential.helper=manager".to_string());
    }
    args
}

// ---------- Git ----------
// Git never uses a .git folder inside the project (an AI with file access could
// have planted settings there that start programs). Each project gets its own
// repository in Roundtable's data folder instead:
//   %APPDATA%\com.brucietheg.roundtable\git\<project>\
// and every git command runs with --git-dir=<that> --work-tree=<the project>.
// Its settings only change through git commands the person approved, and they're
// checked against an allowlist before every run, in case one of those added
// something risky ("git config core.sshCommand ...").

/// Settings allowed in Roundtable's own repository config: exactly what `git init`,
/// an https remote and a branch create.
const GIT_ALLOWED: &[(&str, &[&str])] = &[
    // "worktree" is the project folder `git init --work-tree` records (Roundtable passes its own anyway).
    ("core", &["repositoryformatversion", "filemode", "bare", "logallrefupdates", "worktree", "symlinks", "ignorecase", "precomposeunicode", "autocrlf"]),
    ("remote", &["url", "pushurl", "fetch"]),
    ("branch", &["remote", "merge", "rebase"]),
    ("user", &["name", "email"]),
    ("init", &["defaultbranch"]),
    ("extensions", &["objectformat"]),
];

/// Why Roundtable's repository for a project isn't safe to run git with, or None.
pub fn git_dir_risk(git_dir: &Path) -> Option<String> {
    let fix = format!("Delete the folder {} to start this project's Git history fresh, then try again.", git_dir.to_string_lossy());
    if git_dir.join("commondir").exists() {
        return Some(format!("This project's Git data points to another folder, so Roundtable won't run git. {fix}"));
    }
    match std::fs::read(git_dir.join("config")) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => Some(format!("Couldn't read this project's Git settings ({e}). {fix}")),
        Ok(bytes) => {
            // Any byte that isn't plain text makes the file unreadable here, so it's refused (git would still read it).
            let Ok(text) = String::from_utf8(bytes) else { return Some(format!("This project's Git settings aren't plain text, so Roundtable won't run git. {fix}")) };
            git_config_problem(&text).map(|problem| format!("This project's Git settings contain {problem}, which can make Git start other programs (an approved \"git config\" command may have added it), so Roundtable won't run git. {fix}"))
        }
    }
}

/// Check git config text against GIT_ALLOWED. Returns a description of the first
/// setting that isn't allowed (like "[url ...] insteadof"), or None.
pub fn git_config_problem(config: &str) -> Option<String> {
    let mut section = String::new();
    for raw in config.lines() {
        let mut line = raw.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if line.ends_with('\\') {
            return Some("a setting split over several lines".to_string());
        }
        if line.starts_with('[') {
            let Some(close) = line.find(']') else { return Some(format!("\"{line}\"")) };
            let inner = &line[1..close];
            // [remote "origin"] -> "remote"; [core] -> "core"; old style [branch.main] -> "branch"
            section = inner.split(|c: char| c == ' ' || c == '"' || c == '.').next().unwrap_or("").to_ascii_lowercase();
            if inner.trim_start().to_ascii_lowercase().starts_with("core ") || inner.contains('.') && section == "core" {
                return Some(format!("[{inner}]"));
            }
            if !GIT_ALLOWED.iter().any(|(name, _)| *name == section) {
                return Some(format!("[{inner}]"));
            }
            // Git also reads a setting written on the same line, after the "]".
            line = line[close + 1..].trim();
            if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
                continue;
            }
        }
        let key = line.split(|c: char| c == '=' || c.is_whitespace()).next().unwrap_or("").to_ascii_lowercase();
        let allowed = GIT_ALLOWED.iter().find(|(name, _)| *name == section).map(|(_, keys)| keys.contains(&key.as_str())).unwrap_or(false);
        if !allowed {
            return Some(format!("[{section}] {key}"));
        }
        if section == "remote" && (key == "url" || key == "pushurl") {
            let value = line.split_once('=').map(|(_, v)| v.trim()).unwrap_or("");
            if !value.to_ascii_lowercase().starts_with("https://") {
                return Some(format!("a remote address that isn't https:// ({value})"));
            }
        }
    }
    None
}

/// A file name inside the project: no drive ("C:"), no leading slash, no "..", no ":" anywhere,
/// no hidden names (".roundtable", ".git", "."), no empty parts and no Windows device names ("NUL").
/// The same rule is in actions.js (insideProject). Links are checked when the command runs.
fn inside_project(path: &str) -> bool {
    let p = path.replace('\\', "/");
    !p.is_empty() && !p.starts_with('/') && !p.contains(':') && p.split('/').all(|part| !part.is_empty() && !part.starts_with('.') && !is_device_name(part))
}

/// The files an OpenSCAD command names (the -o file and the .scad files), for the link check.
/// Only meaningful after openscad_args_problem said the command is fine.
fn openscad_files(args: &[String]) -> Vec<&str> {
    let mut files = Vec::new();
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "-o" => {
                files.extend(args.get(i + 1).map(String::as_str));
                i += 1;
            }
            "--export-format" | "-D" | "--imgsize" | "--camera" => i += 1,
            a if a.starts_with('-') => {} // --autocenter, --viewall, --imgsize=800,600: not files
            a => files.push(a),
        }
        i += 1;
    }
    files
}

/// A plain number like "12", "-3" or "0.5" (no exponent, no "inf"). The same rule as actions.js.
fn plain_number(s: &str) -> bool {
    let digits = s.strip_prefix('-').unwrap_or(s);
    let (whole, frac) = match digits.split_once('.') {
        Some((w, f)) => (w, Some(f)),
        None => (digits, None),
    };
    !whole.is_empty() && whole.chars().all(|c| c.is_ascii_digit()) && frac.is_none_or(|f| !f.is_empty() && f.chars().all(|c| c.is_ascii_digit()))
}

/// `--imgsize 800,600`: two whole numbers from 1 to 4096 (a picture of the model).
fn imgsize_ok(v: &str) -> bool {
    let parts: Vec<&str> = v.split(',').collect();
    parts.len() == 2 && parts.iter().all(|p| !p.is_empty() && p.len() <= 4 && p.chars().all(|c| c.is_ascii_digit()) && p.parse::<u32>().is_ok_and(|n| (1..=4096).contains(&n)))
}

/// `--camera 0,0,0,55,0,25,140`: 6 or 7 plain numbers (where the picture is taken from).
fn camera_ok(v: &str) -> bool {
    let parts: Vec<&str> = v.split(',').collect();
    (parts.len() == 6 || parts.len() == 7) && parts.iter().all(|p| plain_number(p))
}

/// OpenSCAD is only run in one shape: `openscad -o out.stl [--export-format stl] [-D name=number] model.scad`,
/// plus, for a picture (out.png): `--imgsize W,H`, `--camera numbers`, `--autocenter`, `--viewall`.
/// Every other option is refused (some start other programs or write elsewhere), so the files it
/// reads and writes are named inside the project. The same rule is in actions.js (openscadArgsProblem).
pub fn openscad_args_problem(args: &[String]) -> Option<String> {
    const FORMATS: &[&str] = &["stl", "binstl", "asciistl", "off", "amf", "3mf", "png", "svg", "dxf", "pdf"];
    let refuse = |what: &str| Some(format!("Roundtable runs openscad only as \"openscad -o out.stl model.scad\" (with --export-format or -D name=number if needed, and --imgsize, --camera, --autocenter or --viewall for a .png picture), with files inside the project. Not allowed: \"{what}\"."));
    let (mut out, mut input) = (false, false);
    let mut i = 0;
    while i < args.len() {
        let a = args[i].as_str();
        let next = args.get(i + 1).map(String::as_str);
        // "--imgsize=800,600" is the same as "--imgsize 800,600".
        let (flag, joined) = match a.split_once('=') {
            Some((f, v)) if a.starts_with("--") => (f, Some(v)),
            _ => (a, None),
        };
        if a == "--autocenter" || a == "--viewall" {
            i += 1;
            continue;
        }
        if flag == "--imgsize" || flag == "--camera" {
            let value = joined.or(next);
            let ok = value.is_some_and(|v| if flag == "--imgsize" { imgsize_ok(v) } else { camera_ok(v) });
            if !ok {
                return refuse(value.unwrap_or(a));
            }
            i += if joined.is_some() { 1 } else { 2 };
            continue;
        }
        match a {
            "-o" => match next {
                Some(p) if inside_project(p) => { out = true; i += 1; }
                _ => return refuse(next.unwrap_or(a)),
            },
            "--export-format" => match next {
                Some(f) if FORMATS.contains(&f.to_ascii_lowercase().as_str()) => i += 1,
                _ => return refuse(next.unwrap_or(a)),
            },
            "-D" => match next {
                Some(d) if define_ok(d) => i += 1,
                _ => return refuse(next.unwrap_or(a)),
            },
            _ if a.starts_with('-') => return refuse(a),
            _ if a.to_ascii_lowercase().ends_with(".scad") && inside_project(a) => input = true,
            _ => return refuse(a),
        }
        i += 1;
    }
    if !out || !input {
        return refuse("a command without both -o and a .scad file");
    }
    None
}

/// `-D width=40`, `-D solid=true`: a name and a plain number or true/false (no strings, no paths).
fn define_ok(d: &str) -> bool {
    let Some((name, value)) = d.split_once('=') else { return false };
    let name_ok = name.chars().next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_') && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    let value_ok = value == "true" || value == "false" || value.parse::<f64>().is_ok_and(|v| v.is_finite());
    name_ok && value_ok
}

// ---------- 3D-print slicers ----------
// A slicer turns a model (.stl) into G-code a printer follows. Two are allowed, each in one
// shape (the same rule as slicerArgsProblem in actions.js). They never talk to a printer.

/// The slicers in ALLOWED_PROGRAMS.
pub const SLICERS: &[&str] = &["prusa-slicer-console", "orca-slicer"];

/// Model files a slicer may read. Plain shapes only: a .3mf project can carry its own slicer
/// settings, including a "post-processing script" (a program the slicer starts).
const SLICER_INPUTS: &[&str] = &["stl", "obj"];

/// One slicer file or folder path: inside the project, and with no list separators (";" ","
/// "|"), wildcards or quotes in it. A slicer could read "a.ini;b.ini" as one name or as two,
/// so a path that could mean either is refused: the file checked is always the file used.
fn slicer_path_ok(path: &str) -> bool {
    inside_project(path) && !path.chars().any(|c| c.is_control() || matches!(c, ';' | ',' | '|' | '*' | '?' | '"' | '<' | '>'))
}

/// A plain, visible project file with one of these endings ("model.STL" counts).
fn file_with_ending(path: &str, endings: &[&str]) -> bool {
    let lower = path.to_ascii_lowercase();
    slicer_path_ok(path) && endings.iter().any(|e| lower.ends_with(&format!(".{e}")))
}

/// Orca's "a.json;b.json" (its only list option): every part one project .json file.
fn json_list_ok(v: &str) -> bool {
    v.split(';').all(|f| file_with_ending(f, &["json"]))
}

/// Why a slicer command can't run, or None. Shapes:
///   prusa-slicer-console --export-gcode [--load printer.ini ...] -o out.gcode model.stl
///   orca-slicer --slice 0 [--load-settings "a.json;b.json"] [--load-filaments f.json]
///               [--outputdir out] [--export-3mf out.3mf] [--arrange 1] [--orient 1] model.stl
/// Any other option is refused (some upload to printers, change the slicer's own settings
/// folder or start other programs).
pub fn slicer_args_problem(program: &str, args: &[String]) -> Option<String> {
    let shape = if program == "orca-slicer" { "orca-slicer --slice 0 [--load-settings \"a.json;b.json\"] model.stl" } else { "prusa-slicer-console --export-gcode --load printer.ini -o model.gcode model.stl" };
    let refuse = |what: &str| Some(format!("Roundtable runs {program} only as \"{shape}\", with files inside the project. Not allowed: \"{what}\"."));
    if !SLICERS.contains(&program) {
        return refuse(program);
    }
    let prusa = program == "prusa-slicer-console";
    let (mut input, mut action, mut output) = (false, false, !prusa); // Orca writes in the project by itself; Prusa needs -o
    let mut i = 0;
    while i < args.len() {
        let a = args[i].as_str();
        let next = args.get(i + 1).map(String::as_str);
        if prusa && (a == "--export-gcode" || a == "-g") {
            action = true; // an option with no value
            i += 1;
            continue;
        }
        // Options that take a value, and the check for that value.
        let check: Option<fn(&str) -> bool> = match (prusa, a) {
            (true, "--load") => Some(|v| file_with_ending(v, &["ini"])),
            (true, "-o" | "--output") => Some(|v| file_with_ending(v, &["gcode", "bgcode"])),
            (false, "--slice") => Some(|v| !v.is_empty() && v.len() <= 2 && v.chars().all(|c| c.is_ascii_digit())),
            (false, "--load-settings" | "--load-filaments") => Some(json_list_ok),
            (false, "--outputdir") => Some(slicer_path_ok),
            (false, "--export-3mf") => Some(|v| file_with_ending(v, &["3mf"])),
            (false, "--arrange" | "--orient") => Some(|v| v == "0" || v == "1"),
            _ => None,
        };
        match check {
            Some(ok) => {
                if !next.is_some_and(ok) {
                    return refuse(next.unwrap_or(a));
                }
                if a == "-o" || a == "--output" {
                    output = true;
                }
                if a == "--slice" {
                    action = true;
                }
                i += 2; // the value was checked: skip it
            }
            None if !a.starts_with('-') && file_with_ending(a, SLICER_INPUTS) => {
                input = true; // the model file
                i += 1;
            }
            None => return refuse(a),
        }
    }
    if !action || !output || !input {
        return refuse(if prusa { "a command without --export-gcode, -o out.gcode and a .stl file" } else { "a command without --slice and a .stl file" });
    }
    None
}

/// The files and folders a slicer command names (inputs, outputs, settings), for the link check,
/// and the settings files on their own (to look inside them). Only meaningful after
/// slicer_args_problem said the command is fine.
fn slicer_files(args: &[String]) -> (Vec<&str>, Vec<&str>) {
    let (mut files, mut settings) = (Vec::new(), Vec::new());
    let mut i = 0;
    while i < args.len() {
        let a = args[i].as_str();
        let next = args.get(i + 1).map(String::as_str).unwrap_or("");
        match a {
            // PrusaSlicer's --load takes ONE file; only Orca's two options are ";" lists.
            // (slicer_args_problem already refused ";" inside any single path.)
            "--load" => {
                files.push(next);
                settings.push(next);
                i += 1;
            }
            "--load-settings" | "--load-filaments" => {
                for f in next.split(';') {
                    files.push(f);
                    settings.push(f);
                }
                i += 1;
            }
            "-o" | "--output" | "--outputdir" | "--export-3mf" => {
                files.push(next);
                i += 1;
            }
            "--slice" | "--arrange" | "--orient" => i += 1,
            _ if a.starts_with('-') => {}
            _ => files.push(a),
        }
        i += 1;
    }
    (files, settings)
}

/// A setting's name with only its letters and digits, in lower case:
/// "Post_Process", "post-process" and "post process" all become "postprocess".
fn setting_key(name: &str) -> String {
    name.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

/// Every string in a JSON text, decoded the way a JSON reader decodes it (so "\u0070ost"
/// becomes "post"), each with `true` when it's a key (a ":" follows it). Err when the text
/// isn't readable JSON strings (a broken escape, a string that never ends): such a file is refused.
/// No extra crate: only strings matter here, and JSON strings have one simple shape.
fn json_strings(text: &str) -> Result<Vec<(String, bool)>, ()> {
    let mut out = Vec::new();
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '"' {
            continue; // brackets, commas, numbers, true/false: not strings
        }
        let mut s = String::new();
        loop {
            match chars.next().ok_or(())? {
                '"' => break,
                '\\' => match chars.next().ok_or(())? {
                    '"' => s.push('"'),
                    '\\' => s.push('\\'),
                    '/' => s.push('/'),
                    'b' => s.push('\u{8}'),
                    'f' => s.push('\u{c}'),
                    'n' => s.push('\n'),
                    'r' => s.push('\r'),
                    't' => s.push('\t'),
                    'u' => {
                        let hex: String = (0..4).filter_map(|_| chars.next()).collect();
                        let code = u32::from_str_radix(&hex, 16).map_err(|_| ())?;
                        if hex.len() != 4 {
                            return Err(());
                        }
                        // Half of a surrogate pair (an emoji etc.) can't be a letter of a setting name.
                        s.push(char::from_u32(code).unwrap_or('\u{fffd}'));
                    }
                    _ => return Err(()),
                },
                ch => s.push(ch),
            }
        }
        while chars.peek().is_some_and(|c| c.is_whitespace()) {
            chars.next();
        }
        let is_key = chars.peek() == Some(&':');
        out.push((s, is_key));
    }
    Ok(out)
}

/// The settings in a slicer settings file as (name, value) pairs.
/// .ini (PrusaSlicer): "name = value" lines, "#" comments. .json (OrcaSlicer): every key with
/// the string after it (its value, or the first item of a list). Err when a .json can't be read.
fn slicer_settings(name: &str, text: &str) -> Result<Vec<(String, String)>, ()> {
    if name.to_ascii_lowercase().ends_with(".json") {
        let strings = json_strings(text)?;
        let mut pairs = Vec::new();
        for (i, (s, is_key)) in strings.iter().enumerate() {
            if *is_key {
                let value = strings.get(i + 1).filter(|(_, k)| !k).map(|(v, _)| v.clone()).unwrap_or_default();
                pairs.push((s.clone(), value));
            }
        }
        return Ok(pairs);
    }
    Ok(text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#') && !l.starts_with(';'))
        .filter_map(|l| l.split_once('='))
        .map(|(k, v)| (k.trim().to_string(), v.trim().to_string()))
        .collect())
}

/// Why a slicer settings file can't be used, or None.
///   - A post-processing setting (`post_process = C:\x.bat`) makes the slicer start that
///     program after slicing. Names are compared by their letters only, after JSON escapes
///     are decoded, so "post-process", "Post Process" and "\u0070ost_process" are caught too.
///   - An output file name pattern (`filename_format`) with a folder in it could write outside the project.
///   - A .json file that can't be read is refused (what Roundtable can't read, it can't check).
pub fn slicer_settings_problem(name: &str, text: &str) -> Option<String> {
    let Ok(pairs) = slicer_settings(name, text) else {
        return Some(format!("{name} isn't a settings file Roundtable can read (it may be damaged), so it won't slice with it. Export the settings from your slicer again."));
    };
    for (key, value) in pairs {
        let k = setting_key(&key);
        if k.contains("postprocess") {
            return Some(format!("{name} has a post-processing setting ({key}: it would start another program after slicing), so Roundtable won't slice with it. Remove that setting, then try again."));
        }
        if k.contains("filenameformat") && (value.contains('/') || value.contains('\\') || value.contains("..") || value.contains(':')) {
            return Some(format!("{name} names the output file with a folder in it ({key}), which could save outside the project. Use a plain file name pattern, then try again."));
        }
    }
    None
}

/// Where a project program is installed (PATH and the usual folders). The slicers' Windows
/// installers don't add themselves to PATH, so their install folders are looked in too.
fn find_project_program(program: &str) -> Option<PathBuf> {
    if let Some(found) = crate::cli::find_program(program) {
        return Some(found);
    }
    let sub = match program {
        "prusa-slicer-console" => r"Prusa3D\PrusaSlicer",
        "orca-slicer" => "OrcaSlicer",
        _ => return None,
    };
    let pf = std::env::var_os("ProgramFiles")?;
    let exe = PathBuf::from(pf).join(sub).join(format!("{program}.exe"));
    exe.is_file().then_some(exe)
}

/// Git commands Roundtable won't run, and why (in plain words). `args` are the
/// person-approved arguments, without Roundtable's own.
pub fn git_args_problem(args: &[String]) -> Option<String> {
    let first = args.first().map(String::as_str).unwrap_or("");
    if first.starts_with('-') {
        return Some(format!("Roundtable doesn't run git with options before the command (\"{first}\"): they could point git at other folders or settings."));
    }
    let command = first.to_ascii_lowercase();
    match command.as_str() {
        "config" => return Some("Roundtable doesn't run \"git config\": it can change Git settings for this project or for every project on this PC.".to_string()),
        // These start other programs (a diff or merge tool, a web server, shell filters).
        "submodule" | "worktree" | "difftool" | "mergetool" | "instaweb" | "daemon" | "filter-branch" => return Some(format!("Roundtable doesn't run \"git {first}\" in a project.")),
        _ => {}
    }
    let rest = &args[1..];
    let second = rest.first().map(|s| s.to_ascii_lowercase()).unwrap_or_default();
    if command == "bisect" && second == "run" {
        return Some("Roundtable doesn't run \"git bisect run\": it starts another program for every step.".to_string());
    }
    if command == "bundle" && second == "create" {
        return Some("Roundtable doesn't run \"git bundle create\": it writes a file that could be outside the project.".to_string());
    }
    let refuse = |arg: &str| Some(format!("Roundtable doesn't run git with \"{arg}\": it could write outside the project or start another program."));
    // Long options after the command that write files elsewhere or start other programs.
    // Git also accepts a shortened long option ("--upload-p" for "--upload-pack"), so any start of one is refused too.
    const RISKY: &[&str] = &[
        "--output", "--output-directory", "--upload-pack", "--receive-pack", "--exec", "--config", "--git-dir", "--work-tree", "--template", "--separate-git-dir", "--open-files-in-pager",
    ];
    // Short options that do the same, per command (e.g. "git rebase -x calc", "git clone -u calc").
    let risky_short: &[char] = match command.as_str() {
        "rebase" => &['x'],
        "clone" => &['u', 'c'],
        "ls-remote" => &['u'],
        "format-patch" | "archive" => &['o'],
        "grep" => &['O'],
        _ => &[],
    };
    for arg in rest {
        let a = arg.to_ascii_lowercase();
        let name = a.split('=').next().unwrap_or("");
        let long_risky = name.len() > 2 && name.starts_with("--") && RISKY.iter().any(|r| r.starts_with(name));
        // A cluster of short options like "-ix" or one with its value attached like "-ucalc".
        let short_risky = arg.starts_with('-') && !arg.starts_with("--") && arg.chars().skip(1).any(|c| risky_short.contains(&c));
        if long_risky || short_risky || name == "-c" || a.starts_with("ext::") || a.contains("::") && a.starts_with("ext") {
            return refuse(arg);
        }
    }
    if matches!(command.as_str(), "clone" | "fetch" | "pull" | "push" | "ls-remote" | "remote") {
        return git_address_problem(&command, rest);
    }
    None
}

/// Options of git's network commands that take their value as the NEXT argument
/// ("--depth 1"), so that value isn't mistaken for the address or folder.
const GIT_VALUE_OPTIONS: &[&str] = &[
    "-o", "--origin", "-b", "--branch", "--reference", "--reference-if-able", "--depth", "--deepen", "--shallow-since", "--shallow-exclude", "-j", "--jobs", "--filter",
    "--server-option", "--push-option", "--bundle-uri", "--ref-format", "--refmap", "--negotiation-tip", "--recurse-submodules-default", "--submodule-prefix", "-s", "--strategy",
    "-X", "--strategy-option", "--repo", "--sort", "-t", "--track", "-m", "--master",
];

/// Where a git address or folder would reach outside the project or use something other than https://.
/// Returns why, or None. "origin", "HEAD:main" and https:// addresses are fine.
fn git_location_problem(value: &str) -> Option<&'static str> {
    let v = value.to_ascii_lowercase();
    let drive = v.len() >= 2 && v.as_bytes()[0].is_ascii_alphabetic() && v.as_bytes()[1] == b':';
    if v.contains("://") && !v.starts_with("https://") {
        return Some("only https:// addresses are allowed");
    }
    if v.starts_with("https://") {
        return None;
    }
    if drive || v.starts_with(['/', '\\', '~']) || v.contains('\\') || v.split('/').any(|p| p == ".." || p == ".") {
        return Some("it points at a folder outside the project");
    }
    // user@host:path is an ssh address.
    if let (Some(at), Some(colon)) = (v.find('@'), v.find(':')) {
        if at < colon {
            return Some("only https:// addresses are allowed");
        }
    }
    None
}

/// Check the addresses and folders of clone, fetch, pull, push, ls-remote and remote.
fn git_address_problem(command: &str, rest: &[String]) -> Option<String> {
    let refuse = |arg: &str, why: &str| Some(format!("Roundtable doesn't run git with \"{arg}\": {why}. Use an https:// address (for example https://github.com/you/project.git) or a remote name like origin."));
    // First, no argument at all may name a folder outside the project or a non-https address
    // (option values too: "--reference C:\other", "--repo=C:\x").
    for a in rest {
        let value = if a.starts_with('-') { a.split_once('=').map(|(_, v)| v).unwrap_or("") } else { a.as_str() };
        if let Some(why) = git_location_problem(value) {
            return refuse(a, why);
        }
    }
    // The plain (non-option) arguments, skipping the values of options like "--depth 1".
    let mut plain: Vec<&str> = Vec::new();
    let mut i = 0;
    while i < rest.len() {
        let a = rest[i].as_str();
        if a == "--" {
            plain.extend(rest[i + 1..].iter().map(String::as_str));
            break;
        }
        if !a.starts_with('-') {
            plain.push(a);
        } else if GIT_VALUE_OPTIONS.contains(&a) {
            i += 1; // its value
        }
        i += 1;
    }
    let is_name = |s: &str| s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    match command {
        // git clone <https address> [folder inside the project]
        "clone" => {
            let source = plain.first().copied().unwrap_or("");
            if !source.to_ascii_lowercase().starts_with("https://") {
                return refuse(source, "Roundtable only clones from https:// addresses");
            }
            if let Some(target) = plain.get(1) {
                if !inside_project(target) {
                    return refuse(target, "the new folder must be inside the project");
                }
            }
        }
        // git fetch|pull|push|ls-remote [<remote name or https address>] [refs...]
        "fetch" | "pull" | "push" | "ls-remote" => {
            if let Some(remote) = plain.first() {
                if !remote.to_ascii_lowercase().starts_with("https://") && !is_name(remote) {
                    return refuse(remote, "only https:// addresses are allowed");
                }
            }
        }
        // git remote add|set-url <name> <https address>
        _ => {
            if matches!(plain.first().map(|s| s.to_ascii_lowercase()).as_deref(), Some("add" | "set-url")) {
                if let Some(url) = plain.get(2) {
                    if !url.to_ascii_lowercase().starts_with("https://") {
                        return refuse(url, "only https:// addresses are allowed");
                    }
                }
            }
        }
    }
    None
}

/// A .git folder or file BELOW the project's top folder (a nested repository), if any.
/// Git would look inside it, so git isn't run while one is there.
pub fn nested_git(project: &Path) -> Option<String> {
    let mut stack: Vec<(PathBuf, usize)> = vec![(project.to_path_buf(), 0)];
    while let Some((dir, depth)) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if depth > 0 && name.eq_ignore_ascii_case(".git") {
                return Some(rel_name(project, &entry.path()));
            }
            let Ok(meta) = std::fs::symlink_metadata(entry.path()) else { continue };
            if meta.is_dir() && !meta.file_type().is_symlink() && depth < 12 && !CHECKPOINT_SKIP.contains(&name.as_str()) {
                stack.push((entry.path(), depth + 1));
            }
        }
    }
    None
}

/// The project's own id for its Git history, kept in .roundtable\git-id (made the
/// first time). A project deleted and made again with the same name gets a new id,
/// so it never inherits (or pushes) the old project's history.
pub fn git_history_id(project: &Path) -> Result<String, String> {
    let file = project.join(META_DIR).join("git-id");
    if let Ok(id) = std::fs::read_to_string(&file) {
        let id = id.trim().to_string();
        if !id.is_empty() && id.len() <= 40 && id.chars().all(|c| c.is_ascii_alphanumeric()) {
            return Ok(id);
        }
    }
    let id = format!("{}{}", now_ms(), std::process::id());
    std::fs::create_dir_all(project.join(META_DIR)).map_err(|e| format!("Couldn't prepare git ({e})."))?;
    std::fs::write(&file, &id).map_err(|e| format!("Couldn't prepare git ({e})."))?;
    Ok(id)
}

/// The arguments that point git at Roundtable's own repository for this project.
pub fn git_location_args(git_dir: &Path, project: &Path) -> Vec<String> {
    vec![format!("--git-dir={}", git_dir.to_string_lossy()), format!("--work-tree={}", project.to_string_lossy())]
}

/// Runs the person stopped (so the result says "Stopped." rather than an exit code).
fn stopped_runs() -> &'static std::sync::Mutex<std::collections::HashSet<String>> {
    static STOPPED: std::sync::OnceLock<std::sync::Mutex<std::collections::HashSet<String>>> = std::sync::OnceLock::new();
    STOPPED.get_or_init(|| std::sync::Mutex::new(std::collections::HashSet::new()))
}

/// Stop button: end a running command and everything it started.
/// `async`: taskkill can take a moment, so it never runs on the window's thread.
#[tauri::command(async)]
pub fn project_run_stop(run_id: String) {
    if runs().lock().unwrap_or_else(|e| e.into_inner()).contains_key(&run_id) {
        stopped_runs().lock().unwrap_or_else(|e| e.into_inner()).insert(run_id.clone());
        // kill_in lets go of the list's lock while taskkill runs.
        crate::cli::kill_in(runs(), &run_id);
    }
}

/// Stop every running project command (when Roundtable closes).
pub fn stop_all_runs() {
    let ids: Vec<String> = runs().lock().unwrap_or_else(|e| e.into_inner()).keys().cloned().collect();
    for id in ids {
        crate::cli::kill_in(runs(), &id);
    }
}

/// An empty folder git uses as its hooks folder, so no hook script ever runs.
/// The folder is made once and never deleted (two git runs at once would race on
/// that); anything found inside it is removed, and git isn't run if it can't be.
fn empty_hooks_dir(data: &Path) -> Result<PathBuf, String> {
    let hooks = data.join("no-git-hooks");
    std::fs::create_dir_all(&hooks).map_err(|e| format!("Couldn't prepare git ({e})."))?;
    if let Ok(entries) = std::fs::read_dir(&hooks) {
        for entry in entries.flatten() {
            let path = entry.path();
            let is_dir = std::fs::symlink_metadata(&path).is_ok_and(|m| m.is_dir());
            let _ = if is_dir { std::fs::remove_dir_all(&path) } else { std::fs::remove_file(&path) };
        }
    }
    if std::fs::read_dir(&hooks).map(|mut d| d.next().is_some()).unwrap_or(true) {
        return Err(format!("Couldn't empty Roundtable's git hooks folder ({}). Delete what's inside it, then try again.", hooks.to_string_lossy()));
    }
    Ok(hooks)
}

/// Run `program args...` in the project. Returns (exit code, the output, cut to 64 KB).
/// `async`: runs on a background thread, so the window never freezes while it works.
#[tauri::command(async)]
pub fn project_run(app: tauri::AppHandle, folder: String, program: String, args: Vec<String>, run_id: String) -> Result<(i32, String), String> {
    if run_id.is_empty() || run_id.len() > 40 || !run_id.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("Bad run id.".to_string());
    }
    if !program_allowed(&program) {
        return Err(format!("Roundtable only runs {} in a project.", ALLOWED_PROGRAMS.join(", ")));
    }
    if args.len() > 40 || args.iter().any(|a| a.len() > 500) {
        return Err("That command is too long.".to_string());
    }
    let project = project_dir(&projects_root(&app)?, &folder)?;
    if !project.is_dir() {
        return Err("That project folder isn't there any more.".to_string());
    }
    // A refused command says why, even on a PC without OpenSCAD.
    if program == "openscad" {
        if let Some(problem) = openscad_args_problem(&args) {
            return Err(problem);
        }
        // The same checks as every other file the app touches, including "no links".
        for file in openscad_files(&args) {
            safe_file(&project, file)?;
        }
    }
    if SLICERS.contains(&program.as_str()) {
        if let Some(problem) = slicer_args_problem(&program, &args) {
            return Err(problem);
        }
        let (files, settings) = slicer_files(&args);
        for file in files {
            safe_file(&project, file)?;
        }
        // Settings files are read here first: one that starts a post-processing program is refused.
        for file in settings {
            let text = read_file(&project, file)?;
            if let Some(problem) = slicer_settings_problem(file, &text) {
                return Err(problem);
            }
        }
    }
    let exe = find_project_program(&program).ok_or_else(|| match program.as_str() {
        "git" => "Git isn't installed. Install it from git-scm.com (or run: winget install Git.Git), then try again.".to_string(),
        "python" | "py" => "Python isn't installed. Install it from python.org (or run: winget install Python.Python.3.12), then try again.".to_string(),
        "openscad" => "OpenSCAD isn't installed. Install it from openscad.org (or run: winget install OpenSCAD.OpenSCAD), then try again.".to_string(),
        "prusa-slicer-console" => "PrusaSlicer isn't installed. Install it from prusa3d.com (or run: winget install Prusa3D.PrusaSlicer), then try again.".to_string(),
        "orca-slicer" => "OrcaSlicer isn't installed. Install it from github.com/SoftFever/OrcaSlicer (or run: winget install SoftFever.OrcaSlicer), then try again.".to_string(),
        _ => "Node.js isn't installed. Install it from nodejs.org, then try again.".to_string(),
    })?;
    // On Windows openscad.exe is the window app; openscad.com next to it is the console one, whose
    // messages Roundtable can read. Use it when it's there.
    let exe = if program == "openscad" && exe.with_extension("com").is_file() { exe.with_extension("com") } else { exe };
    let mut cmd = Command::new(exe);
    if program == "git" {
        let data = app.path().app_data_dir().map_err(|_| "Couldn't find Roundtable's data folder.".to_string())?;
        // Roundtable's own repository for this project (never the project's .git folder).
        if let Some(problem) = git_args_problem(&args) {
            return Err(problem);
        }
        if let Some(inner) = nested_git(&project) {
            return Err(format!("The project has another Git repository inside it ({inner}), so Roundtable won't run git. Move or delete that folder, then try again."));
        }
        let git_dir = data.join("git").join(format!("{folder}-{}", git_history_id(&project)?));
        if let Some(reason) = git_dir_risk(&git_dir) {
            return Err(reason);
        }
        std::fs::create_dir_all(data.join("git")).map_err(|e| format!("Couldn't prepare git ({e})."))?;
        // An empty hooks folder in Roundtable's own data.
        let hooks = empty_hooks_dir(&data)?;
        cmd.args(git_location_args(&git_dir, &project));
        cmd.args(git_safety_args(&hooks));
    }
    // The longer PATH (as for the subscription apps), so npm can find node and so on.
    // Defense-in-depth: strip host API key/token env vars from AI-run scripts (git keeps its normal environment).
    if program != "git" {
        for (k, _) in std::env::vars_os() {
            let up = k.to_string_lossy().to_ascii_uppercase();
            if up.ends_with("_API_KEY") || up.ends_with("_SECRET") || up.ends_with("_SECRET_KEY") || up.ends_with("_ACCESS_KEY") || up.ends_with("_AUTH_TOKEN") || matches!(up.as_str(), "HF_TOKEN" | "GITHUB_TOKEN" | "GH_TOKEN" | "AWS_SESSION_TOKEN") {
                cmd.env_remove(&k);
            }
        }
    }
    cmd.args(&args).current_dir(&project).env("PATH", crate::cli::full_path_var()).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd.spawn().map_err(|e| format!("Couldn't start {program} ({e})."))?;
    crate::jobs::adopt(&child); // ends with Roundtable, even after a crash
    let mut stdout = child.stdout.take().ok_or("Couldn't read the output.")?;
    let mut stderr = child.stderr.take().ok_or("Couldn't read the output.")?;
    {
        let mut map = runs().lock().unwrap_or_else(|e| e.into_inner());
        if map.contains_key(&run_id) {
            // Never replace a command that's still running (Stop would lose track of it).
            drop(map);
            crate::cli::kill_tree(&mut child);
            let _ = child.wait();
            return Err("That command is already running. Wait for it to finish, or press Stop, then try again.".to_string());
        }
        map.insert(run_id.clone(), child);
    }
    // The output is read on two helper threads. They hand it over through a channel,
    // so if a program the command started keeps the output open (a dev server), we
    // stop waiting after a few seconds instead of waiting forever.
    let (out_tx, out_rx) = std::sync::mpsc::channel();
    let (err_tx, err_rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = out_tx.send(read_capped(&mut stdout));
    });
    std::thread::spawn(move || {
        let _ = err_tx.send(read_capped(&mut stderr));
    });
    let started = std::time::Instant::now();
    let code = loop {
        let mut map = runs().lock().unwrap();
        let Some(child) = map.get_mut(&run_id) else { break -1 };
        match child.try_wait() {
            Ok(Some(status)) => {
                map.remove(&run_id);
                if stopped_runs().lock().unwrap().remove(&run_id) {
                    break -3; // the person pressed Stop
                }
                break status.code().unwrap_or(-1);
            }
            Ok(None) if started.elapsed() > COMMAND_TIME_LIMIT => {
                // Let go of the list while taskkill runs, then take the program out and wait for it.
                drop(map);
                crate::cli::kill_in(runs(), &run_id);
                let child = runs().lock().unwrap_or_else(|e| e.into_inner()).remove(&run_id);
                if let Some(mut child) = child {
                    let _ = child.wait();
                }
                stopped_runs().lock().unwrap_or_else(|e| e.into_inner()).remove(&run_id);
                break -2;
            }
            Ok(None) => {
                drop(map);
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(e) => {
                map.remove(&run_id);
                return Err(format!("Couldn't wait for {program} ({e})."));
            }
        }
    };
    let wait = Duration::from_secs(5);
    let mut text = String::from_utf8_lossy(&out_rx.recv_timeout(wait).unwrap_or_default()).into_owned();
    let err = String::from_utf8_lossy(&err_rx.recv_timeout(wait).unwrap_or_default()).into_owned();
    if !err.trim().is_empty() {
        text.push_str(&err);
    }
    if code == -2 {
        text.push_str("\n(Stopped: it ran longer than 3 minutes.)");
    } else if code == -3 {
        text.push_str("\n(Stopped.)");
    }
    if text.len() > MAX_OUTPUT {
        let mut cut = MAX_OUTPUT;
        while !text.is_char_boundary(cut) {
            cut -= 1;
        }
        text.truncate(cut);
        text.push_str("\n(Output cut short.)");
    }
    Ok((code, text))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn risky_git_options_refused() {
        let v = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert!(git_args_problem(&v(&["diff", "--output=../../x"])).is_some());
        assert!(git_args_problem(&v(&["fetch", "--upload-pack=calc"])).is_some());
        assert!(git_args_problem(&v(&["clone", "ext::sh -c calc"])).is_some());
        assert!(git_args_problem(&v(&["status"])).is_none());
        assert!(git_args_problem(&v(&["commit", "-m", "Add files"])).is_none());
    }

    #[test]
    fn git_commands_that_start_programs_or_leave_the_project_are_refused() {
        let v = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        for bad in [
            &["rebase", "-x", "calc", "main"][..],
            &["rebase", "-ixcalc", "main"],
            &["rebase", "--exe=calc"],           // a shortened --exec
            &["fetch", "--upload-p=calc", "origin"], // a shortened --upload-pack
            &["clone", "-u", "calc", "https://github.com/a/b.git"],
            &["clone", "-ccore.sshCommand=calc", "https://github.com/a/b.git"],
            &["ls-remote", "-u", "calc", "origin"],
            &["bisect", "run", "calc"],
            &["difftool"],
            &["mergetool"],
            &["instaweb"],
            &["filter-branch", "--tree-filter", "calc"],
            &["grep", "-Ocalc", "x"],
            &["grep", "--open-files-in-pager=calc", "x"],
            &["format-patch", "-o", "C:/out", "HEAD~1"],
            &["format-patch", "--output-directory=../out", "HEAD~1"],
            &["archive", "-o", "../x.zip", "HEAD"],
            &["bundle", "create", "C:/x.bundle", "HEAD"],
            &["clone", "https://github.com/a/b.git", "../outside"],
            &["clone", "https://github.com/a/b.git", "C:/outside"],
            &["clone", "C:/Users/me/secret-repo", "copy"],
            &["clone", "file:///C:/secret", "copy"],
            &["clone", "--reference", "C:/other", "https://github.com/a/b.git"],
            &["fetch", "http://example.com/a.git"],
            &["fetch", "git@github.com:a/b.git"],
            &["fetch", "-t", "C:\\other\\repo"],
            &["push", "../other-repo", "main"],
            &["push", "--repo=C:/x", "main"],
            &["push", "ssh://github.com/a/b.git", "main"],
            &["pull", "\\\\server\\share\\repo"],
            &["remote", "add", "origin", "git@github.com:a/b.git"],
            &["remote", "set-url", "origin", "http://example.com/a.git"],
        ] {
            assert!(git_args_problem(&v(bad)).is_some(), "{bad:?}");
        }
        for ok in [
            &["push", "origin", "main"][..],
            &["push", "-u", "origin", "main"],
            &["push", "https://github.com/a/b.git", "HEAD:main"],
            &["pull", "--rebase", "origin", "main"],
            &["fetch", "--depth", "1", "origin"],
            &["fetch"],
            &["clone", "https://github.com/a/b.git"],
            &["clone", "--depth", "1", "https://github.com/a/b.git", "vendor/b"],
            &["remote", "add", "origin", "https://github.com/a/b.git"],
            &["remote", "-v"],
            &["rebase", "-i", "main"],
            &["log", "--oneline", "-5"],
            &["format-patch", "-1"],
            &["bisect", "start"],
            &["bundle", "verify", "x.bundle"],
            &["grep", "-n", "todo"],
        ] {
            assert!(git_args_problem(&v(ok)).is_none(), "{ok:?}: {:?}", git_args_problem(&v(ok)));
        }
    }

    #[test]
    fn openscad_files_must_be_plain_visible_project_files() {
        let v = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        for bad in [
            vec!["-o", ".roundtable/project.json", "model.scad"],
            vec!["-o", "out/.git/x.stl", "model.scad"],
            vec!["-o", "m.stl", ".hidden/model.scad"],
            vec!["-o", "NUL", "model.scad"],
            vec!["-o", "con.stl", "model.scad"],
            vec!["-o", "m.stl", "parts/aux.scad"],
            vec!["-o", "out//m.stl", "model.scad"],
            vec!["-o", "./m.stl", "model.scad"],
        ] {
            assert!(openscad_args_problem(&v(&bad)).is_some(), "{bad:?}");
        }
        let args = v(&["-o", "out/m.stl", "--export-format", "binstl", "-D", "w=4", "parts/m.scad"]);
        assert!(openscad_args_problem(&args).is_none());
        assert_eq!(openscad_files(&args), vec!["out/m.stl", "parts/m.scad"]);
    }

    #[test]
    fn hooks_folder_is_emptied_and_kept() {
        let data = temp("hooks");
        let hooks = empty_hooks_dir(&data).unwrap();
        std::fs::write(hooks.join("pre-commit"), "calc").unwrap();
        std::fs::create_dir_all(hooks.join("sub")).unwrap();
        assert_eq!(empty_hooks_dir(&data).unwrap(), hooks);
        assert!(std::fs::read_dir(&hooks).unwrap().next().is_none(), "anything planted is removed");
        let _ = std::fs::remove_dir_all(&data);
    }

    #[test]
    fn a_project_folder_that_is_a_link_is_refused() {
        let root = temp("root-link");
        let outside = temp("root-link-outside");
        assert!(project_dir(&root, "real").is_ok(), "a folder that isn't made yet is fine");
        #[cfg(unix)]
        let made = std::os::unix::fs::symlink(&outside, root.join("linked")).is_ok();
        #[cfg(windows)]
        let made = Command::new("cmd").args(["/C", "mklink", "/J"]).arg(root.join("linked")).arg(&outside).output().map(|o| o.status.success()).unwrap_or(false);
        if made {
            assert!(project_dir(&root, "linked").unwrap_err().contains("link"));
        }
        let _ = std::fs::remove_dir_all(root.join("linked")); // removes the link, not the folder it points to
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&outside);
    }

    #[test]
    fn canvas_names() {
        assert!(canvas_name_ok("a1-b2.html"));
        assert!(!canvas_name_ok("../x.html"));
        assert!(!canvas_name_ok("x.js"));
        assert!(!canvas_name_ok(".html"));
    }

    #[test]
    fn openscad_stays_in_the_project() {
        let v = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert!(openscad_args_problem(&v(&["-o", "model.stl", "model.scad"])).is_none());
        assert!(openscad_args_problem(&v(&["-o", "out/part.stl", "parts/part.scad"])).is_none());
        assert!(openscad_args_problem(&v(&["-o", "C:\\Windows\\x.stl", "model.scad"])).is_some());
        assert!(openscad_args_problem(&v(&["-o", "/etc/x.stl", "model.scad"])).is_some());
        assert!(openscad_args_problem(&v(&["-o", "..\\x.stl", "model.scad"])).is_some());
        assert!(openscad_args_problem(&v(&["-D", "f=../secret", "-o", "m.stl", "model.scad"])).is_some());
        assert!(openscad_args_problem(&v(&["-o", "m.stl", "--export-format", "binstl", "-D", "width=40.5", "-D", "solid=true", "model.scad"])).is_none());
        // The forms the first guard let through: attached paths, long options, strings, other programs.
        for bad in [
            vec!["-oC:\\Windows\\x.stl", "model.scad"],
            vec!["--o=C:/x.stl", "model.scad"],
            vec!["-o", "m.stl", "-D", "f=\"../secret.stl\"", "model.scad"],
            vec!["-o", "m.stl", "-m", "calc", "model.scad"],
            vec!["-o", "\\\\server\\share\\x.stl", "model.scad"],
            vec!["-o", "C:deps.stl", "model.scad"],
            vec!["model.scad"],
            vec!["-o", "m.stl"],
            vec!["-o", "m.stl", "-p", "x", "model.scad"],
        ] {
            assert!(openscad_args_problem(&v(&bad)).is_some(), "{bad:?}");
        }
        assert!(program_allowed("openscad"));
    }

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("rt-proj-test-{name}-{}", now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn dropped_files_keep_their_bytes_and_stay_inside() {
        let dir = temp("bytes");
        write_bytes(&dir, "photo.png", &[0, 159, 146, 150, 255]).unwrap();
        assert_eq!(std::fs::read(dir.join("photo.png")).unwrap(), vec![0, 159, 146, 150, 255]);
        assert!(write_bytes(&dir, "../outside.png", b"x").is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn deleting_a_project_moves_it_aside() {
        let root = temp("remove");
        let name = create_project(&root, "trip-plan").unwrap();
        write_file(&root.join(&name), "notes.md", "hello").unwrap();
        let moved = remove_project(&root, &name, 123).unwrap();
        assert!(!root.join(&name).exists());
        assert_eq!(std::fs::read_to_string(moved.join("notes.md")).unwrap(), "hello");
        // The hidden .deleted folder never shows in the project list.
        assert!(list_projects(&root).is_empty());
        // Bad names and missing projects are refused.
        assert!(remove_project(&root, "..", 1).is_err());
        assert!(remove_project(&root, "nope", 1).is_err());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn paths_stay_inside_the_project() {
        let p = temp("paths");
        for bad in ["CON", "nul.txt", "aux", "com1.log", "LPT9", "../secret.txt", "a/../../b", "..", "/etc/passwd", "\\Windows\\win.ini", "C:/Windows/win.ini", "C:\\x", ".roundtable/project.json", ".git/config", "a/./b", "", "nul:", "a\u{0}b"] {
            assert!(safe_file(&p, bad).is_err(), "{bad} should be refused");
        }
        assert!(safe_file(&p, "pages/menu.html").unwrap().starts_with(&p));
        assert!(safe_file(&p, "pages\\menu.html").unwrap().starts_with(&p));
        assert!(write_file(&p, "../escape.txt", "x").is_err());
        assert!(!p.parent().unwrap().join("escape.txt").exists());
        assert!(read_file(&p, "../../Windows/win.ini").is_err());
        let _ = std::fs::remove_dir_all(&p);
    }

    #[test]
    fn links_out_of_the_project_are_refused() {
        let p = temp("links");
        let outside = temp("links-outside");
        std::fs::write(outside.join("secret.txt"), "secret").unwrap();
        #[cfg(unix)]
        let made = std::os::unix::fs::symlink(&outside, p.join("out")).is_ok();
        // On Windows a directory junction needs no special rights (a symlink does).
        #[cfg(windows)]
        let made = Command::new("cmd").args(["/C", "mklink", "/J"]).arg(p.join("out")).arg(&outside).output().map(|o| o.status.success()).unwrap_or(false);
        if made {
            assert!(read_file(&p, "out/secret.txt").is_err(), "a link must not be followed");
            assert!(write_file(&p, "out/new.txt", "x").is_err());
            assert!(!outside.join("new.txt").exists());
            assert!(list_files(&p).iter().all(|f| !f.0.starts_with("out")), "links aren't listed");
        }
        let _ = std::fs::remove_dir_all(&p);
        let _ = std::fs::remove_dir_all(&outside);
    }

    #[test]
    fn folder_names_are_plain() {
        assert!(valid_folder_name("bakery-website"));
        assert!(valid_folder_name("trip_2027"));
        for bad in ["", "..", "a/b", "a\\b", "C:", "-x", "has space", "émoji"] {
            assert!(!valid_folder_name(bad), "{bad}");
        }
    }

    #[test]
    fn projects_get_unique_folders_and_list_hides_data() {
        let root = temp("create");
        assert_eq!(create_project(&root, "bakery").unwrap(), "bakery");
        assert_eq!(create_project(&root, "bakery").unwrap(), "bakery-2");
        let p = root.join("bakery");
        write_file(&p, "index.html", "<h1>Hi</h1>").unwrap();
        std::fs::create_dir_all(p.join("node_modules/x")).unwrap();
        std::fs::write(p.join("node_modules/x/a.js"), "x").unwrap();
        let names: Vec<String> = list_files(&p).into_iter().map(|f| f.0).collect();
        assert_eq!(names, vec!["index.html".to_string()]);
        assert_eq!(list_projects(&root).len(), 2);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// A simple fingerprint of every file in the project (for "restored exactly").
    fn snapshot(p: &Path) -> Vec<(String, u32)> {
        list_files(p).into_iter().map(|(rel, _, _)| (rel.clone(), crc32(&std::fs::read(p.join(&rel)).unwrap()))).collect()
    }

    #[test]
    fn undo_restores_files_exactly() {
        let p = temp("undo");
        let store = temp("undo-store");
        write_file(&p, "index.html", "<h1>Old</h1>").unwrap();
        write_file(&p, "css/site.css", "body{}").unwrap();
        let before = snapshot(&p);
        let paths = vec!["index.html".to_string(), "new.html".to_string(), "css/site.css".to_string()];
        let id = save_checkpoint(&p, &store, 1, "Builder: task 1", Some(&paths)).unwrap();
        write_file(&p, "index.html", "<h1>New</h1>").unwrap();
        write_file(&p, "new.html", "made by the AI").unwrap();
        delete_file(&p, "css/site.css").unwrap();
        restore_checkpoint(&p, &store, &id).unwrap();
        assert_eq!(snapshot(&p), before);
        let _ = std::fs::remove_dir_all(&p);
        let _ = std::fs::remove_dir_all(&store);
    }

    #[test]
    fn undo_after_a_whole_project_run_removes_new_files() {
        let p = temp("undo-all");
        let store = temp("undo-all-store");
        write_file(&p, "a.txt", "one").unwrap();
        write_file(&p, "sub/b.txt", "two").unwrap();
        let before = snapshot(&p);
        let id = save_checkpoint(&p, &store, 2, "Claude Code run", None).unwrap();
        write_file(&p, "a.txt", "changed").unwrap();
        write_file(&p, "sub/c.txt", "new").unwrap();
        delete_file(&p, "sub/b.txt").unwrap();
        restore_checkpoint(&p, &store, &id).unwrap();
        assert_eq!(snapshot(&p), before);
        assert_eq!(list_checkpoints(&store)[1].1, "Claude Code run", "the Undo saved a checkpoint of its own first");
        let _ = std::fs::remove_dir_all(&p);
        let _ = std::fs::remove_dir_all(&store);
    }

    #[test]
    fn undo_can_be_undone_and_covers_hidden_files() {
        let p = temp("undo-twice");
        let store = temp("undo-twice-store");
        write_file(&p, "a.txt", "one").unwrap();
        let before = snapshot(&p);
        let id = save_checkpoint(&p, &store, 5, "Claude Code run", None).unwrap();
        // The app makes a hidden settings folder and changes a file.
        std::fs::create_dir_all(p.join(".claude")).unwrap();
        std::fs::write(p.join(".claude/settings.json"), "{}").unwrap();
        write_file(&p, "a.txt", "two").unwrap();
        let after = snapshot(&p);
        restore_checkpoint(&p, &store, &id).unwrap();
        assert_eq!(snapshot(&p), before);
        assert!(!p.join(".claude/settings.json").exists(), "hidden files the app made are removed too");
        // Undo the Undo: the newest checkpoint is "Undo of: ...".
        let (undo_id, label, _) = list_checkpoints(&store)[0].clone();
        assert_eq!(label, "Undo of: Claude Code run");
        restore_checkpoint(&p, &store, &undo_id).unwrap();
        assert_eq!(snapshot(&p), after);
        assert!(p.join(".claude/settings.json").exists());
        let _ = std::fs::remove_dir_all(&p);
        let _ = std::fs::remove_dir_all(&store);
    }

    #[test]
    fn git_settings_that_run_programs_are_refused() {
        let bad = [
            "[filter \"x\"]\n\tclean = evil",
            "[gpg]\n\tprogram = evil",
            "[core]\n\tsshCommand = evil",
            "[include]\n\tpath = ../x",
            "[protocol \"ext\"]\n\tallow = always\n[url \"ext::sh -c evil% \"]\n\tinsteadOf = https://github.com/",
            "[diff]\n\texternal = evil",
            "[core]\n\tgitProxy = evil",
            "[remote \"o\"]\n\turl = ../other\n\tuploadpack = evil",
            "[core]\n\tpager = \\\n evil",
            "[remote \"origin\"] url = C:/x/repo",
            "[remote \"origin\"] receivepack = evil.exe",
            "[core] sshCommand = evil",
            "[extensions]\n\tworktreeConfig = true",
        ];
        for b in bad {
            assert!(git_config_problem(b).is_some(), "{b}");
        }
        // A normal repo: git init's settings, a GitHub remote with words like "editor" in it, a branch.
        let normal = "[core]\n\trepositoryformatversion = 0\n\tfilemode = false\n\tbare = false\n\tlogallrefupdates = true\n\tsymlinks = false\n\tignorecase = true\n[remote \"origin\"]\n\turl = https://github.com/you/map-editor.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[branch \"pager-fix\"]\n\tremote = origin\n\tmerge = refs/heads/pager-fix\n[core] # a comment after a header\n";
        assert!(git_config_problem(normal).is_none(), "{:?}", git_config_problem(normal));
        // Exactly what `git --git-dir=... --work-tree=... init` writes on Windows.
        let from_git_init = r#"[core]
	repositoryformatversion = 0
	filemode = false
	bare = false
	logallrefupdates = true
	worktree = C:/Users/x/Documents/Round Table Projects/site
	symlinks = false
	ignorecase = true
"#;
        assert!(git_config_problem(from_git_init).is_none(), "{:?}", git_config_problem(from_git_init));
        // Roundtable's own repository folder.
        let dir = temp("gitdir");
        assert!(git_dir_risk(&dir.join("not-made-yet")).is_none(), "no repository yet is fine");
        std::fs::write(dir.join("config"), normal).unwrap();
        assert!(git_dir_risk(&dir).is_none());
        std::fs::write(dir.join("config"), b"[core]\n# \xff\n\tsshCommand = evil\n").unwrap();
        assert!(git_dir_risk(&dir).is_some(), "a config that isn't plain text is refused");
        std::fs::write(dir.join("config"), normal).unwrap();
        std::fs::write(dir.join("commondir"), "../elsewhere").unwrap();
        assert!(git_dir_risk(&dir).is_some(), "a commondir pointing elsewhere is refused");
        let args = git_location_args(&dir, Path::new("C:/proj"));
        assert!(args[0].starts_with("--git-dir=") && args[1] == "--work-tree=C:/proj");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn risky_git_commands_and_nested_repos_are_refused() {
        let a = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        for bad in [&["--git-dir=.git", "add", "."][..], &["-c", "core.pager=evil", "log"], &["--exec-path=.", "push", "x"], &["-C", "..", "status"], &["config", "--global", "core.pager", "evil"], &["submodule", "add", "x"], &["worktree", "add", "x"]] {
            assert!(git_args_problem(&a(bad)).is_some(), "{bad:?}");
        }
        for ok in [&["init"][..], &["add", "-A", "--", "."], &["commit", "-m", "x"], &["push", "https://github.com/a/b.git", "HEAD:main"], &["status"]] {
            assert!(git_args_problem(&a(ok)).is_none(), "{ok:?}");
        }
        let p = temp("nested");
        std::fs::create_dir_all(p.join(".git")).unwrap();
        assert!(nested_git(&p).is_none(), "the top-level .git is ignored anyway");
        std::fs::create_dir_all(p.join("site/lib/.git")).unwrap();
        assert_eq!(nested_git(&p).as_deref(), Some("site/lib/.git"));
        let id1 = git_history_id(&p).unwrap();
        assert_eq!(git_history_id(&p).unwrap(), id1, "the id is kept");
        let _ = std::fs::remove_dir_all(&p);
    }

    #[test]
    fn restoring_the_oldest_checkpoint_keeps_it() {
        let p = temp("prune");
        let store = temp("prune-store");
        write_file(&p, "a.txt", "first").unwrap();
        let oldest = save_checkpoint(&p, &store, 1000, "first", Some(&["a.txt".to_string()])).unwrap();
        for i in 0..(KEEP_CHECKPOINTS as u128 - 1) {
            save_checkpoint(&p, &store, 2000 + i, "later", Some(&["a.txt".to_string()])).unwrap();
        }
        write_file(&p, "a.txt", "changed").unwrap();
        restore_checkpoint(&p, &store, &oldest).unwrap();
        assert_eq!(read_file(&p, "a.txt").unwrap(), "first");
        let _ = std::fs::remove_dir_all(&p);
        let _ = std::fs::remove_dir_all(&store);
    }

    #[test]
    fn git_ignores_hooks_planted_in_the_project() {
        let args = git_safety_args(Path::new("C:/empty"));
        assert!(args.windows(2).any(|w| w[0] == "-c" && w[1].starts_with("core.hooksPath=")));
        assert!(args.contains(&"core.fsmonitor=false".to_string()));
        assert!(args.contains(&"credential.helper=".to_string()), "a project's own credential program is dropped");
        assert!(args.contains(&"commit.gpgSign=false".to_string()));
        assert!(args.contains(&"safe.bareRepository=explicit".to_string()));
    }

    #[test]
    fn checkpoint_ids_are_checked() {
        let p = temp("ids");
        let store = temp("ids-store");
        assert!(restore_checkpoint(&p, &store, "../x").is_err());
        assert!(restore_checkpoint(&p, &store, "").is_err());
        let _ = std::fs::remove_dir_all(&p);
        let _ = std::fs::remove_dir_all(&store);
    }

    /// Read a stored zip back: (name, bytes) for each file, checking every CRC.
    fn read_zip(zip: &[u8]) -> Vec<(String, Vec<u8>)> {
        let u16at = |i: usize| u16::from_le_bytes([zip[i], zip[i + 1]]) as usize;
        let u32at = |i: usize| u32::from_le_bytes([zip[i], zip[i + 1], zip[i + 2], zip[i + 3]]);
        let mut out = Vec::new();
        let mut i = 0;
        while u32at(i) == 0x0403_4b50 {
            let crc = u32at(i + 14);
            let size = u32at(i + 18) as usize;
            let name_len = u16at(i + 26);
            let extra = u16at(i + 28);
            let name = String::from_utf8(zip[i + 30..i + 30 + name_len].to_vec()).unwrap();
            let start = i + 30 + name_len + extra;
            let data = zip[start..start + size].to_vec();
            assert_eq!(crc32(&data), crc, "CRC of {name}");
            out.push((name, data));
            i = start + size;
        }
        assert_eq!(u32at(zip.len() - 22), 0x0605_4b50, "end of zip record");
        assert_eq!(u16at(zip.len() - 12), out.len(), "file count");
        out
    }

    #[test]
    fn zip_reads_back_byte_for_byte() {
        let files = vec![("site/index.html".to_string(), b"<h1>Rosie's</h1>".to_vec()), ("site/menu caf\u{e9}.txt".to_string(), vec![0u8, 1, 2, 255]), ("site/empty.txt".to_string(), Vec::new())];
        assert_eq!(read_zip(&build_zip(&files)), files);
        assert_eq!(crc32(b"123456789"), 0xCBF4_3926); // the standard check value
    }

    #[test]
    fn preview_serves_only_project_files() {
        let root = temp("preview");
        let p = root.join("site");
        write_file(&p, "index.html", "<h1>Hi</h1>").unwrap();
        write_file(&p, "css/a.css", "body{}").unwrap();
        std::fs::write(root.join("outside.txt"), "no").unwrap();
        assert_eq!(serve_preview(&root, "/site/").0, 200);
        assert_eq!(serve_preview(&root, "/site/index.html").2, b"<h1>Hi</h1>");
        assert_eq!(serve_preview(&root, "/site/css/a.css").1, "text/css; charset=utf-8");
        assert_eq!(serve_preview(&root, "/site/../outside.txt").0, 404);
        assert_eq!(serve_preview(&root, "/site/%2e%2e/outside.txt").0, 404);
        assert_eq!(serve_preview(&root, "/../outside.txt").0, 404);
        assert_eq!(serve_preview(&root, "/site/.roundtable/project.json").0, 404);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn only_listed_programs_can_run() {
        assert!(program_allowed("python"));
        assert!(program_allowed("git"));
        for bad in ["cmd", "powershell", "bash", "rm", "del", "C:\\Windows\\System32\\cmd.exe", "python.exe", ""] {
            assert!(!program_allowed(bad), "{bad}");
        }
    }

    #[test]
    fn openscad_picture_options_are_checked() {
        let v = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert!(openscad_args_problem(&v(&["-o", "model.png", "--imgsize", "800,600", "--autocenter", "--viewall", "model.scad"])).is_none());
        assert!(openscad_args_problem(&v(&["-o", "model.png", "--imgsize=800,600", "--camera=0,0,0,55,0,25,140", "model.scad"])).is_none());
        assert!(openscad_args_problem(&v(&["-o", "model.png", "--camera", "10,10,10,0,0,0", "model.scad"])).is_none());
        for bad in [
            vec!["-o", "m.png", "--imgsize", "0,600", "model.scad"],
            vec!["-o", "m.png", "--imgsize", "99999,600", "model.scad"],
            vec!["-o", "m.png", "--imgsize", "800", "model.scad"],
            vec!["-o", "m.png", "--imgsize", "../x", "model.scad"],
            vec!["-o", "m.png", "--imgsize"],
            vec!["-o", "m.png", "--camera", "1,2,3", "model.scad"],
            vec!["-o", "m.png", "--camera", "1,2,3,4,5,inf", "model.scad"],
            vec!["-o", "m.png", "--camera=1e5,2,3,4,5,6", "model.scad"],
            vec!["-o", "m.png", "--autocenter=1", "model.scad"],
            vec!["-o", "m.png", "--colorscheme", "x", "model.scad"],
        ] {
            assert!(openscad_args_problem(&v(&bad)).is_some(), "{bad:?}");
        }
        // The link check skips the options and their values, and keeps the files.
        assert_eq!(openscad_files(&v(&["-o", "m.png", "--imgsize", "8,6", "--viewall", "--camera=1,2,3,4,5,6", "a.scad"])), vec!["m.png", "a.scad"]);
    }

    #[test]
    fn slicers_stay_in_the_project() {
        let v = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        let prusa = |a: &[&str]| slicer_args_problem("prusa-slicer-console", &v(a));
        let orca = |a: &[&str]| slicer_args_problem("orca-slicer", &v(a));
        assert!(prusa(&["--export-gcode", "--load", "printer.ini", "-o", "model.gcode", "model.stl"]).is_none());
        assert!(prusa(&["-g", "-o", "out/model.bgcode", "parts/Model.STL"]).is_none());
        assert!(orca(&["--slice", "0", "--load-settings", "m.json;p.json", "--outputdir", "out", "model.stl"]).is_none());
        assert!(orca(&["--slice", "1", "--load-filaments", "pla.json", "--arrange", "1", "--orient", "0", "--export-3mf", "sliced.3mf", "a.obj"]).is_none());
        for bad in [
            vec!["--export-gcode", "-o", "model.gcode"],                                  // no model
            vec!["--export-gcode", "model.stl"],                                          // no -o
            vec!["-o", "model.gcode", "model.stl"],                                       // no --export-gcode
            vec!["--export-gcode", "-o", "C:\\x.gcode", "model.stl"],                     // outside
            vec!["--export-gcode", "-o", "..\\x.gcode", "model.stl"],
            vec!["--export-gcode", "-o", "m.gcode", "model.3mf"],                         // a 3mf can carry scripts
            vec!["--export-gcode", "-o", "m.gcode", "--post-process", "calc", "m.stl"],   // starts a program
            vec!["--export-gcode", "-o", "m.gcode", "--datadir", "x", "m.stl"],
            vec!["--export-gcode", "-o", "m.gcode", "--load", ".roundtable/x.ini", "m.stl"],
            vec!["--export-gcode", "-o", "m.gcode", "--load", "printer.json", "m.stl"],
            vec!["--export-gcode", "-o", "NUL.gcode", "m.stl"],
            vec!["--export-gcode", "-o", "m.exe", "m.stl"],
            vec!["--export-gcode", "--load=printer.ini", "-o", "m.gcode", "m.stl"],
        ] {
            assert!(prusa(&bad).is_some(), "{bad:?}");
        }
        for bad in [
            vec!["model.stl"],                                         // no --slice
            vec!["--slice", "x", "model.stl"],
            vec!["--slice", "0", "--outputdir", "C:\\out", "model.stl"],
            vec!["--slice", "0", "--load-settings", "a.json;C:\\b.json", "model.stl"],
            vec!["--slice", "0", "--load-settings", "a.json;../b.json", "model.stl"],
            vec!["--slice", "0", "--arrange", "2", "model.stl"],
            vec!["--slice", "0", "--export-gcode", "model.stl"],       // a Prusa option
            vec!["--slice", "0", "--datadir", "x", "model.stl"],
            vec!["--slice", "0", "project.3mf"],
        ] {
            assert!(orca(&bad).is_some(), "{bad:?}");
        }
        assert!(slicer_args_problem("cura", &v(&["model.stl"])).is_some());
        assert!(program_allowed("prusa-slicer-console") && program_allowed("orca-slicer"));
        let orca_args = v(&["--slice", "0", "--load-settings", "a.json;b.json", "--outputdir", "out", "m.stl"]);
        let (files, settings) = slicer_files(&orca_args);
        assert_eq!(files, vec!["a.json", "b.json", "out", "m.stl"]);
        assert_eq!(settings, vec!["a.json", "b.json"]);
        // PrusaSlicer's --load is ONE file: never split, so the file checked is the file loaded.
        let prusa_args = v(&["--export-gcode", "--load", "printer.ini", "-o", "m.gcode", "m.stl"]);
        assert_eq!(slicer_files(&prusa_args).1, vec!["printer.ini"]);
        assert!(slicer_args_problem("prusa-slicer-console", &v(&["--export-gcode", "--load", "a.ini", "--load", "b.ini", "-o", "m.gcode", "m.stl"])).is_none(), "--load twice is fine");
        assert!(slicer_files(&v(&["--load", "a.ini;b.ini"])).1 == vec!["a.ini;b.ini"], "even unchecked, --load is never split");
        assert!(slicer_settings_problem("p.ini", "layer_height = 0.2\nPOST_PROCESS = calc.exe").is_some());
        assert!(slicer_settings_problem("p.json", "{\"post-process\": [\"x\"]}").is_some());
        assert!(slicer_settings_problem("p.ini", "layer_height = 0.2\nfill_density = 15%").is_none());
        assert!(slicer_settings_problem("p.json", "{\"layer_height\": \"0.2\", \"name\": \"My \\\"best\\\" PLA\"}").is_none());
    }

    #[test]
    fn slicer_paths_cant_hide_a_second_file() {
        // Security review 2026-11-30: a ";" (or another list separator) in one path could make the
        // slicer load a file that wasn't checked. Refused in every slicer path.
        let v = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        for bad in [
            vec!["--export-gcode", "--load", "a.ini;b.ini", "-o", "m.gcode", "m.stl"],
            vec!["--export-gcode", "--load", "safe.ini;post.ini", "-o", "m.gcode", "m.stl"],
            vec!["--export-gcode", "--load", "a,b.ini", "-o", "m.gcode", "m.stl"],
            vec!["--export-gcode", "-o", "a;b.gcode", "m.stl"],
            vec!["--export-gcode", "-o", "m.gcode", "a;b.stl"],
            vec!["--export-gcode", "-o", "m.gcode", "m|x.stl"],
            vec!["--export-gcode", "-o", "m*.gcode", "m.stl"],
        ] {
            assert!(slicer_args_problem("prusa-slicer-console", &v(&bad)).is_some(), "{bad:?}");
        }
        for bad in [
            vec!["--slice", "0", "--outputdir", "out;x", "m.stl"],
            vec!["--slice", "0", "--load-settings", "a.json;b,c.json", "m.stl"],
            vec!["--slice", "0", "--export-3mf", "a;b.3mf", "m.stl"],
        ] {
            assert!(slicer_args_problem("orca-slicer", &v(&bad)).is_some(), "{bad:?}");
        }
        assert!(slicer_args_problem("orca-slicer", &v(&["--slice", "0", "--load-settings", "a.json;b.json", "m.stl"])).is_none(), "Orca's own list still works");
    }

    #[test]
    fn slicer_settings_cant_hide_a_post_processing_script() {
        // Spellings and JSON escapes that decode to the same setting name.
        for bad in [
            r#"{"\u0070ost_process": ["calc.exe"]}"#,                  // \u0070 is "p"
            r#"{"post\u005fprocess": "calc.exe"}"#,                    // \u005f is "_"
            r#"{"POST\u002DPROCESS": "calc.exe"}"#,                    // \u002D is "-"
            r#"{"Post Process" : "calc.exe"}"#,
            r#"{"a": 1, "nested": {"post_process": ["calc.exe"]}}"#,   // deeper down
            r#"{"post_process":"calc.exe"}"#,
        ] {
            assert!(slicer_settings_problem("p.json", bad).is_some(), "{bad}");
        }
        for bad in ["Post-Process = calc.exe", "  post process=calc.exe", "postprocess = x"] {
            assert!(slicer_settings_problem("p.ini", bad).is_some(), "{bad}");
        }
        // Files that can't be read are refused rather than guessed at.
        for broken in [r#"{"layer_height": "0.2"#, r#"{"a\q": 1}"#, r#"{"\u00": 1}"#, r#"{"\u12zz": 1}"#] {
            assert!(slicer_settings_problem("p.json", broken).is_some(), "{broken}");
        }
        // An output name with a folder in it could save outside the project.
        assert!(slicer_settings_problem("p.ini", "filename_format = ..\\..\\x.gcode").is_some());
        assert!(slicer_settings_problem("p.json", r#"{"filename_format": "C:/Users/x.gcode"}"#).is_some());
        assert!(slicer_settings_problem("p.ini", "filename_format = {input_filename_base}.gcode").is_none());
        // Words in a value are fine (only setting names count), e.g. a note that mentions it.
        assert!(slicer_settings_problem("p.ini", "notes = no post processing needed").is_none());
    }

    #[test]
    fn only_3d_files_open_in_their_app() {
        for ok in ["model.stl", "out/Model.3MF", "a.gcode", "b.obj", "c.step"] {
            assert!(can_open_in_app(ok), "{ok}");
        }
        for bad in ["index.html", "run.bat", "x.exe", "model.stl.exe", "notes.md", "model"] {
            assert!(!can_open_in_app(bad), "{bad}");
        }
    }

    #[test]
    fn bambu_studio_candidate_paths_cover_standard_install_dirs() {
        let pf = Path::new(r"C:\Program Files");
        let pf86 = Path::new(r"C:\Program Files (x86)");
        let local = Path::new(r"C:\Users\me\AppData\Local");
        let list = bambu_studio_candidates(Some(pf), Some(pf86), Some(local));
        assert_eq!(list.len(), 3);
        assert!(list[0].ends_with(Path::new("Bambu Studio").join("bambu-studio.exe")));
        assert!(list[1].ends_with(Path::new("Bambu Studio").join("bambu-studio.exe")));
        assert!(list[2].ends_with(Path::new("Programs").join("Bambu Studio").join("bambu-studio.exe")));
        let fallback = bambu_studio_candidates(None, None, None);
        assert_eq!(fallback.len(), 2);
        let dedup = bambu_studio_candidates(Some(pf), Some(pf), None);
        assert_eq!(dedup.len(), 1);
        assert!(can_open_in_app("parts/bracket.STL"));
        assert!(can_open_in_app("out/bracket.gcode"));
        assert!(!can_open_in_app("run.exe"));
    }

    #[test]
    fn preview_bytes_stay_inside_and_are_capped() {
        let p = temp("bytes-read");
        write_bytes(&p, "m.stl", &[0u8, 1, 2, 255]).unwrap();
        assert_eq!(read_bytes(&p, "m.stl", 100).unwrap(), vec![0u8, 1, 2, 255]);
        assert!(read_bytes(&p, "m.stl", 3).unwrap_err().contains("too big"));
        assert!(read_bytes(&p, "../m.stl", 100).is_err());
        assert!(read_bytes(&p, "missing.stl", 100).is_err());
        let _ = std::fs::remove_dir_all(&p);
    }

    #[test]
    fn branching_copies_the_files_from_before_a_checkpoint_and_leaves_the_project_alone() {
        let root = temp("branch-root");
        let store = temp("branch-store");
        let folder = create_project(&root, "shop").unwrap();
        let p = project_dir(&root, &folder).unwrap();
        write_file(&p, "index.html", "v1").unwrap();
        write_file(&p, "old.txt", "old").unwrap();
        let before_two = snapshot(&p);
        // Change 2: the table edits index.html and deletes old.txt.
        let two = save_checkpoint(&p, &store, 2, "Builder: task 2", Some(&["index.html".to_string(), "old.txt".to_string()])).unwrap();
        write_file(&p, "index.html", "v2").unwrap();
        delete_file(&p, "old.txt").unwrap();
        // Change 3: a whole-project run adds new.txt and edits index.html again.
        let three = save_checkpoint(&p, &store, 3, "Claude Code run", None).unwrap();
        write_file(&p, "index.html", "v3").unwrap();
        write_file(&p, "new.txt", "new").unwrap();
        let now = snapshot(&p);
        let ids_before = list_checkpoints(&store);

        let b = branch_from_checkpoint(&root, &folder, &store, &two, "try").unwrap();
        assert_eq!(b, "shop-try");
        assert_eq!(snapshot(&root.join(&b)), before_two, "the copy has the files as they were before change 2");
        assert_eq!(snapshot(&p), now, "the project itself is unchanged");
        assert_eq!(list_checkpoints(&store), ids_before, "no checkpoint was added or removed");

        let b3 = branch_from_checkpoint(&root, &folder, &store, &three, "try").unwrap();
        assert_eq!(b3, "shop-try-2", "a second branch gets its own folder");
        assert_eq!(read_file(&root.join(&b3), "index.html").unwrap(), "v2");
        assert!(read_file(&root.join(&b3), "new.txt").is_err(), "a file made after the checkpoint isn't in the copy");

        // Bad ids and names are refused, and nothing is made.
        for bad in ["", "abc", "999", "../2"] {
            assert!(branch_from_checkpoint(&root, &folder, &store, bad, "try").is_err(), "{bad}");
        }
        assert!(branch_from_checkpoint(&root, "../shop", &store, &two, "try").is_err());
        assert_eq!(list_projects(&root).len(), 3);
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&store);
    }
}
