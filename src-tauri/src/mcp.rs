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
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Mutex, OnceLock};
use tauri::ipc::Channel;
use tauri::Manager; // add_capability

struct Server {
    child: Child,
    stdin: ChildStdin,
}

fn servers() -> &'static Mutex<HashMap<String, Server>> {
    static S: OnceLock<Mutex<HashMap<String, Server>>> = OnceLock::new();
    S.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Start a local MCP server. Each line it prints goes to `on_line`. Returns at once.
#[tauri::command]
pub fn mcp_start(id: String, command: String, args: Vec<String>, env: HashMap<String, String>, on_line: Channel<String>) -> Result<(), String> {
    mcp_stop(id.clone());
    if command.trim().is_empty() {
        return Err("Type the program to start, for example npx.".to_string());
    }
    let program = crate::cli::find_program(command.trim()).unwrap_or_else(|| command.trim().into());
    let mut cmd = Command::new(program);
    cmd.args(&args).env("PATH", crate::cli::full_path_var()).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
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
    let stdin = child.stdin.take().ok_or("Couldn't talk to the server.")?;
    let stdout = child.stdout.take().ok_or("Couldn't read the server's answers.")?;
    servers().lock().unwrap().insert(id.clone(), Server { child, stdin });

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
        let _ = on_line.send("{\"roundtable\":\"closed\"}".to_string());
        mcp_stop(id);
    });
    Ok(())
}

/// Send one JSON-RPC message (one line) to a running local server.
#[tauri::command]
pub fn mcp_send(id: String, line: String) -> Result<(), String> {
    if line.contains('\n') {
        return Err("A message can't contain a line break.".to_string());
    }
    let mut all = servers().lock().unwrap();
    let server = all.get_mut(&id).ok_or("That tool server isn't running. Turn it on in Settings > Tools.")?;
    server.stdin.write_all(format!("{line}\n").as_bytes()).and_then(|_| server.stdin.flush()).map_err(|e| format!("Couldn't reach the tool server ({e})."))
}

/// Stop a local server (closing its input first, then ending it).
#[tauri::command]
pub fn mcp_stop(id: String) {
    if let Some(mut s) = servers().lock().unwrap().remove(&id) {
        drop(s.stdin);
        let _ = s.child.kill();
        let _ = s.child.wait();
    }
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
    if host.is_empty() || host.contains('@') || host.contains('*') {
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
    }
}
