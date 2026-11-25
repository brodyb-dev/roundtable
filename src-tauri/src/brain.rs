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
pub fn list_files(root: &Path) -> Vec<BrainFile> {
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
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
    fn starter_text_has_no_emoji() {
        for (_, text) in STARTER_FILES {
            assert!(text.chars().all(|c| (c as u32) < 0x2190), "starter files must be plain text");
        }
    }
}
