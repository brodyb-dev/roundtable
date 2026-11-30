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
    // OpenSCAD's Windows installer doesn't add itself to PATH (projects can export STL files with it).
    if let Some(pf) = std::env::var_os("ProgramFiles") {
        dirs.push(PathBuf::from(pf).join("OpenSCAD"));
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
pub(crate) fn find_program(name: &str) -> Option<PathBuf> {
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
pub(crate) fn full_path_var() -> std::ffi::OsString {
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
    kill_in(runs(), run_id);
}

/// End the program running under `run_id` in `map`, and everything it started.
/// The list's lock is NOT held while taskkill runs (it can take a second or two),
/// so other runs can keep checking on their own programs meanwhile.
pub(crate) fn kill_in(map: &Mutex<HashMap<String, Child>>, run_id: &str) {
    let Some(pid) = map.lock().unwrap_or_else(|e| e.into_inner()).get(run_id).map(Child::id) else { return };
    kill_tree_by_pid(pid);
    // Then the top program itself, if it's still the same one.
    if let Some(child) = map.lock().unwrap_or_else(|e| e.into_inner()).get_mut(run_id) {
        if child.id() == pid {
            let _ = child.kill();
        }
    }
}

/// End a program AND everything it started. On Windows, npm, py, git and apps
/// installed with npm (claude.cmd) are launchers that start the real program as
/// their own child, so killing only the launcher would leave the real one running.
/// taskkill /T (part of Windows) ends the whole tree; no extra crate is needed.
pub(crate) fn kill_tree(child: &mut Child) {
    kill_tree_by_pid(child.id());
    let _ = child.kill();
}

/// The taskkill half of kill_tree: ends the programs a process started (Windows only;
/// elsewhere the caller's child.kill() is all there is).
pub(crate) fn kill_tree_by_pid(pid: u32) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let windir = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
        let _ = Command::new(windir.join("System32").join("taskkill.exe"))
            .args(["/T", "/F", "/PID", &pid.to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(0x0800_0000) // no console window
            .status();
    }
    #[cfg(not(windows))]
    let _ = pid;
}

/// Stop every subscription-app run (when Roundtable closes).
pub fn stop_all() {
    let ids: Vec<String> = runs().lock().unwrap_or_else(|e| e.into_inner()).keys().cloned().collect();
    for id in ids {
        kill_run(&id);
    }
}

/// Most error output kept from an app (its last lines are what's shown).
const MAX_ERR_BYTES: usize = 16_000;

/// Read everything from `r`, keeping only the LAST `max` bytes, so a chatty
/// program can't fill the PC's memory.
fn read_tail(r: &mut impl Read, max: usize) -> Vec<u8> {
    let mut kept: Vec<u8> = Vec::new();
    let mut buf = [0u8; 8192];
    while let Ok(n) = r.read(&mut buf) {
        if n == 0 {
            break;
        }
        kept.extend_from_slice(&buf[..n]);
        if kept.len() > max {
            kept.drain(..kept.len() - max);
        }
    }
    kept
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
    let result = run_in(exe, t.args, t.strip_env, &folder, prompt, &run_id, on_line);
    let _ = std::fs::remove_dir_all(&folder);
    result
}

// ---------- Agent mode (rework D4) ----------
// In a Workspace project, Claude Code and Codex may read and EDIT FILES inside
// the project folder, and nothing else: no commands, no network. Roundtable
// takes a checkpoint of the whole project first, so "Undo last change" works.
// Commands, installs and pushes always go through Roundtable's own gated tools.

const AGENT_PROMPT: &str = "You are a member of a small AI team inside the Roundtable app, working in this project folder. Read and edit files here only. You cannot run commands or use the internet. When you finish, say in a few plain sentences what you changed and why.";

/// The fixed arguments for a tool's agent mode, or None if it has none (Gemini CLI stays chat-only).
pub fn agent_args(tool_id: &str) -> Option<&'static [&'static str]> {
    match tool_id {
        "claude-code" => Some(&[
            "-p",
            "--output-format",
            "stream-json",
            "--verbose",
            "--include-partial-messages",
            "--no-session-persistence",
            "--strict-mcp-config",
            // Edits are accepted without asking, but only these file tools exist at all:
            "--permission-mode",
            "acceptEdits",
            // Only the person's own settings: a project can't add hooks or commands of its own.
            "--setting-sources",
            "user",
            "--tools",
            "Read,Edit,Write,Glob,Grep",
            "--disallowedTools",
            "Bash,WebFetch,WebSearch",
            "--append-system-prompt",
            AGENT_PROMPT,
        ]),
        // Codex isn't here: its "workspace-write" mode still runs commands (inside its
        // sandbox), and the owner's rule D4 is "files only, no commands". It stays
        // chat-only until that can be switched off and checked by hand on Windows.
        _ => None,
    }
}

/// Like cli_run, but in the project folder with the tool's agent arguments.
#[tauri::command(async)]
pub fn cli_run_agent(app: tauri::AppHandle, tool_id: String, prompt: String, run_id: String, folder: String, on_line: Channel<String>) -> Result<(i32, String), String> {
    let t = tool(&tool_id)?;
    let args = agent_args(&tool_id).ok_or("That app can't edit project files, so it can only chat.")?;
    if !valid_run_id(&run_id) {
        return Err("Bad run id.".to_string());
    }
    let exe = find_program(t.program).ok_or("That app isn't installed yet (or Roundtable can't find it).")?;
    let root = tauri::Manager::path(&app).document_dir().map_err(|_| "Couldn't find your Documents folder.".to_string())?.join(crate::project_fs::FOLDER_NAME);
    let project = crate::project_fs::project_dir(&root, &folder)?;
    if !project.is_dir() {
        return Err("That project folder isn't there any more.".to_string());
    }
    run_in(exe, args, t.strip_env, &project, prompt, &run_id, on_line)
}

/// Start the app in `folder`, send the prompt, stream its output lines. Returns (exit code, last error lines).
fn run_in(exe: PathBuf, args: &[&str], strip_env: &[&str], folder: &std::path::Path, prompt: String, run_id: &str, on_line: Channel<String>) -> Result<(i32, String), String> {
    let run_id = run_id.to_string();
    let mut cmd = Command::new(exe);
    cmd.args(args)
        .current_dir(folder)
        .env("PATH", full_path_var())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for var in strip_env {
        cmd.env_remove(var);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd.spawn().map_err(|e| format!("Couldn't start the app ({e})."))?;
    crate::jobs::adopt(&child); // ends with Roundtable, even after a crash
    let mut stdin = child.stdin.take().ok_or("Couldn't talk to the app.")?;
    let stdout = child.stdout.take().ok_or("Couldn't read the app's answer.")?;
    let mut stderr = child.stderr.take().ok_or("Couldn't read the app's errors.")?;
    {
        let mut map = runs().lock().unwrap_or_else(|e| e.into_inner());
        if map.contains_key(&run_id) {
            // Never replace a run that's still going (Stop would lose track of it).
            drop(map);
            kill_tree(&mut child);
            let _ = child.wait();
            return Err("That question is already running. Wait for it to finish, or press Stop, then try again.".to_string());
        }
        map.insert(run_id.clone(), child);
    }

    // Write the question, then close stdin so the app knows it's complete.
    std::thread::spawn(move || {
        let _ = stdin.write_all(prompt.as_bytes());
    });
    // Collect error output in the background (used for "not signed in" hints).
    let (err_tx, err_rx) = std::sync::mpsc::channel::<String>();
    std::thread::spawn(move || {
        let tail = read_tail(&mut stderr, MAX_ERR_BYTES);
        let _ = err_tx.send(String::from_utf8_lossy(&tail).into_owned());
    });
    // Time limit: stop the app if it runs too long. The timer waits on a channel
    // instead of sleeping, so it ends as soon as the run does (dropping `done_tx`),
    // and an old timer can never stop a later run that got the same id.
    let (done_tx, done_rx) = std::sync::mpsc::channel::<()>();
    let timer_id = run_id.clone();
    std::thread::spawn(move || {
        if let Err(std::sync::mpsc::RecvTimeoutError::Timeout) = done_rx.recv_timeout(TIME_LIMIT) {
            kill_run(&timer_id);
        }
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
                    break;
                }
            }
        }
    }
    drop(done_tx); // the run is over: the timer thread ends now

    let child = runs().lock().unwrap_or_else(|e| e.into_inner()).remove(&run_id);
    let code = child.and_then(|mut c| c.wait().ok()).and_then(|s| s.code()).unwrap_or(-1);
    // At most 5 s: a program the app started may keep the error output open.
    let err_text = err_rx.recv_timeout(Duration::from_secs(5)).unwrap_or_default();
    let tail: Vec<&str> = err_text.lines().rev().take(8).collect();
    let tail = tail.into_iter().rev().collect::<Vec<_>>().join("\n");
    Ok((code, tail))
}

/// Stop button: end a running question.
/// `async`: taskkill can take a moment, so it never runs on the window's thread.
#[tauri::command(async)]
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
    fn agent_mode_edits_files_only() {
        // Rework D4 done check 6: no command or network permission in the exact arguments.
        let claude = agent_args("claude-code").unwrap();
        let after = |flag: &str| claude.iter().position(|a| *a == flag).map(|i| claude[i + 1]);
        assert_eq!(after("--permission-mode"), Some("acceptEdits"));
        assert_eq!(after("--tools"), Some("Read,Edit,Write,Glob,Grep"));
        assert!(after("--disallowedTools").unwrap().contains("Bash"));
        assert!(after("--disallowedTools").unwrap().contains("WebFetch"));
        assert!(!claude.iter().any(|a| a.contains("bypassPermissions") || a.contains("dangerously")));
        assert_eq!(after("--setting-sources"), Some("user"), "no project-level hooks or settings");
        assert!(agent_args("codex").is_none(), "Codex stays chat-only: its sandbox still runs commands");
        assert!(agent_args("gemini").is_none(), "Gemini CLI stays chat-only");
        assert!(agent_args("ollama").is_none());
    }

    #[cfg(windows)]
    #[test]
    fn stop_ends_the_program_a_launcher_started() {
        // cmd.exe stands in for a launcher (npm.cmd, py.exe): the real program (ping) is its child.
        let mut child = Command::new("cmd").args(["/C", "ping -n 30 127.0.0.1"]).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().unwrap();
        let mut out = child.stdout.take().unwrap();
        std::thread::sleep(Duration::from_millis(500));
        let started = std::time::Instant::now();
        kill_tree(&mut child);
        let mut sink = Vec::new();
        let _ = out.read_to_end(&mut sink); // ends only when ping (the grandchild) is gone too
        assert!(started.elapsed() < Duration::from_secs(10), "the whole tree stopped");
        let _ = child.wait();
    }

    #[test]
    fn error_output_keeps_only_its_last_part() {
        let text: Vec<u8> = (0..50_000u32).map(|i| b'a' + (i % 26) as u8).collect();
        let tail = read_tail(&mut &text[..], 1000);
        assert_eq!(tail.len(), 1000);
        assert_eq!(&tail[..], &text[text.len() - 1000..]);
        assert_eq!(read_tail(&mut &b"short"[..], 1000), b"short");
    }

    #[test]
    fn stopping_an_unknown_run_does_nothing() {
        kill_run("not-running-123");
        stop_all();
    }

    #[test]
    fn run_ids_are_plain() {
        assert!(valid_run_id("abc123"));
        assert!(!valid_run_id(""));
        assert!(!valid_run_id("../x"));
        assert!(!valid_run_id("a b"));
    }
}
