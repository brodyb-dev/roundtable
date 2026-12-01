// Roundtable: the Rust side of the app.
//
// Almost all logic lives in JavaScript (src/). Rust only does the few things
// a web page can't: read total RAM, start the Ollama program, open links
// in the user's normal browser, save files (exports, discussions, pictures),
// and lock API keys on disk (secrets.rs).
// Each `#[tauri::command]` function can be called from JS with
// `invoke("function_name")` from @tauri-apps/api/core.

mod brain;
mod project_fs;
mod cli;
mod ollama_dir;
mod secrets;
mod mcp;
mod jobs;
mod applog;

use std::process::{Command, Stdio};
use sysinfo::System;

/// Total installed RAM in gigabytes (e.g. 15.8), used to suggest a local model.
#[tauri::command]
fn system_ram_gb() -> Result<f64, String> {
    // In sysinfo 0.40, creating a System can fail, so it returns a Result.
    // `map_err` turns the technical error into text; `?` returns early on error.
    let mut sys = System::new().map_err(|e| format!("Couldn't read memory size: {e}"))?;
    sys.refresh_memory();
    // total_memory() is in bytes; 1 GB = 1024^3 bytes.
    Ok(sys.total_memory() as f64 / 1024_f64.powi(3))
}

/// Starts `ollama serve` in the background and returns right away.
/// Errors are plain English so the UI can show them as-is.
#[tauri::command]
fn start_ollama() -> Result<(), String> {
    let mut cmd = Command::new("ollama");
    // Use the models folder chosen in Roundtable, even if it was chosen after Roundtable started.
    if let Some(dir) = ollama_dir::saved_dir() {
        cmd.env("OLLAMA_MODELS", dir);
    }
    cmd.arg("serve")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    // On Windows, don't pop up a black console window for Ollama.
    // CREATE_NO_WINDOW gives Ollama one hidden console, and the helper programs
    // it starts (GPU check, model runners) share it. Don't add DETACHED_PROCESS:
    // Windows then ignores CREATE_NO_WINDOW, Ollama has no console at all, and
    // every helper opens its own visible window.
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    match cmd.spawn() {
        Ok(_child) => Ok(()), // we don't wait for it; it keeps running
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Err(
            "Ollama isn't installed (or isn't on your PATH). Download it from https://ollama.com, then try again."
                .to_string(),
        ),
        Err(e) => Err(format!(
            "Couldn't start Ollama ({e}). Try opening the Ollama app from the Start menu."
        )),
    }
}

/// True if `url` is a plain web link that's safe to hand to the OS.
/// Same rules as `isSafeExternalUrl` in src/lib/urls.js:
/// - starts with http:// or https:// (any letter case) followed by a host
/// - no whitespace, quotes, commas, ^ | < > ` or control characters anywhere
/// - & only after the ? (it joins search settings: "?q=maps&page=2"). The link is
///   passed to the browser directly, never through a command prompt, so & is just a letter there.
fn is_safe_external_url(url: &str) -> bool {
    if url.len() > 2048 {
        return false;
    }
    let lower = url.to_ascii_lowercase();
    let rest = if let Some(r) = lower.strip_prefix("https://") {
        r
    } else if let Some(r) = lower.strip_prefix("http://") {
        r
    } else {
        return false;
    };
    // The host is everything up to the first / ? or #.
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    if host.is_empty() || host.starts_with('.') || host.contains('@') {
        return false;
    }
    // Before the ? (the address itself), & isn't allowed either.
    let before_query = url.split('?').next().unwrap_or("");
    if before_query.contains('&') {
        return false;
    }
    !url.chars().any(|c| {
        c.is_whitespace() || c.is_control() || matches!(c, '"' | '\'' | '`' | ',' | '^' | '|' | '<' | '>')
    })
}

/// Opens a web link in the user's normal browser (links in answers,
/// "Download Ollama", the Connect sign-in pages). Only plain http(s) links
/// pass the check, so text from a model can't open a local file or program.
#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    if !is_safe_external_url(&url) {
        return Err("This link can't be opened from Roundtable. Copy it into your browser instead.".to_string());
    }
    // Each OS has its own "open with the default app" program. The URL is
    // passed as one argument (no shell in between).
    #[cfg(windows)]
    let program = "explorer";
    #[cfg(target_os = "macos")]
    let program = "open";
    #[cfg(all(unix, not(target_os = "macos")))]
    let program = "xdg-open";

    Command::new(program)
        .arg(&url)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Couldn't open your browser ({e})."))
}

/// The file endings an export may have. Anything else becomes ".md".
const SAFE_EXTENSIONS: [&str; 5] = ["md", "txt", "csv", "ics", "html"]; // html: a canvas page saved from a chat // ics: a calendar file (plain text) from the Today page

/// Splits a file name into (stem, ending). The ending is kept only if it is
/// on the short list above; otherwise the whole name is the stem and the
/// ending is "md".
fn split_safe_extension(name: &str) -> (&str, &'static str) {
    if let Some((stem, ext)) = name.rsplit_once('.') {
        let ext = ext.to_ascii_lowercase();
        if let Some(known) = SAFE_EXTENSIONS.iter().find(|e| **e == ext) {
            return (stem, known);
        }
    }
    (name, "md")
}

/// Keep only letters, numbers, dash and underscore, and end with .md, .txt
/// or .csv, so a chat title can never point outside the Downloads folder.
fn safe_file_name(name: &str) -> String {
    // Take a known ending off first, then replace everything unusual.
    let (without_ext, ext) = split_safe_extension(name);
    let cleaned: String = without_ext
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .collect();
    let stem = cleaned.trim_matches('-');
    let stem = if stem.is_empty() { "roundtable-export" } else { stem };
    let stem: String = stem.chars().take(60).collect();
    format!("{stem}.{ext}")
}

/// Saves a Markdown export to the user's Downloads folder and returns the
/// file name used. Never overwrites: adds " (2)", " (3)"... if needed.
#[tauri::command]
fn save_to_downloads(file_name: String, contents: String) -> Result<String, String> {
    // USERPROFILE on Windows, HOME elsewhere. No extra crate needed.
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .ok_or("Couldn't find your Downloads folder.")?;
    let folder = std::path::PathBuf::from(home).join("Downloads");
    std::fs::create_dir_all(&folder).map_err(|e| format!("Couldn't open your Downloads folder ({e})."))?;

    let base = safe_file_name(&file_name);
    // safe_file_name always ends with a known ending, so this split is safe.
    let (stem, ext) = split_safe_extension(&base);
    let mut name = base.clone();
    let mut n = 2;
    while folder.join(&name).exists() {
        name = format!("{stem} ({n}).{ext}");
        n += 1;
    }
    std::fs::write(folder.join(&name), contents).map_err(|e| format!("Couldn't save the file ({e})."))?;
    Ok(name)
}

/// Largest picture "Save to Downloads" writes (30 MB).
const MAX_DOWNLOAD_PICTURE_BYTES: usize = 30_000_000;

/// Save a picture (base64 PNG or JPEG) to Downloads, never overwriting. Returns the file name used.
#[tauri::command]
fn save_image_to_downloads(file_name: String, base64: String) -> Result<String, String> {
    // Check the size before decoding, so a huge text is refused without copying it.
    if base64_too_big(&base64, MAX_DOWNLOAD_PICTURE_BYTES) {
        return Err("That picture is too big to save.".to_string());
    }
    let bytes = base64_decode(&base64).ok_or("That picture's data is damaged, so it wasn't saved. Try making it again.")?;
    if bytes.len() > MAX_DOWNLOAD_PICTURE_BYTES {
        return Err("That picture is too big to save.".to_string());
    }
    let ext = if bytes.starts_with(&[0xFF, 0xD8]) { "jpg" } else { "png" };
    let stem: String = file_name.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' }).take(60).collect();
    let stem = stem.trim_matches('-');
    let stem = if stem.is_empty() { "roundtable-picture" } else { stem };
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).ok_or("Couldn't find your Downloads folder.")?;
    let folder = std::path::PathBuf::from(home).join("Downloads");
    std::fs::create_dir_all(&folder).map_err(|e| format!("Couldn't open your Downloads folder ({e})."))?;
    let mut name = format!("{stem}.{ext}");
    let mut n = 2;
    while folder.join(&name).exists() {
        name = format!("{stem} ({n}).{ext}");
        n += 1;
    }
    std::fs::write(folder.join(&name), bytes).map_err(|e| format!("Couldn't save the picture ({e})."))?;
    Ok(name)
}

/// The folder where roundtable discussions are saved as files:
/// Documents\Roundtable\Discussions. Created if it doesn't exist.
fn discussions_folder() -> Result<std::path::PathBuf, String> {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .ok_or("Couldn't find your Documents folder.")?;
    let folder = std::path::PathBuf::from(home).join("Documents").join("Roundtable").join("Discussions");
    std::fs::create_dir_all(&folder).map_err(|e| format!("Couldn't make the Discussions folder ({e})."))?;
    Ok(folder)
}

/// Saves (or updates) one discussion file and returns its full path.
/// Unlike exports, this overwrites: the same chat always updates its own file.
#[tauri::command]
fn save_discussion(file_name: String, contents: String) -> Result<String, String> {
    let path = discussions_folder()?.join(safe_file_name(&file_name));
    std::fs::write(&path, contents).map_err(|e| format!("Couldn't save the discussion ({e})."))?;
    Ok(path.to_string_lossy().to_string())
}

/// Opens the Discussions folder in File Explorer.
#[tauri::command]
fn open_discussions_folder() -> Result<(), String> {
    let folder = discussions_folder()?;
    #[cfg(windows)]
    let program = "explorer";
    #[cfg(target_os = "macos")]
    let program = "open";
    #[cfg(all(unix, not(target_os = "macos")))]
    let program = "xdg-open";
    Command::new(program).arg(folder).spawn().map(|_| ()).map_err(|e| format!("Couldn't open the folder ({e})."))
}

// ---------- Attached pictures ----------
// Each picture you attach is saved as its own file in the app's data folder:
// %APPDATA%\com.brucietheg.roundtable\pictures\<id>.jpg (or .png).
// JavaScript works with pictures as base64 text, so these commands turn base64
// into bytes when saving, and back into base64 when reading.

/// The largest picture file we save or read: 8 MB. Pictures are shrunk to
/// a few hundred KB before saving, so this only stops mistakes.
const MAX_PICTURE_BYTES: usize = 8 * 1024 * 1024;

/// True if `file` is a name we made: 1–64 lower-case letters, digits or dashes,
/// then ".jpg" or ".png". No slashes, dots or drive letters can get through,
/// so a name can never point outside the pictures folder.
fn is_safe_picture_name(file: &str) -> bool {
    let (stem, ext) = match file.rsplit_once('.') {
        Some(parts) => parts,
        None => return false,
    };
    (ext == "jpg" || ext == "png")
        // At least 8 characters, so a name can never be a Windows device name
        // like "con", "nul" or "com1" (those can't be normal files).
        && stem.len() >= 8
        && stem.len() <= 64
        && stem.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// The full path of one checked picture file, inside the app data folder's
/// "pictures" folder (created if needed).
fn picture_path(app: &tauri::AppHandle, file: &str) -> Result<std::path::PathBuf, String> {
    use tauri::Manager; // gives `app.path()`
    if !is_safe_picture_name(file) {
        return Err("That picture name isn't allowed.".to_string());
    }
    let folder = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Couldn't find Roundtable's data folder ({e})."))?
        .join("pictures");
    std::fs::create_dir_all(&folder).map_err(|e| format!("Couldn't make the pictures folder ({e})."))?;
    Ok(folder.join(file))
}

const BASE64_LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/// Bytes -> base64 text. Every 3 bytes (24 bits) become 4 letters of 6 bits each.
pub(crate) fn base64_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(BASE64_LETTERS[((n >> (18 - 6 * i)) & 63) as usize] as char);
            } else {
                out.push('='); // padding when the last chunk is short
            }
        }
    }
    out
}

/// True when base64 `text` is sure to decode to more than `max_bytes` (every 4 letters
/// are 3 bytes; up to 2 letters may be "=" padding). Used to refuse a too-big file
/// BEFORE decoding it, so a huge text is never copied. Callers still check the exact size after.
pub(crate) fn base64_too_big(text: &str, max_bytes: usize) -> bool {
    text.len().saturating_sub(2) * 3 / 4 > max_bytes
}

/// The value (0-63) of one base64 letter. The web-safe letters - and _ count as + and /.
fn base64_value(c: u8) -> Option<u32> {
    match c {
        b'-' => Some(62),
        b'_' => Some(63),
        _ => BASE64_LETTERS.iter().position(|&l| l == c).map(|p| p as u32),
    }
}

/// Base64 text -> bytes (the app's one decoder). Spaces and line breaks are skipped.
/// Returns None for anything that isn't valid base64, including text of an
/// impossible length (e.g. 5 letters) or too much padding.
pub(crate) fn base64_decode(raw: &str) -> Option<Vec<u8>> {
    let full: String = raw.chars().filter(|c| !c.is_ascii_whitespace()).collect();
    let text = full.trim_end_matches('=');
    let padding = full.len() - text.len();
    if padding > 2 || (padding > 0 && full.len() % 4 != 0) || text.len() % 4 == 1 {
        return None;
    }
    let mut out = Vec::with_capacity(text.len() * 3 / 4);
    let mut bits: u32 = 0;
    let mut count = 0;
    for c in text.bytes() {
        // `?` returns None right away if `c` isn't a base64 letter.
        let value = base64_value(c)?;
        bits = (bits << 6) | value;
        count += 6;
        if count >= 8 {
            count -= 8;
            out.push((bits >> count) as u8);
            bits &= (1 << count) - 1;
        }
    }
    Some(out)
}

/// Saves one picture (sent as base64 text) as `pictures/<file>`.
#[tauri::command]
fn save_picture(app: tauri::AppHandle, file: String, data: String) -> Result<(), String> {
    let path = picture_path(&app, &file)?;
    // Check the size before decoding, so a huge text is refused without copying it.
    if base64_too_big(&data, MAX_PICTURE_BYTES) {
        return Err("That picture is too big to save.".to_string());
    }
    let bytes = base64_decode(&data).ok_or("That picture's data is damaged, so it wasn't saved.")?;
    if bytes.is_empty() {
        return Err("That picture is empty, so it wasn't saved. Try adding it again.".to_string());
    }
    if bytes.len() > MAX_PICTURE_BYTES {
        return Err("That picture is too big to save.".to_string());
    }
    std::fs::write(&path, bytes).map_err(|e| format!("Couldn't save the picture ({e})."))
}

/// Reads one saved picture back as base64 text.
#[tauri::command]
fn read_picture(app: tauri::AppHandle, file: String) -> Result<String, String> {
    let path = picture_path(&app, &file)?;
    // Check the size first (without reading the file), so a huge file is never loaded.
    let size = std::fs::metadata(&path).map_err(|_| "This picture's file is missing. It may have been deleted.".to_string())?.len();
    if size > MAX_PICTURE_BYTES as u64 {
        return Err("This picture's file is too big to open.".to_string());
    }
    let bytes = std::fs::read(&path).map_err(|e| format!("Couldn't open this picture's file ({e})."))?;
    Ok(base64_encode(&bytes))
}

/// Deletes one saved picture. A file that's already gone counts as deleted.
#[tauri::command]
fn delete_picture(app: tauri::AppHandle, file: String) -> Result<(), String> {
    let path = picture_path(&app, &file)?;
    match std::fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Couldn't delete the picture ({e}).")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picture_names_are_checked() {
        assert!(is_safe_picture_name("k3x9f2a1m0ab.jpg"));
        assert!(is_safe_picture_name("a-b-1234.png"));
        for bad in [
            "", ".jpg", "abcdefgh.gif", "abcdefgh.JPG", "Abcdefgh.jpg", "../abcdefgh.jpg", "..\\abcdefgh.jpg", "ab/cdefgh.jpg",
            "c:abcdefgh.jpg", "abcdefgh.jpg.exe", "abcd.efgh.jpg", "abcd efgh.jpg", "abcdefgh.jpg ", "\u{0}abcdefgh.jpg",
            // Windows device names, and anything shorter than 8 characters
            "con.jpg", "nul.png", "prn.jpg", "aux.jpg", "com1.jpg", "lpt9.png", "abcdefg.jpg",
        ] {
            assert!(!is_safe_picture_name(bad), "{bad:?}");
        }
        assert!(!is_safe_picture_name(&format!("{}.jpg", "a".repeat(65))));
    }

    #[test]
    fn base64_round_trips() {
        assert_eq!(base64_encode(b""), "");
        assert_eq!(base64_encode(b"M"), "TQ==");
        assert_eq!(base64_encode(b"Ma"), "TWE=");
        assert_eq!(base64_encode(b"Man"), "TWFu");
        assert_eq!(base64_decode("TQ==").unwrap(), b"M");
        assert_eq!(base64_decode("TWE=").unwrap(), b"Ma");
        assert_eq!(base64_decode("TWFu").unwrap(), b"Man");
        let all: Vec<u8> = (0..=255).collect();
        assert_eq!(base64_decode(&base64_encode(&all)).unwrap(), all);
        assert!(base64_decode("not base64!").is_none());
        // Wrong lengths and too much padding are refused.
        assert!(base64_decode("TWFuT").is_none()); // 5 letters can't happen
        assert!(base64_decode("TQ=").is_none()); // padded but not a multiple of 4
        assert!(base64_decode("T===").is_none()); // 3 padding characters
        assert_eq!(base64_decode("TWE").unwrap(), b"Ma"); // unpadded but a possible length is fine
    }

    #[test]
    fn allows_plain_web_links() {
        assert!(is_safe_external_url("https://ollama.com/download"));
        assert!(is_safe_external_url("HTTPS://platform.claude.com/settings/keys"));
        assert!(is_safe_external_url("http://example.com/a?b=1#c"));
        // & joins search settings after the ? (a search link, a map link).
        assert!(is_safe_external_url("https://a.com/?a=1&b=2"));
        assert!(is_safe_external_url("https://www.google.com/search?q=pla+tolerance&hl=en"));
    }

    #[test]
    fn rejects_unsafe_links() {
        for bad in [
            "javascript:alert(1)",
            "file:///C:/Windows",
            "https://",
            "https://.evil",
            "https://user@evil.com",
            "https://a.com/x y",
            "https://a.com/\"x",
            "https://a.com/a,b",
            "https://a.com/a&b",
            "https://a&b.com/?x=1",
            "https://a.com/?a=1&b=2|calc",
            "https://a.com/|calc",
            "https://a.com/^x",
            "https://a.com/\u{7}",
            "https://a.com/<x>",
        ] {
            assert!(!is_safe_external_url(bad), "{bad}");
        }
    }

    #[test]
    fn base64_decodes() {
        // One decoder for pictures, dropped files and Save to Downloads.
        assert_eq!(base64_decode("aGVsbG8=").unwrap(), b"hello");
        assert!(base64_decode("@@").is_none());
        // Line breaks are skipped; web-safe letters (- and _) work like + and /.
        assert_eq!(base64_decode("aGVs\r\nbG8=").unwrap(), b"hello");
        assert_eq!(base64_decode("-_-_").unwrap(), base64_decode("+/+/").unwrap());
    }

    #[test]
    fn too_big_base64_is_caught_before_decoding() {
        let three_mb = base64_encode(&vec![7u8; 3_000_000]);
        assert!(!base64_too_big(&three_mb, 3_000_000), "exactly the limit is fine");
        assert!(base64_too_big(&three_mb, 2_999_000));
        // Padding never makes a file at the limit look too big.
        for n in [1usize, 2, 3, 100, 101, 102] {
            let text = base64_encode(&vec![1u8; n]);
            assert!(!base64_too_big(&text, n), "{n} bytes");
            assert_eq!(base64_decode(&text).unwrap().len(), n);
        }
        assert!(!base64_too_big("", 0));
    }

    #[test]
    fn file_names_stay_simple() {
        assert_eq!(safe_file_name("chat.md"), "chat.md");
        assert_eq!(safe_file_name("..\\..\\evil.md"), "evil.md");
        assert_eq!(safe_file_name("a/b:c"), "a-b-c.md");
        assert_eq!(safe_file_name(""), "roundtable-export.md");
        assert_eq!(safe_file_name("usage-2026.csv"), "usage-2026.csv");
        assert_eq!(safe_file_name("notes.TXT"), "notes.txt");
        assert_eq!(safe_file_name("run.exe"), "run-exe.md");
        assert_eq!(safe_file_name("..\\x.csv"), "x.csv");
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        // The Workspace's Preview tab: rtpreview://<project>/<file> serves only that project's files.
        .register_uri_scheme_protocol("rtpreview", |ctx, request| project_fs::preview_response(ctx.app_handle(), &request))
        .invoke_handler(tauri::generate_handler![
            system_ram_gb,
            start_ollama,
            open_external,
            save_to_downloads,
            save_image_to_downloads,
            save_discussion,
            open_discussions_folder,
            save_picture,
            read_picture,
            delete_picture,
            cli::cli_detect,
            cli::cli_open_login,
            cli::cli_run,
            cli::cli_stop,
            ollama_dir::ollama_models_info,
            ollama_dir::set_ollama_models_dir,
            secrets::protect_text,
            secrets::unprotect_text,
            secrets::secure_keys_file,
            brain::brain_init,
            brain::brain_list,
            brain::brain_read,
            brain::brain_write,
            brain::brain_move,
            brain::brain_delete,
            brain::brain_open,
            brain::brain_version_save,
            brain::brain_version_list,
            brain::brain_version_read,
            cli::cli_run_agent,
            project_fs::project_list,
            project_fs::project_create,
            project_fs::project_files,
            project_fs::project_read,
            project_fs::project_write,
            project_fs::project_write_bytes,
            project_fs::project_delete,
            project_fs::project_remove,
            project_fs::project_meta_read,
            project_fs::project_meta_write,
            project_fs::project_open,
            project_fs::project_open_file,
            project_fs::project_read_bytes,
            project_fs::project_export_zip,
            project_fs::project_run,
            project_fs::project_run_stop,
            project_fs::checkpoint_save,
            project_fs::checkpoint_list,
            project_fs::checkpoint_restore,
            project_fs::checkpoint_branch,
            mcp::mcp_start,
            mcp::mcp_send,
            mcp::mcp_stop,
            mcp::mcp_allow_url,
            project_fs::canvas_write,
            applog::log_append,
            applog::log_tail,
            applog::log_open_folder
        ])
        .build(tauri::generate_context!())
        .expect("error while running Roundtable")
        .run(|_app, event| {
            // Local tool servers, subscription-app questions and project commands stop with the app.
            // (jobs.rs also ends them if Roundtable crashes; this is the normal, tidy way.)
            if let tauri::RunEvent::Exit = event {
                mcp::stop_all();
                cli::stop_all();
                project_fs::stop_all_runs();
            }
        });
}
