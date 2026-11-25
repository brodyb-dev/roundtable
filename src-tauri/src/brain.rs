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

/// Make the brain folder in Documents (if needed) and return its full path.
#[tauri::command]
pub fn brain_init(app: tauri::AppHandle) -> Result<String, String> {
    let docs: PathBuf = app.path().document_dir().map_err(|_| "Couldn't find your Documents folder.".to_string())?;
    let root = docs.join(FOLDER_NAME);
    ensure_brain(&root)?;
    Ok(root.to_string_lossy().into_owned())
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
    fn starter_text_has_no_emoji() {
        for (_, text) in STARTER_FILES {
            assert!(text.chars().all(|c| (c as u32) < 0x2190), "starter files must be plain text");
        }
    }
}
