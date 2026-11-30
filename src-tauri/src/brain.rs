// brain.rs – the table's notes ("second brain"): a folder of plain Markdown
// files in Documents\Round Table Brain, readable and editable in Notepad.
//
// Phase 1 of the rework only creates the folder and its starter files. Files
// that already exist are NEVER overwritten, so the person's edits are safe.

use std::path::{Path, PathBuf};
use tauri::Manager;

pub const FOLDER_NAME: &str = "Round Table Brain";

/// Starter files: (path inside the brain, text). Windows line endings so Notepad shows them right.
const STARTER_FILES: &[(&str, &str)] = &[
    (
        "map.md",
        "# Map\r\n\r\nThe front door of the table's notes. Every AI at the table reads this first, so keep it short and link out to the rest.\r\n\r\n## Who I am\r\n\r\n(Write a line or two about yourself and how you like answers.)\r\n\r\n## What matters now\r\n\r\n(Your current projects or goals.)\r\n\r\n## Where things live\r\n\r\n- me/ : your preferences, writing voice and rules\r\n- projects/ : one folder per project (goal, decisions, progress)\r\n- skills/ : reusable instructions; each one becomes a /command\r\n- learnings.md : what worked, with the date and the project\r\n- corrections.md : fixes you made, so the same mistake isn't repeated\r\n- changelog.md : every change to these notes, and who approved it\r\n",
    ),
    ("learnings.md", "# Learnings\r\n\r\nWhat worked, with the date and the project it came from.\r\n"),
    ("corrections.md", "# Corrections\r\n\r\nFixes you made to an AI's work, so the table doesn't repeat the mistake.\r\n"),
    ("changelog.md", "# Changelog\r\n\r\nEvery change to these notes: what, which seat, when, and who approved it.\r\n"),
    ("me/README.md", "# About me\r\n\r\nYour preferences, writing voice and rules (for example: \"explain simply\").\r\n"),
    ("projects/README.md", "# Projects\r\n\r\nOne folder per project: goal, decisions.md, progress.md and done checks.\r\n"),
    ("skills/README.md", "# Skills\r\n\r\nReusable instructions. Each file here becomes a /command in the message box.\r\n"),
];

/// Create any missing folders and starter files. Never touches a file that exists.
pub fn ensure_brain(root: &Path) -> Result<(), String> {
    for (rel, text) in STARTER_FILES {
        let path = root.join(rel);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("Couldn't make the notes folder ({e})."))?;
        }
        if !path.exists() {
            std::fs::write(&path, text).map_err(|e| format!("Couldn't write {rel} ({e})."))?;
        }
    }
    Ok(())
}

/// The brain folder: Documents\Round Table Brain.
fn brain_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let docs: PathBuf = app.path().document_dir().map_err(|_| "Couldn't find your Documents folder.".to_string())?;
    Ok(docs.join(FOLDER_NAME))
}

/// Make the brain folder in Documents (if needed) and return its full path.
#[tauri::command]
pub fn brain_init(app: tauri::AppHandle) -> Result<String, String> {
    let root = brain_root(&app)?;
    ensure_brain(&root)?;
    Ok(root.to_string_lossy().into_owned())
}

/// Most files the list returns, so a huge folder can't slow the app down.
const MAX_FILES: usize = 500;
/// Largest note the app reads or writes (1 MB). Notes are meant to be short.
const MAX_BYTES: u64 = 1_000_000;

/// Turn "projects/bakery/goal.md" into a full path inside `root`, or refuse.
/// Only plain names joined by / or \ are allowed (no "..", no "C:", no leading slash),
/// and the file must end in .md. The same rules are in src/lib/brain/paths.js.
pub fn safe_join(root: &Path, rel: &str) -> Result<PathBuf, String> {
    if !rel.trim().to_ascii_lowercase().ends_with(".md") {
        return Err(format!("\"{rel}\" isn't a note name the app can use."));
    }
    safe_parts(root, rel)
}

/// Same rules for a folder inside the brain ("projects/bakery"), used by "Open folder".
pub fn safe_folder(root: &Path, rel: &str) -> Result<PathBuf, String> {
    safe_parts(root, rel)
}

fn safe_parts(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let bad = || format!("\"{rel}\" isn't a note name the app can use.");
    let rel = rel.trim();
    if rel.is_empty() || rel.len() > 200 {
        return Err(bad());
    }
    let mut path = root.to_path_buf();
    for part in rel.split(['/', '\\']) {
        let ok = !part.is_empty()
            && part != "."
            && part != ".."
            && !part.starts_with('.')
            && !part.ends_with('.')
            && !part.ends_with(' ')
            && !crate::project_fs::is_device_name(part)
            && part.chars().all(|c| !c.is_control() && !matches!(c, ':' | '*' | '?' | '"' | '<' | '>' | '|'));
        if !ok {
            return Err(bad());
        }
        path.push(part);
    }
    Ok(path)
}

/// One note in the list: (path inside the brain with /, size in bytes, last change in
/// seconds since 1970). A plain tuple, so no extra crate is needed; JS sees [path, bytes, modified].
pub type BrainFile = (String, u64, u64);

/// Every .md file in the brain (names starting with "." are skipped).
/// A folder that is a link is still listed, but each real folder is read only once,
/// so a link that points back up (a loop) can't make the list go on forever.
pub fn list_files(root: &Path) -> Vec<BrainFile> {
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    let mut seen = std::collections::HashSet::new();
    while let Some(dir) = stack.pop() {
        // The folder's real place on disk, with every link followed.
        let real = std::fs::canonicalize(&dir).unwrap_or_else(|_| dir.clone());
        if !seen.insert(real) {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let Ok(meta) = entry.metadata() else { continue };
            let path = entry.path();
            if meta.is_dir() {
                stack.push(path);
            } else if name.to_ascii_lowercase().ends_with(".md") && out.len() < MAX_FILES {
                let rel = path.strip_prefix(root).unwrap_or(&path).to_string_lossy().replace('\\', "/");
                let modified = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                out.push((rel, meta.len(), modified));
            }
        }
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

/// List the notes.
#[tauri::command]
pub fn brain_list(app: tauri::AppHandle) -> Result<Vec<BrainFile>, String> {
    let root = brain_root(&app)?;
    ensure_brain(&root)?;
    Ok(list_files(&root))
}

/// Read one note exactly as it is on disk (the app handles the BOM and line endings).
pub fn read_note(root: &Path, rel: &str) -> Result<String, String> {
    let path = safe_join(root, rel)?;
    let meta = std::fs::metadata(&path).map_err(|_| format!("{rel} isn't in the notes folder any more."))?;
    if meta.len() > MAX_BYTES {
        return Err(format!("{rel} is too big to open here (over 1 MB). Open it in Notepad instead."));
    }
    let bytes = std::fs::read(&path).map_err(|e| format!("Couldn't read {rel} ({e})."))?;
    // Only UTF-8. Converting other encodings "lossily" would swap accented letters for
    // a replacement mark, and the next save would make that damage permanent.
    String::from_utf8(bytes).map_err(|_| {
        format!("{rel} isn't saved as UTF-8 text, so Roundtable won't open it (saving it here could damage some letters). In Notepad use File, Save as, and pick Encoding: UTF-8.")
    })
}

/// Save one note (making its folder if needed). The text is written exactly as given.
pub fn write_note(root: &Path, rel: &str, text: &str) -> Result<(), String> {
    let path = safe_join(root, rel)?;
    if text.len() as u64 > MAX_BYTES {
        return Err("That note is too big to save (over 1 MB).".to_string());
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("Couldn't make the folder for {rel} ({e})."))?;
    }
    std::fs::write(&path, text).map_err(|e| format!("Couldn't save {rel} ({e})."))
}

#[tauri::command]
pub fn brain_read(app: tauri::AppHandle, path: String) -> Result<String, String> {
    read_note(&brain_root(&app)?, &path)
}

#[tauri::command]
pub fn brain_write(app: tauri::AppHandle, path: String, text: String) -> Result<(), String> {
    write_note(&brain_root(&app)?, &path, &text)
}

/// Move a note inside the Brain (Tidy up: Archive moves it into archive/).
/// Never replaces a note: if the new name is taken, " (2)", " (3)"... is added.
/// Returns the name it ended up with.
pub fn move_note(root: &Path, from: &str, to: &str) -> Result<String, String> {
    let src = safe_join(root, from)?;
    if !src.is_file() {
        return Err(format!("{from} isn't in the notes folder any more."));
    }
    // The name without its ending, in any letter case ("Trip.MD" -> "Trip"), so a
    // second copy becomes "Trip (2).md", not "Trip.MD (2).md".
    let stem = if to.to_ascii_lowercase().ends_with(".md") { &to[..to.len() - 3] } else { to };
    for n in 1..100 {
        let name = if n == 1 { to.to_string() } else { format!("{stem} ({n}).md") };
        let dest = safe_join(root, &name)?;
        if !dest.exists() {
            if let Some(parent) = dest.parent() {
                std::fs::create_dir_all(parent).map_err(|e| format!("Couldn't make the folder for {name} ({e})."))?;
            }
            std::fs::rename(&src, &dest).map_err(|e| format!("Couldn't move {from} ({e})."))?;
            return Ok(name.replace('\\', "/"));
        }
    }
    Err(format!("Couldn't find a free name to move {from} to."))
}

#[tauri::command]
pub fn brain_move(app: tauri::AppHandle, from: String, to: String) -> Result<String, String> {
    move_note(&brain_root(&app)?, &from, &to)
}

/// Notes and folders Roundtable needs: they can't be deleted (they'd come straight back
/// anyway, because ensure_brain makes any missing starter file).
pub fn is_protected(rel: &str) -> bool {
    let rel = rel.trim().trim_end_matches(['/', '\\']).replace('\\', "/").to_ascii_lowercase();
    matches!(rel.as_str(), "me" | "projects" | "skills") || STARTER_FILES.iter().any(|(p, _)| p.eq_ignore_ascii_case(&rel))
}

/// Check a delete request and return the full path: a note (.md) or a folder inside the brain.
pub fn delete_target(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let clean = rel.trim().trim_end_matches(['/', '\\']);
    if is_protected(clean) {
        return Err(format!("{clean} is one of the notes Roundtable needs, so it can't be deleted. You can clear its text instead."));
    }
    let path = if clean.to_ascii_lowercase().ends_with(".md") { safe_join(root, clean)? } else { safe_folder(root, clean)? };
    if !path.exists() {
        return Err(format!("{clean} isn't in the Brain any more."));
    }
    // Check the real place on disk too, so a Windows short name ("PROJEC~1") or different
    // capitals can't reach the Brain itself or a note Roundtable needs.
    let real = |p: &Path| std::fs::canonicalize(p).ok();
    let target = real(&path);
    // And a link inside the Brain that points somewhere else on the PC is never followed for a delete.
    match (&target, real(root)) {
        (Some(t), Some(r)) if t.starts_with(&r) => {}
        _ => return Err(format!("{clean} is a link to a place outside the Brain, so Roundtable won't delete it. Remove the link in File Explorer instead.")),
    }
    let kept = std::iter::once(root.to_path_buf())
        .chain(["me", "projects", "skills"].iter().map(|d| root.join(d)))
        .chain(STARTER_FILES.iter().map(|(p, _)| root.join(p)));
    for k in kept {
        if target.is_some() && real(&k) == target {
            return Err(format!("{clean} is one of the notes Roundtable needs, so it can't be deleted. You can clear its text instead."));
        }
    }
    Ok(path)
}

/// Delete a note or a whole folder (Brain list: right-click, Delete; or an approved Tidy up delete).
/// On Windows it goes to the Recycle Bin, so a mistake can still be undone from there.
/// `async` so Tauri runs it off the main thread: a big folder can't freeze the window.
#[tauri::command]
pub async fn brain_delete(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let target = delete_target(&brain_root(&app)?, &path)?;
    to_recycle_bin(&target).map_err(|e| format!("Couldn't delete {path}. {e}"))
}

#[cfg(windows)]
fn to_recycle_bin(path: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::{SHFileOperationW, SHFILEOPSTRUCTW};
    // The Windows "move to the Recycle Bin" call. It wants the path ending in two zeros.
    let mut from: Vec<u16> = path.as_os_str().encode_wide().collect();
    from.extend([0, 0]);
    const FO_DELETE: u32 = 3;
    const FOF_SILENT: u16 = 0x4; // no progress window
    const FOF_NOCONFIRMATION: u16 = 0x10; // the app already asked
    const FOF_ALLOWUNDO: u16 = 0x40; // Recycle Bin, not erased
    const FOF_NOERRORUI: u16 = 0x400; // errors come back here instead of a Windows box
    const FOF_WANTNUKEWARNING: u16 = 0x4000; // if it can't go to the Recycle Bin, Windows asks before erasing
    // SAFETY: every field is set or zero (null pointers are allowed), and `from` lives until the call returns.
    let mut op: SHFILEOPSTRUCTW = unsafe { std::mem::zeroed() };
    op.wFunc = FO_DELETE as _;
    op.pFrom = from.as_ptr();
    op.fFlags = (FOF_SILENT | FOF_NOCONFIRMATION | FOF_ALLOWUNDO | FOF_NOERRORUI | FOF_WANTNUKEWARNING) as _;
    let code = unsafe { SHFileOperationW(&mut op) };
    if op.fAnyOperationsAborted != 0 {
        return Err("Nothing was deleted (it was cancelled).".to_string());
    }
    if code != 0 || path.exists() {
        // 32 and 0x20 = in use; the rest are rare (too long a path, no permission).
        return Err(if code == 32 || code == 0x20 {
            "It's open in another program. Close it in Notepad or File Explorer, then try again.".to_string()
        } else {
            format!("Windows refused (code {code}). Try deleting it in File Explorer (Options, Open the Brain folder).")
        });
    }
    Ok(())
}

#[cfg(not(windows))]
fn to_recycle_bin(path: &Path) -> Result<(), String> {
    let result = if path.is_dir() { std::fs::remove_dir_all(path) } else { std::fs::remove_file(path) };
    result.map_err(|e| e.to_string())
}

/// Open a note in Notepad (Windows), a folder inside the brain in File Explorer,
/// or the brain folder itself when `path` is empty.
#[tauri::command]
pub fn brain_open(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let root = brain_root(&app)?;
    ensure_brain(&root)?;
    let target = if path.is_empty() {
        root
    } else if path.to_ascii_lowercase().ends_with(".md") {
        let file = safe_join(&root, &path)?;
        if !file.is_file() {
            return Err(format!("{path} isn't in the notes folder any more."));
        }
        file
    } else {
        let dir = safe_folder(&root, &path)?;
        if !dir.is_dir() {
            return Err(format!("The folder {path} isn't in the Brain any more."));
        }
        dir
    };
    // Full paths on Windows, so a program with the same name in another folder is never run.
    #[cfg(windows)]
    let program = {
        let windir = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
        if target.is_dir() { windir.join("explorer.exe") } else { windir.join("System32").join("notepad.exe") }
    };
    #[cfg(target_os = "macos")]
    let program = "open";
    #[cfg(all(unix, not(target_os = "macos")))]
    let program = "xdg-open";
    std::process::Command::new(program)
        .arg(&target)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Couldn't open it ({e})."))
}

// ---------- Earlier versions ----------
// Before a note is changed, the app keeps its old text here, in the app's own data
// folder (not in the Brain, so the AIs never read old copies):
//   %APPDATA%\com.brucietheg.roundtable\brain-history\<note path>\<time in ms>.md
// The newest KEEP_VERSIONS are kept per note.

const KEEP_VERSIONS: usize = 30;

fn history_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|_| "Couldn't find Roundtable's data folder.".to_string())?.join("brain-history"))
}

/// Save one earlier version of a note. `stamp` is the time in milliseconds (also its id).
pub fn save_version(hist: &Path, rel: &str, text: &str, stamp: u128) -> Result<String, String> {
    if text.len() as u64 > MAX_BYTES {
        return Err("That note is too big to keep an earlier version of (over 1 MB).".to_string());
    }
    let dir = safe_join(hist, rel)?; // a folder named like the note, e.g. ...\learnings.md\
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't keep the earlier version ({e})."))?;
    // Always newer than the newest kept version, even if the PC's clock went back.
    let newest = list_versions(hist, rel)?.first().and_then(|v| v.0.parse::<u128>().ok()).unwrap_or(0);
    let mut id = stamp.max(newest + 1);
    while dir.join(format!("{id}.md")).exists() {
        id += 1;
    }
    std::fs::write(dir.join(format!("{id}.md")), text).map_err(|e| format!("Couldn't keep the earlier version ({e})."))?;
    let mut ids = list_versions(hist, rel)?;
    while ids.len() > KEEP_VERSIONS {
        if let Some((old, _)) = ids.pop() {
            let _ = std::fs::remove_file(dir.join(format!("{old}.md")));
        }
    }
    Ok(id.to_string())
}

/// The earlier versions of a note, newest first: (id, size in bytes).
pub fn list_versions(hist: &Path, rel: &str) -> Result<Vec<(String, u64)>, String> {
    let dir = safe_join(hist, rel)?;
    let Ok(entries) = std::fs::read_dir(&dir) else { return Ok(Vec::new()) };
    let mut out: Vec<(String, u64)> = entries
        .flatten()
        .filter(|e| e.metadata().map(|m| m.is_file()).unwrap_or(false))
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let id = name.strip_suffix(".md")?.to_string();
            if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
                return None;
            }
            Some((id, e.metadata().map(|m| m.len()).unwrap_or(0)))
        })
        .collect();
    out.sort_by(|a, b| b.0.parse::<u128>().unwrap_or(0).cmp(&a.0.parse::<u128>().unwrap_or(0)));
    Ok(out)
}

/// Read one earlier version. The id must be digits only.
pub fn read_version(hist: &Path, rel: &str, id: &str) -> Result<String, String> {
    if id.is_empty() || id.len() > 20 || !id.chars().all(|c| c.is_ascii_digit()) {
        return Err("That earlier version isn't there.".to_string());
    }
    let file = safe_join(hist, rel)?.join(format!("{id}.md"));
    let size = std::fs::metadata(&file).map_err(|_| "That earlier version isn't there any more.".to_string())?.len();
    if size > MAX_BYTES {
        return Err("That earlier version is too big to open here (over 1 MB).".to_string());
    }
    let bytes = std::fs::read(&file).map_err(|_| "That earlier version isn't there any more.".to_string())?;
    String::from_utf8(bytes).map_err(|_| "That earlier version isn't UTF-8 text.".to_string())
}

#[tauri::command]
pub fn brain_version_save(app: tauri::AppHandle, path: String, text: String) -> Result<String, String> {
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    save_version(&history_root(&app)?, &path, &text, stamp)
}

#[tauri::command]
pub fn brain_version_list(app: tauri::AppHandle, path: String) -> Result<Vec<(String, u64)>, String> {
    list_versions(&history_root(&app)?, &path)
}

#[tauri::command]
pub fn brain_version_read(app: tauri::AppHandle, path: String, id: String) -> Result<String, String> {
    read_version(&history_root(&app)?, &path, &id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_starter_files_and_never_overwrites() {
        let root = std::env::temp_dir().join(format!("rt-brain-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        ensure_brain(&root).unwrap();
        for (rel, _) in STARTER_FILES {
            assert!(root.join(rel).is_file(), "{rel} should exist");
        }
        std::fs::write(root.join("map.md"), "my own map").unwrap();
        ensure_brain(&root).unwrap();
        assert_eq!(std::fs::read_to_string(root.join("map.md")).unwrap(), "my own map");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn refuses_paths_outside_the_brain() {
        let root = Path::new("C:/brain");
        for bad in ["../x.md", "..\\x.md", "C:/x.md", "/x.md", "a/../../x.md", "x.txt", "", ".hidden/x.md", "a:b.md", "a/./b.md", "con /x.md"] {
            assert!(safe_join(root, bad).is_err(), "{bad} should be refused");
        }
        assert_eq!(safe_join(root, "projects/bakery/goal.md").unwrap(), root.join("projects").join("bakery").join("goal.md"));
        assert!(safe_join(root, "me\\README.md").is_ok());
    }

    #[test]
    fn lists_reads_and_writes_notes_byte_for_byte() {
        let root = std::env::temp_dir().join(format!("rt-brain-io-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        ensure_brain(&root).unwrap();
        // Notepad's way: a BOM and CRLF. The text must come back unchanged.
        let notepad = "\u{feff}# Goal\r\n\r\nShip it.\r\n";
        write_note(&root, "projects/bakery/goal.md", notepad).unwrap();
        assert_eq!(read_note(&root, "projects/bakery/goal.md").unwrap(), notepad);
        std::fs::create_dir_all(root.join(".git")).unwrap();
        std::fs::write(root.join(".git").join("x.md"), "hidden").unwrap();
        std::fs::write(root.join("picture.png"), "not a note").unwrap();
        let paths: Vec<String> = list_files(&root).into_iter().map(|f| f.0).collect();
        assert!(paths.contains(&"projects/bakery/goal.md".to_string()));
        assert!(paths.contains(&"map.md".to_string()));
        assert!(!paths.iter().any(|p| p.contains(".git") || p.ends_with(".png")));
        assert!(write_note(&root, "../escape.md", "x").is_err());
        // A note saved as ANSI (Windows-1252: "café" with a lone 0xE9 byte) is refused, not damaged.
        std::fs::write(root.join("ansi.md"), b"caf\xe9\r\n").unwrap();
        assert!(read_note(&root, "ansi.md").unwrap_err().contains("UTF-8"));
        assert_eq!(std::fs::read(root.join("ansi.md")).unwrap(), b"caf\xe9\r\n");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn keeps_earlier_versions_newest_first_and_prunes() {
        let hist = std::env::temp_dir().join(format!("rt-brain-hist-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&hist);
        let a = save_version(&hist, "projects/bakery/README.md", "one", 1000).unwrap();
        let b = save_version(&hist, "projects/bakery/README.md", "two", 1000).unwrap(); // same millisecond
        assert_ne!(a, b);
        let list = list_versions(&hist, "projects/bakery/README.md").unwrap();
        assert_eq!(list.iter().map(|v| v.0.clone()).collect::<Vec<_>>(), vec![b.clone(), a.clone()]);
        assert_eq!(read_version(&hist, "projects/bakery/README.md", &a).unwrap(), "one");
        assert!(read_version(&hist, "projects/bakery/README.md", "../x").is_err());
        assert!(save_version(&hist, "../x.md", "x", 1).is_err());
        for i in 0..40 {
            save_version(&hist, "learnings.md", "x", 5000 + i).unwrap();
        }
        assert_eq!(list_versions(&hist, "learnings.md").unwrap().len(), KEEP_VERSIONS);
        assert_eq!(list_versions(&hist, "learnings.md").unwrap()[0].0, "5039");
        assert!(list_versions(&hist, "never-saved.md").unwrap().is_empty());
        // The clock went back: the new version is still the newest, and nothing just saved is pruned.
        let back = save_version(&hist, "learnings.md", "after clock change", 10).unwrap();
        assert_eq!(list_versions(&hist, "learnings.md").unwrap()[0].0, back);
        assert_eq!(read_version(&hist, "learnings.md", &back).unwrap(), "after clock change");
        let _ = std::fs::remove_dir_all(&hist);
    }

    #[test]
    fn deletes_notes_and_folders_but_not_the_ones_roundtable_needs() {
        let root = std::env::temp_dir().join(format!("rt-brain-del-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        ensure_brain(&root).unwrap();
        write_note(&root, "projects/old-trip/README.md", "# Old trip").unwrap();
        for keep in ["map.md", "changelog.md", "me/README.md", "projects", "projects/", "skills\\", "ME"] {
            assert!(delete_target(&root, keep).is_err(), "{keep} should be kept");
        }
        for bad in ["../x.md", "C:/Windows", "", "..", "projects/../../x"] {
            assert!(delete_target(&root, bad).is_err(), "{bad} should be refused");
        }
        assert!(delete_target(&root, "projects/missing").unwrap_err().contains("isn't in the Brain"));
        assert_eq!(delete_target(&root, "projects/old-trip/").unwrap(), root.join("projects").join("old-trip"));
        assert!(delete_target(&root, "projects/old-trip/README.md").is_ok());
        let _ = std::fs::remove_dir_all(&root);
    }

    /// The real Recycle Bin call. Ignored by default (it leaves a test folder in the
    /// Recycle Bin); run it with `cargo test -- --ignored recycle`.
    #[test]
    #[ignore]
    fn recycle_bin_delete_really_removes_the_folder() {
        let root = std::env::temp_dir().join(format!("rt-brain-bin-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        write_note(&root, "projects/old-trip/README.md", "# Old trip").unwrap();
        write_note(&root, "dup.md", "# Dup").unwrap();
        to_recycle_bin(&delete_target(&root, "projects/old-trip/").unwrap()).unwrap();
        to_recycle_bin(&delete_target(&root, "dup.md").unwrap()).unwrap();
        assert!(!root.join("projects").join("old-trip").exists());
        assert!(!root.join("dup.md").exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn device_names_are_refused() {
        let root = Path::new("C:/brain");
        for bad in ["con.md", "NUL.md", "projects/aux/goal.md", "com1.md", "lpt9/x.md"] {
            assert!(safe_join(root, bad).is_err(), "{bad} should be refused");
        }
        assert!(safe_join(root, "console.md").is_ok(), "only the exact device names");
    }

    #[test]
    fn moving_keeps_one_ending_whatever_its_letter_case() {
        let root = std::env::temp_dir().join(format!("rt-brain-move-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        write_note(&root, "a.md", "a").unwrap();
        write_note(&root, "b.md", "b").unwrap();
        write_note(&root, "archive/Trip.MD", "taken").unwrap();
        assert_eq!(move_note(&root, "a.md", "archive/Trip.MD").unwrap(), "archive/Trip (2).md");
        write_note(&root, "archive/Trip (2).md", "taken too").unwrap();
        assert_eq!(move_note(&root, "b.md", "archive/Trip.MD").unwrap(), "archive/Trip (3).md");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_link_loop_in_the_brain_is_listed_once() {
        let root = std::env::temp_dir().join(format!("rt-brain-loop-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        write_note(&root, "projects/note.md", "x").unwrap();
        // projects/back -> the brain itself: a loop.
        #[cfg(unix)]
        let made = std::os::unix::fs::symlink(&root, root.join("projects").join("back")).is_ok();
        #[cfg(windows)]
        let made = std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(root.join("projects").join("back")).arg(&root).output().map(|o| o.status.success()).unwrap_or(false);
        let files = list_files(&root);
        assert_eq!(files.iter().filter(|f| f.0.ends_with("note.md")).count(), 1, "made a link: {made}");
        if made {
            // A delete through the loop's link reaches the Brain itself, so it's refused.
            assert!(delete_target(&root, "projects/back").is_err());
            let _ = std::fs::remove_dir(root.join("projects").join("back"));
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_link_out_of_the_brain_is_not_deleted() {
        let root = std::env::temp_dir().join(format!("rt-brain-out-{}", std::process::id()));
        let outside = std::env::temp_dir().join(format!("rt-brain-outside-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("projects")).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        #[cfg(unix)]
        let made = std::os::unix::fs::symlink(&outside, root.join("projects").join("out")).is_ok();
        #[cfg(windows)]
        let made = std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(root.join("projects").join("out")).arg(&outside).output().map(|o| o.status.success()).unwrap_or(false);
        if made {
            assert!(delete_target(&root, "projects/out").unwrap_err().contains("outside the Brain"));
            let _ = std::fs::remove_dir(root.join("projects").join("out"));
        }
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&outside);
    }

    #[test]
    fn earlier_versions_have_the_same_size_limit_as_notes() {
        let hist = std::env::temp_dir().join(format!("rt-brain-hist-big-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&hist);
        let big = "x".repeat(MAX_BYTES as usize + 1);
        assert!(save_version(&hist, "learnings.md", &big, 1).unwrap_err().contains("too big"));
        // A big file put there by hand isn't read into memory either.
        let dir = safe_join(&hist, "learnings.md").unwrap();
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("5.md"), &big).unwrap();
        assert!(read_version(&hist, "learnings.md", "5").unwrap_err().contains("too big"));
        let _ = std::fs::remove_dir_all(&hist);
    }

    #[test]
    fn starter_text_has_no_emoji() {
        for (_, text) in STARTER_FILES {
            assert!(text.chars().all(|c| (c as u32) < 0x2190), "starter files must be plain text");
        }
    }
}
