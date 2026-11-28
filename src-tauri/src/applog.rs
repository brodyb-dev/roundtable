//! The app's error log, for debugging: Roundtable's data folder\logs\roundtable.log.
//! One line per event. When the file passes 1 MB it becomes roundtable.old.log and a new
//! one starts, so it never grows without limit. The JavaScript side blanks out anything
//! that looks like a key before sending a line here.

use std::io::Write;
use tauri::Manager;

const MAX_LOG: u64 = 1_000_000;

fn log_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|_| "Couldn't find Roundtable's data folder.".to_string())?.join("logs"))
}

/// Add lines to the log (each already one line, with its time).
#[tauri::command]
pub fn log_append(app: tauri::AppHandle, lines: Vec<String>) -> Result<(), String> {
    let dir = log_dir(&app)?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't make the log folder ({e})."))?;
    let file = dir.join("roundtable.log");
    if std::fs::metadata(&file).map(|m| m.len() > MAX_LOG).unwrap_or(false) {
        let _ = std::fs::rename(&file, dir.join("roundtable.old.log"));
    }
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(&file).map_err(|e| format!("Couldn't open the log ({e})."))?;
    for line in lines.iter().take(200) {
        let one: String = line.replace(['\r', '\n'], " ").chars().take(4000).collect();
        writeln!(f, "{one}").map_err(|e| format!("Couldn't write the log ({e})."))?;
    }
    Ok(())
}

/// The end of the log (for "Copy recent errors" in Settings).
#[tauri::command]
pub fn log_tail(app: tauri::AppHandle, max_lines: usize) -> Result<String, String> {
    let text = std::fs::read_to_string(log_dir(&app)?.join("roundtable.log")).unwrap_or_default();
    let lines: Vec<&str> = text.lines().collect();
    let start = lines.len().saturating_sub(max_lines.min(2000));
    Ok(lines[start..].join("\n"))
}

/// Open the log folder in File Explorer.
#[tauri::command]
pub fn log_open_folder(app: tauri::AppHandle) -> Result<(), String> {
    let dir = log_dir(&app)?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't make the log folder ({e})."))?;
    let program = if cfg!(windows) { "explorer" } else if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    std::process::Command::new(program).arg(&dir).spawn().map(|_| ()).map_err(|e| format!("Couldn't open the folder ({e})."))
}
