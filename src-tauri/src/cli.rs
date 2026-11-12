// cli.rs – "use my subscription app" (ported from AI Hub v0.2's run_cli).
//
// Some people pay for Claude Pro/Max, ChatGPT Plus/Pro or use a Google account.
// The official command-line apps (Claude Code, Codex, Gemini CLI) sign in with
// those plans. The user installs and signs in to the app THEMSELVES; Roundtable
// never sees or handles their login. We just type the question into the app
// and read the answer back.
//
// Safety rules:
// - Only the three apps in TOOLS can run, with fixed arguments. JavaScript
//   picks a tool by name; it can't choose a program or add arguments.
// - No shell: the program is started directly. The question goes in through
//   stdin, never as a command-line argument.
// - Each question runs in its own empty temp folder, with a 10-minute limit.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::ipc::Channel;

struct Tool {
    id: &'static str,
    program: &'static str,
    args: &'static [&'static str],
    login_args: &'static [&'static str],
    /// API-key variables removed so the app uses the subscription login, not a key.
    strip_env: &'static [&'static str],
}

const TOOLS: &[Tool] = &[
    Tool {
        id: "claude-code",
        program: "claude",
        args: &[
            "-p",
            "--output-format",
            "stream-json",
            "--verbose",
            "--include-partial-messages",
            "--no-session-persistence",
            "--strict-mcp-config",
            "--tools",
            "",
            "--append-system-prompt",
            "You are being used as a general chat assistant inside the Roundtable app. Answer the message conversationally. Do not try to use tools or edit files.",
        ],
        login_args: &[],
        strip_env: &["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"],
    },
    Tool {
        id: "codex",
        program: "codex",
        args: &["exec", "--json", "--skip-git-repo-check", "--sandbox", "read-only", "-"],
        login_args: &["login"],
        strip_env: &["OPENAI_API_KEY", "CODEX_API_KEY"],
    },
    // Ollama account: `ollama signin` unlocks Ollama's cloud models. Only the
    // sign-in window is used; questions go through Ollama's normal local API.
    Tool {
        id: "ollama",
        program: "ollama",
        args: &[],
        login_args: &["signin"],
        strip_env: &[],
    },
    Tool {
        id: "gemini",
        program: "gemini",
        args: &["--output-format", "stream-json"],
        login_args: &[],
        strip_env: &["GEMINI_API_KEY", "GOOGLE_API_KEY"],
    },
];

const TIME_LIMIT: Duration = Duration::from_secs(600);

fn tool(id: &str) -> Result<&'static Tool, String> {
    TOOLS.iter().find(|t| t.id == id).ok_or_else(|| format!("Roundtable doesn't know the app \"{id}\"."))
}

/// Folders where installers put command-line apps, besides PATH.
/// (A desktop app's PATH can be shorter than a terminal's.)
fn extra_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
        let home = PathBuf::from(home);
        for sub in [".local/bin", ".claude/local", ".bun/bin", ".volta/bin", "scoop/shims", ".npm-global/bin"] {
            dirs.push(home.join(sub));
        }
    }
    if let Some(appdata) = std::env::var_os("APPDATA") {
        dirs.push(PathBuf::from(appdata).join("npm"));
    }
    for d in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] {
        dirs.push(PathBuf::from(d));
    }
    dirs
}

fn search_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    dirs.extend(extra_dirs());
    dirs
}

/// Like the `where` command: the full path of a program, or None.
fn find_program(name: &str) -> Option<PathBuf> {
    let exts: &[&str] = if cfg!(windows) { &[".exe", ".cmd", ".bat"] } else { &[""] };
    for dir in search_dirs() {
        for ext in exts {
            let candidate = dir.join(format!("{name}{ext}"));
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

/// A PATH that also has the extra folders, because npm apps need `node` from them.
fn full_path_var() -> std::ffi::OsString {
    std::env::join_paths(search_dirs()).unwrap_or_default()
}

/// Which subscription apps are installed, e.g. ["claude-code"].
#[tauri::command]
pub fn cli_detect() -> Vec<String> {
    TOOLS.iter().filter(|t| find_program(t.program).is_some()).map(|t| t.id.to_string()).collect()
}

/// Opens the app in its own terminal window so the user can sign in there.
#[tauri::command]
pub fn cli_open_login(tool_id: String) -> Result<(), String> {
    let t = tool(&tool_id)?;
    let exe = find_program(t.program).ok_or("That app isn't installed yet.")?;
    let folder = std::env::temp_dir().join("roundtable-cli").join("sign-in");
    std::fs::create_dir_all(&folder).map_err(|e| format!("Couldn't make a folder for the app ({e})."))?;
    let mut cmd = Command::new(exe);
    cmd.args(t.login_args).current_dir(folder).env("PATH", full_path_var());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
        cmd.creation_flags(CREATE_NEW_CONSOLE);
    }
    cmd.spawn().map(|_| ()).map_err(|e| format!("Couldn't open the app ({e})."))
}

/// Running questions, so Stop can end them. run id -> process.
fn runs() -> &'static Mutex<HashMap<String, Child>> {
    static RUNS: OnceLock<Mutex<HashMap<String, Child>>> = OnceLock::new();
    RUNS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn kill_run(run_id: &str) {
    if let Some(child) = runs().lock().unwrap().get_mut(run_id) {
        let _ = child.kill();
    }
}

/// Run ids are made by the app: letters and numbers only (they name a folder).
fn valid_run_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 40 && id.chars().all(|c| c.is_ascii_alphanumeric())
}

/// Sends `prompt` to the app and streams each output line to `on_line`.
/// (Not for "ollama", which is sign-in only.)
/// Returns (exit code, last lines of the app's error output).
/// `async` here means Tauri runs it on a background thread, not the window's.
#[tauri::command(async)]
pub fn cli_run(tool_id: String, prompt: String, run_id: String, on_line: Channel<String>) -> Result<(i32, String), String> {
    let t = tool(&tool_id)?;
    if t.args.is_empty() {
        return Err("That app is only used for signing in.".to_string());
    }
    if !valid_run_id(&run_id) {
        return Err("Bad run id.".to_string());
    }
    let exe = find_program(t.program).ok_or("That app isn't installed yet (or Roundtable can't find it).")?;
    let folder = std::env::temp_dir().join("roundtable-cli").join(&run_id);
    std::fs::create_dir_all(&folder).map_err(|e| format!("Couldn't make a folder for the app ({e})."))?;

    let mut cmd = Command::new(exe);
    cmd.args(t.args)
        .current_dir(&folder)
        .env("PATH", full_path_var())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for var in t.strip_env {
        cmd.env_remove(var);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd.spawn().map_err(|e| format!("Couldn't start the app ({e})."))?;
    let mut stdin = child.stdin.take().ok_or("Couldn't talk to the app.")?;
    let stdout = child.stdout.take().ok_or("Couldn't read the app's answer.")?;
    let mut stderr = child.stderr.take().ok_or("Couldn't read the app's errors.")?;
    runs().lock().unwrap().insert(run_id.clone(), child);

    // Write the question, then close stdin so the app knows it's complete.
    std::thread::spawn(move || {
        let _ = stdin.write_all(prompt.as_bytes());
    });
    // Collect error output in the background (used for "not signed in" hints).
    let err_reader = std::thread::spawn(move || {
        let mut text = String::new();
        let _ = stderr.read_to_string(&mut text);
        text
    });
    // Time limit: stop the app if it runs too long.
    let timer_id = run_id.clone();
    std::thread::spawn(move || {
        std::thread::sleep(TIME_LIMIT);
        kill_run(&timer_id);
    });

    let mut reader = BufReader::new(stdout);
    let mut buf = Vec::new();
    loop {
        buf.clear();
        match reader.read_until(b'\n', &mut buf) {
            Ok(0) | Err(_) => break, // finished, stopped, or the app closed
            Ok(_) => {
                let line = String::from_utf8_lossy(&buf).trim().to_string();
                if !line.is_empty() && on_line.send(line).is_err() {
                    kill_run(&run_id); // the window went away
                }
            }
        }
    }

    let child = runs().lock().unwrap().remove(&run_id);
    let code = child.and_then(|mut c| c.wait().ok()).and_then(|s| s.code()).unwrap_or(-1);
    let err_text = err_reader.join().unwrap_or_default();
    let tail: Vec<&str> = err_text.lines().rev().take(8).collect();
    let tail = tail.into_iter().rev().collect::<Vec<_>>().join("\n");
    let _ = std::fs::remove_dir_all(&folder);
    Ok((code, tail))
}

/// Stop button: end a running question.
#[tauri::command]
pub fn cli_stop(run_id: String) {
    kill_run(&run_id);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_tools() {
        assert!(tool("claude-code").is_ok());
        assert!(tool("cmd").is_err());
        assert!(tool("../claude").is_err());
    }

    #[test]
    fn run_ids_are_plain() {
        assert!(valid_run_id("abc123"));
        assert!(!valid_run_id(""));
        assert!(!valid_run_id("../x"));
        assert!(!valid_run_id("a b"));
    }
}
