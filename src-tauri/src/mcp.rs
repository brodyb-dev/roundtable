//! MCP tool servers (Settings > Tools). Two jobs, no new crates:
//!
//! 1. Local servers ("stdio"): start the program the person typed in Settings, send
//!    it one JSON message per line, and stream each line it prints back to the app.
//!    The program runs without a console window and stops when Roundtable closes,
//!    when the person turns it off, or when they remove it.
//! 2. Remote servers (an https address): the app talks to them with the HTTP plugin,
//!    which only reaches addresses it was allowed to. `mcp_allow_url` adds just that
//!    one server's address at run time, so the app never gets "any website" access.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Mutex, OnceLock};
use tauri::ipc::Channel;
use tauri::Manager; // add_capability

struct Server {
    child: Child,
    /// Shared, so a write happens without holding the list's lock (a stuck server can't freeze the app).
    stdin: std::sync::Arc<Mutex<ChildStdin>>,
    /// Which start this is. A stopped copy's reader thread must never stop a newer copy.
    generation: u64,
}

static NEXT_GENERATION: AtomicU64 = AtomicU64::new(1);

/// Pure: text as a JSON string (for the "closed" note with the server's last error lines).
fn json_string(text: &str) -> String {
    let mut out = String::from("\"");
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => {}
            c if (c as u32) < 0x20 => out.push(' '),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn servers() -> &'static Mutex<HashMap<String, Server>> {
    static S: OnceLock<Mutex<HashMap<String, Server>>> = OnceLock::new();
    S.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Settings a tool server's key may never replace: Windows' own (the same list as
/// RESERVED in src/lib/mcp/servers.js, which tests/mcpEnv.test.js checks) plus ones
/// that make a program load other code when it starts.
const BLOCKED_ENV: &[&str] = &[
    "PATH", "PATHEXT", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA",
    "NODE_OPTIONS", "NODE_PATH", "LD_PRELOAD", "LD_LIBRARY_PATH", "PYTHONPATH", "PYTHONHOME", "PYTHONSTARTUP", "PYTHONUSERBASE", "PYTHONEXECUTABLE",
];

/// Pure: why a tool server's setting name can't be used, or None. Letter case doesn't
/// matter (Windows ignores it). DYLD_* (macOS) is refused as a group.
pub fn env_problem(name: &str) -> Option<String> {
    let upper = name.trim().to_ascii_uppercase();
    if upper.is_empty() || !upper.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return Some("A tool server's key needs a name of letters, numbers and _ only. Fix it in Settings > Tools.".to_string());
    }
    if BLOCKED_ENV.contains(&upper.as_str()) || upper.starts_with("DYLD_") {
        return Some(format!("{name} can't be set for a tool server (it changes which programs or code run). Remove it in Settings > Tools, then turn the server on again."));
    }
    None
}

/// Start a local MCP server. Each line it prints goes to `on_line`. Returns at once.
/// `async`: stopping an older copy first can take a moment, so it never runs on the window's thread.
#[tauri::command(async)]
pub fn mcp_start(id: String, command: String, args: Vec<String>, env: HashMap<String, String>, on_line: Channel<String>) -> Result<(), String> {
    mcp_stop(id.clone());
    if command.trim().is_empty() {
        return Err("Type the program to start, for example npx.".to_string());
    }
    if let Some(problem) = env.keys().find_map(|k| env_problem(k)) {
        return Err(problem);
    }
    let program = crate::cli::find_program(command.trim()).unwrap_or_else(|| command.trim().into());
    let mut cmd = Command::new(program);
    cmd.args(&args).env("PATH", crate::cli::full_path_var()).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    for (k, v) in env {
        cmd.env(k, v);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd.spawn().map_err(|e| format!("Couldn't start {command} ({e}). Check the program name and that it's installed."))?;
    crate::jobs::adopt(&child); // ends with Roundtable, even after a crash
    let stdin = child.stdin.take().ok_or("Couldn't talk to the server.")?;
    let stdout = child.stdout.take().ok_or("Couldn't read the server's answers.")?;
    let mut stderr = child.stderr.take().ok_or("Couldn't read the server's errors.")?;
    let generation = NEXT_GENERATION.fetch_add(1, Ordering::Relaxed);
    let replaced = servers().lock().unwrap().insert(id.clone(), Server { child, stdin: std::sync::Arc::new(Mutex::new(stdin)), generation });
    if let Some(old) = replaced {
        end(old); // two starts at once: never leave the older program running
    }

    // Keep the server's last error lines (shown if it stops, e.g. "package not found").
    let err_tail = std::sync::Arc::new(Mutex::new(String::new()));
    let tail = err_tail.clone();
    std::thread::spawn(move || {
        let mut buf = [0u8; 1024];
        while let Ok(n) = stderr.read(&mut buf) {
            if n == 0 {
                break;
            }
            let mut t = tail.lock().unwrap();
            t.push_str(&String::from_utf8_lossy(&buf[..n]));
            if t.len() > 2000 {
                let cut = t.len() - 2000;
                let cut = (cut..t.len()).find(|i| t.is_char_boundary(*i)).unwrap_or(t.len());
                t.drain(..cut);
            }
        }
    });

    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        let mut buf = Vec::new();
        loop {
            buf.clear();
            match reader.read_until(b'\n', &mut buf) {
                Ok(0) | Err(_) => break, // the server stopped
                Ok(_) => {
                    let line = String::from_utf8_lossy(&buf).trim().to_string();
                    if !line.is_empty() && on_line.send(line).is_err() {
                        break; // the window went away
                    }
                }
            }
        }
        let last = err_tail.lock().map(|t| t.trim().lines().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("\n")).unwrap_or_default();
        let _ = on_line.send(format!("{{\"roundtable\":\"closed\",\"stderr\":{}}}", json_string(&last)));
        // Only clean up THIS copy: a newer start under the same id keeps running.
        stop_if(&id, generation);
    });
    Ok(())
}

/// Send one JSON-RPC message (one line) to a running local server.
/// Async (off the window's thread), and the list's lock is let go before writing.
/// The write itself can wait (a busy server reads slowly), so it runs on a thread
/// meant for waiting (`spawn_blocking`), never on the app's shared async threads.
#[tauri::command]
pub async fn mcp_send(id: String, line: String) -> Result<(), String> {
    if line.contains('\n') {
        return Err("A message can't contain a line break.".to_string());
    }
    let stdin = {
        let all = servers().lock().unwrap_or_else(|e| e.into_inner());
        all.get(&id).map(|s| s.stdin.clone()).ok_or("That tool server isn't running. Turn it on in Settings > Tools.")?
    };
    tauri::async_runtime::spawn_blocking(move || {
        let mut pipe = stdin.lock().unwrap_or_else(|e| e.into_inner());
        pipe.write_all(format!("{line}\n").as_bytes()).and_then(|_| pipe.flush()).map_err(|e| format!("Couldn't reach the tool server ({e})."))
    })
    .await
    .map_err(|e| format!("Couldn't reach the tool server ({e}). Turn it off and on again in Settings > Tools."))?
}

/// Stop a local server (closing its input first, then ending it and every program it started).
/// `async`: ending the program can take a moment, so it never runs on the window's thread.
#[tauri::command(async)]
pub fn mcp_stop(id: String) {
    let server = servers().lock().unwrap().remove(&id);
    if let Some(s) = server {
        end(s);
    }
}

fn stop_if(id: &str, generation: u64) {
    let mut all = servers().lock().unwrap();
    if all.get(id).map(|s| s.generation) == Some(generation) {
        let s = all.remove(id).unwrap();
        drop(all);
        end(s);
    }
}

fn end(mut s: Server) {
    drop(s.stdin); // the last copy closes the pipe (a write in progress finishes first)
    // npx runs through cmd on Windows, so end the whole tree, not just the top program.
    crate::cli::kill_tree(&mut s.child);
    let _ = s.child.wait();
}

/// Stop every local server (when Roundtable closes).
pub fn stop_all() {
    let ids: Vec<String> = servers().lock().unwrap().keys().cloned().collect();
    for id in ids {
        mcp_stop(id);
    }
}

/// Pure: the address pattern the HTTP plugin may reach for one remote server.
/// Only http(s) addresses, and plain http only on this PC (localhost / 127.0.0.1).
pub fn allowed_pattern(url: &str) -> Result<String, String> {
    let u = url.trim();
    let rest = u.strip_prefix("https://").map(|r| ("https", r)).or_else(|| u.strip_prefix("http://").map(|r| ("http", r)));
    let (scheme, rest) = rest.ok_or("A tool server address starts with https://")?;
    let host = rest.split('/').next().unwrap_or("");
    let bare = host.split(':').next().unwrap_or("");
    // Only letters, digits, dots, dashes and a port: nothing that could change the allow rule.
    if host.is_empty() || !host.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == ':') {
        return Err("That address doesn't look right.".to_string());
    }
    if scheme == "http" && bare != "localhost" && bare != "127.0.0.1" {
        return Err("Use https:// for servers that aren't on this PC.".to_string());
    }
    Ok(format!("{scheme}://{host}/*"))
}

/// Let the HTTP plugin reach one remote MCP server (asked again at each start).
#[tauri::command]
pub fn mcp_allow_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let pattern = allowed_pattern(&url)?;
    let label = pattern.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect::<String>();
    let cap = format!(
        r#"{{"identifier":"mcp-{label}","windows":["main"],"permissions":[{{"identifier":"http:default","allow":[{{"url":"{pattern}"}}]}}]}}"#
    );
    app.add_capability(cap).map_err(|e| format!("Couldn't allow that address ({e})."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_safe_addresses() {
        assert_eq!(allowed_pattern("https://mcp.example.com/mcp").unwrap(), "https://mcp.example.com/*");
        assert_eq!(allowed_pattern("http://localhost:3000/mcp").unwrap(), "http://localhost:3000/*");
        assert!(allowed_pattern("http://example.com/mcp").is_err());
        assert!(allowed_pattern("ftp://x").is_err());
        assert!(allowed_pattern("https://user@evil.com").is_err());
        assert!(allowed_pattern("https://*.com").is_err());
        assert!(allowed_pattern("https://a.com\"},{\"url\":\"https://x").is_err());
        assert_eq!(json_string("a\"b\\c\nd"), "\"a\\\"b\\\\c\\nd\"");
    }

    #[test]
    fn env_names_that_change_which_programs_run_are_refused() {
        // Everything tests/mcpEnv.test.js expects the JS side to refuse is refused here too.
        for bad in ["PATH", "path", "WINDIR", "UserProfile", "LOCALAPPDATA", "PathExt", "ComSpec", "SystemRoot"] {
            assert!(env_problem(bad).is_some(), "{bad}");
        }
        // Plus names that make node, python or the system loader run other code.
        for bad in ["NODE_OPTIONS", "node_options", "LD_PRELOAD", "DYLD_INSERT_LIBRARIES", "dyld_library_path", "PYTHONPATH", "PYTHONSTARTUP", "PYTHONHOME", "", "A B", "X=Y"] {
            assert!(env_problem(bad).is_some(), "{bad}");
        }
        for ok in ["MESHY_API_KEY", "LOG_LEVEL", "PYTHONIOENCODING", "PYTHONUNBUFFERED", "TAVILY_API_KEY"] {
            assert!(env_problem(ok).is_none(), "{ok}");
        }
    }
}
