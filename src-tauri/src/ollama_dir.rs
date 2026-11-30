// ollama_dir.rs – "Where should Ollama's models be stored?"
//
// Ollama reads the OLLAMA_MODELS setting (an "environment variable") to decide
// where models go. Docs: https://docs.ollama.com/faq and https://docs.ollama.com/windows
// - Windows: a user environment variable (saved in the registry under
//   HKCU\Environment). `setx` saves it and tells running programs it changed.
// - macOS: `launchctl setenv` (lasts until the Mac restarts; the app explains this).
// Ollama has to be restarted before it uses a new folder.
// Nothing here moves or deletes models: the person decides what to do with old ones.

use std::path::{Path, PathBuf};
use std::process::Command;
use sysinfo::Disks;

/// The folder Ollama uses when OLLAMA_MODELS isn't set (~/.ollama/models on Windows and Mac).
fn default_dir() -> PathBuf {
    let home = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).unwrap_or_default();
    Path::new(&home).join(".ollama").join("models")
}

/// The saved OLLAMA_MODELS value for this user, if any.
/// Windows reads the registry (not this process's environment, which was copied
/// when Roundtable started and doesn't see later changes).
pub fn saved_dir() -> Option<String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let out = Command::new("reg")
            .args(["query", r"HKCU\Environment", "/v", "OLLAMA_MODELS"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        // The line looks like: "    OLLAMA_MODELS    REG_SZ    D:\Ollama\models"
        let text = String::from_utf8_lossy(&out.stdout);
        let line = text.lines().find(|l| l.trim_start().starts_with("OLLAMA_MODELS"))?;
        let value = line.split("REG_").nth(1)?.split_once(char::is_whitespace)?.1.trim();
        if value.is_empty() { None } else { Some(value.to_string()) }
    }
    #[cfg(not(windows))]
    {
        std::env::var("OLLAMA_MODELS").ok().filter(|v| !v.trim().is_empty())
    }
}

/// Total size in bytes of everything inside a folder (0 if it doesn't exist).
/// Links inside it are not followed (a link back up would loop forever), and the
/// folder is walked with a list instead of calling itself, so a very deep folder
/// can't overflow the stack.
fn folder_size(dir: &Path) -> u64 {
    let mut total = 0;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&d) else { continue };
        for e in entries.flatten() {
            // symlink_metadata: a link is seen as a link, never followed.
            match std::fs::symlink_metadata(e.path()) {
                Ok(m) if m.file_type().is_symlink() => {}
                Ok(m) if m.is_dir() => stack.push(e.path()),
                Ok(m) => total += m.len(),
                Err(_) => {}
            }
        }
    }
    total
}

/// Everything the "Where should models be stored?" screen shows:
/// (saved folder or null, Ollama's default folder, the folder in use now,
///  bytes of models in the folder in use, [(drive, free bytes, total bytes)]).
/// `async`: adding up a big models folder takes a while, so it runs off the window's thread.
#[tauri::command(async)]
pub fn ollama_models_info() -> (Option<String>, String, String, u64, Vec<(String, u64, u64)>) {
    let saved = saved_dir();
    let default = default_dir().to_string_lossy().to_string();
    let current = saved.clone().unwrap_or_else(|| default.clone());
    let size = folder_size(Path::new(&current));
    // In sysinfo 0.40, reading the drive list can fail; then the list is just empty.
    let mut drives: Vec<(String, u64, u64)> = match Disks::new_with_refreshed_list() {
        Ok(disks) => disks
            .iter()
            .map(|d| (d.mount_point().to_string_lossy().to_string(), d.available_space(), d.total_space()))
            .collect(),
        Err(_) => Vec::new(),
    };
    drives.sort();
    drives.dedup_by(|a, b| a.0 == b.0);
    (saved, default, current, size, drives)
}

/// Is this a full folder path we can use? (e.g. D:\Ollama\models or /Volumes/Big/ollama)
fn check_path(path: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(path.trim());
    if path.trim().is_empty() || !p.is_absolute() {
        return Err("Type a full folder path, for example D:\\Ollama\\models.".to_string());
    }
    if path.contains('"') || path.contains('\n') {
        return Err("That folder name has characters Windows can't use. Pick a simpler name.".to_string());
    }
    Ok(p)
}

/// Save OLLAMA_MODELS for this user (creating the folder first).
/// `path = ""` removes the setting so Ollama goes back to its default folder.
#[tauri::command]
pub fn set_ollama_models_dir(path: String) -> Result<(), String> {
    let clear = path.trim().is_empty();
    if !clear {
        let p = check_path(&path)?;
        std::fs::create_dir_all(&p).map_err(|e| format!("Couldn't create that folder ({e}). Check the drive letter, or pick another folder."))?;
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let status = if clear {
            // Removing it: delete the registry value, then tell running programs the environment changed
            // (setx does that itself when saving; reg doesn't). "reg delete" also fails when the value
            // was never there, which is fine: then there's nothing to remove.
            let deleted = Command::new("reg")
                .args(["delete", r"HKCU\Environment", "/v", "OLLAMA_MODELS", "/f"])
                .creation_flags(CREATE_NO_WINDOW)
                .status()
                .is_ok_and(|s| s.success());
            if !deleted && saved_dir().is_some() {
                return Err("Couldn't remove the setting. Remove OLLAMA_MODELS yourself: search Windows for \"environment variables for your account\".".to_string());
            }
            announce_environment_change();
            Ok(std::process::ExitStatus::default())
        } else {
            Command::new("setx").args(["OLLAMA_MODELS", path.trim()]).creation_flags(CREATE_NO_WINDOW).status()
        };
        match status {
            Ok(s) if s.success() => Ok(()),
            _ => Err("Couldn't save the setting. Set OLLAMA_MODELS yourself: search Windows for \"environment variables for your account\".".to_string()),
        }
    }
    #[cfg(not(windows))]
    {
        let status = if clear {
            Command::new("launchctl").args(["unsetenv", "OLLAMA_MODELS"]).status()
        } else {
            Command::new("launchctl").args(["setenv", "OLLAMA_MODELS", path.trim()]).status()
        };
        match status {
            Ok(s) if s.success() => Ok(()),
            _ => Err("Couldn't save the setting. Run: launchctl setenv OLLAMA_MODELS \"<folder>\" in Terminal.".to_string()),
        }
    }
}

/// Tell every open window (Explorer, and so the next Ollama it starts) that the user's
/// environment variables changed, the same message setx sends. Waits at most 5 s.
#[cfg(windows)]
fn announce_environment_change() {
    use windows_sys::Win32::UI::WindowsAndMessaging::{SendMessageTimeoutW, HWND_BROADCAST, SMTO_ABORTIFHUNG, WM_SETTINGCHANGE};
    let area: Vec<u16> = "Environment".encode_utf16().chain(std::iter::once(0)).collect();
    let mut result: usize = 0;
    // SAFETY: `area` is a zero-terminated wide string that lives until the call returns.
    unsafe {
        SendMessageTimeoutW(HWND_BROADCAST, WM_SETTINGCHANGE, 0, area.as_ptr() as isize, SMTO_ABORTIFHUNG, 5000, &mut result);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_must_be_full_folder_paths() {
        assert!(check_path("").is_err());
        assert!(check_path("models").is_err());
        assert!(check_path("D:\\Ollama\\\"x").is_err());
        #[cfg(windows)]
        assert!(check_path("D:\\Ollama\\models").is_ok());
        #[cfg(not(windows))]
        assert!(check_path("/Volumes/Big/ollama").is_ok());
    }

    #[test]
    fn missing_folder_has_size_zero() {
        assert_eq!(folder_size(Path::new("Z:\\no\\such\\folder\\here")), 0);
    }
}
