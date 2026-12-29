use super::accounts::Profiles;
use super::context::{display, Context, Provider, Request};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::thread;
use std::time::{Duration, Instant};

fn search_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<_> =
        std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).collect();
    if let Some(home) = std::env::home_dir() {
        dirs.push(home.join(".local/bin"));
        #[cfg(windows)]
        {
            let local = std::env::var_os("LOCALAPPDATA")
                .map(PathBuf::from)
                .unwrap_or_else(|| home.join("AppData/Local"));
            dirs.extend([
                local.join("Microsoft/WinGet/Links"),
                home.join(".codex/bin"),
                local.join("Programs/nodejs"),
                local.join("Programs/Codex"),
                local.join("Programs/Codex/resources"),
                local.join("Programs/ClaudeCode"),
            ]);
            if let Some(appdata) = std::env::var_os("APPDATA") {
                dirs.push(PathBuf::from(appdata).join("npm"));
            }
            if let Some(programs) = std::env::var_os("ProgramFiles") {
                dirs.push(PathBuf::from(&programs).join("nodejs"));
                dirs.push(PathBuf::from(programs).join("GitHub CLI"));
            }
        }
    }
    dirs.extend([
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
    ]);
    dirs.retain(|p| p.is_absolute());
    dirs
}

#[cfg(windows)]
fn packaged(local: &Path, name: &str) -> Option<PathBuf> {
    let package = match name {
        "codex" => "OpenAI.Codex",
        "claude" => "Anthropic.ClaudeCode",
        _ => return None,
    };
    let folder = local
        .join("Microsoft/WinGet/Packages")
        .join(format!("{package}_Microsoft.Winget.Source_8wekyb3d8bbwe"));
    let filename = format!("{name}.exe");
    let arch = std::env::consts::ARCH;
    for candidate in [
        folder.join(&filename),
        folder.join(format!("{name}-{arch}-pc-windows-msvc.exe")),
        local.join("OpenAI/Codex/bin").join(&filename),
    ] {
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    if name != "codex" {
        return None;
    }
    std::fs::read_dir(local.join("OpenAI/Codex/bin"))
        .ok()?
        .flatten()
        .filter(|entry| {
            entry
                .file_name()
                .to_str()
                .is_some_and(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_hexdigit()))
        })
        .map(|entry| entry.path().join(&filename))
        .filter(|path| path.is_file())
        .max_by_key(|path| path.metadata().and_then(|m| m.modified()).ok())
}

pub(crate) fn executable(name: &str) -> Option<PathBuf> {
    for dir in search_dirs() {
        let path = dir.join(format!("{name}{}", std::env::consts::EXE_SUFFIX));
        if path.is_file() {
            return Some(path);
        }
    }
    #[cfg(windows)]
    if let Some(local) = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
    {
        if let Some(path) = packaged(&local, name) {
            return Some(path);
        }
    }
    #[cfg(windows)]
    if name == "codex" {
        static APP: std::sync::OnceLock<Option<PathBuf>> = std::sync::OnceLock::new();
        return APP.get_or_init(||{
            let system=PathBuf::from(std::env::var_os("SystemRoot")?);
            if !system.is_absolute(){return None}
            let cmd=Command::new(system.join("System32/WindowsPowerShell/v1.0/powershell.exe"));
            let (ok,location)=inspect(cmd,&["-NoLogo","-NoProfile","-NonInteractive","-Command","[Console]::OutputEncoding = [Text.Encoding]::UTF8; (Get-AppxPackage -Name OpenAI.Codex).InstallLocation"],&super::STOPPING)?;
            let path=Path::new(location.trim_start_matches('\u{feff}')).join("app/resources/codex.exe");
            (ok&&path.is_absolute()&&path.is_file()).then_some(path)
        }).clone();
    }
    None
}

pub(super) fn cli(provider: Provider) -> Result<Command, String> {
    let name = if provider == Provider::Codex {
        "codex"
    } else {
        "claude"
    };
    let cmd = if let Some(path) = executable(name) {
        Command::new(path)
    } else if cfg!(windows) {
        let rel = if name == "codex" {
            "node_modules/@openai/codex/bin/codex.js"
        } else {
            "node_modules/@anthropic-ai/claude-code/cli.js"
        };
        let script = search_dirs()
            .into_iter()
            .map(|p| p.join(rel))
            .find(|p| p.is_file());
        match (executable("node"), script) {
            (Some(node), Some(script)) => {
                let mut cmd = Command::new(node);
                cmd.arg(script);
                cmd
            }
            _ => return Err(unavailable(name)),
        }
    } else {
        return Err(unavailable(name));
    };
    Ok(cmd)
}

fn unavailable(name: &str) -> String {
    format!("The {name} CLI was not found. Open Settings / AI accounts for setup and sign-in help. If you just installed it, restart Shed.")
}

pub(super) fn configure(cmd: &mut Command) {
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(cmd, 0x08000000);
    #[cfg(unix)]
    {
        std::os::unix::process::CommandExt::process_group(cmd, 0);
        if let Ok(path) = std::env::join_paths(search_dirs()) {
            cmd.env("PATH", path);
        }
    }
    #[cfg(windows)]
    if executable("rg").is_none() {
        let mut dirs: Vec<_> =
            std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).collect();
        let bundled: Vec<_> = search_dirs()
            .into_iter()
            .chain(
                Path::new(cmd.get_program())
                    .parent()
                    .filter(|dir| dir.is_absolute())
                    .map(Path::to_path_buf),
            )
            .map(|dir| dir.join("codex-path"))
            .filter(|dir| dir.join("rg.exe").is_file())
            .collect();
        if !bundled.is_empty() {
            dirs.extend(bundled);
            if let Ok(path) = std::env::join_paths(dirs) {
                cmd.env("PATH", path);
            }
        }
    }
    cmd.env_remove("CODEX_WINDOWS_REGISTERED_CORE")
        .env_remove("CODEX_WINDOWS_SANDBOX_PACKAGE_FAMILY")
        .env_remove("CODEX_THREAD_ID")
        .env_remove("CLAUDECODE");
}

fn probe(
    provider: Provider,
    accounts: &Profiles,
    args: &[&str],
    stop: &AtomicBool,
) -> Option<(bool, String)> {
    if stop.load(Ordering::Acquire) {
        return None;
    }
    let mut cmd = cli(provider).ok()?;
    accounts.configure(&mut cmd, provider).ok()?;
    inspect(cmd, args, stop)
}

pub(crate) fn inspect(
    mut cmd: Command,
    args: &[&str],
    stop: &AtomicBool,
) -> Option<(bool, String)> {
    configure(&mut cmd);
    let mut child = cmd
        .args(args)
        .current_dir(std::env::temp_dir())
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()
        .ok()?;
    let start = Instant::now();
    let stdout = child.stdout.take()?;
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut out = String::new();
        if stdout.take(256 * 1024).read_to_string(&mut out).is_ok() {
            let _ = tx.send(out);
        }
    });
    loop {
        match child.try_wait() {
            Ok(Some(s)) => {
                let out = rx.recv_timeout(Duration::from_secs(2)).ok()?;
                return Some((s.success(), out.trim().to_owned()));
            }
            Ok(None)
                if !stop.load(Ordering::Acquire) && start.elapsed() < Duration::from_secs(12) =>
            {
                thread::sleep(Duration::from_millis(50))
            }
            _ => {
                stop_child(&mut child);
                return None;
            }
        }
    }
}

pub(super) fn check_flags(provider: Provider) -> &'static [&'static str] {
    match provider {
        Provider::Codex => &["--ignore-user-config", "--no-read-memories", "--web-search"],
        Provider::Claude => &[
            "--restricted",
            "--permission-prompts",
            "--strict-mcp-config",
            "--no-session-persistence",
        ],
    }
}

fn missing_flags(
    provider: Provider,
    accounts: &Profiles,
    stop: &AtomicBool,
) -> Result<Vec<String>, String> {
    let (args, flags): (&[&str], &[&str]) = match provider {
        Provider::Codex => (
            &["exec", "--help"],
            &["--subagents", "--no-subagents", "--effort"],
        ),
        Provider::Claude => (
            &["--help"],
            &["--forward-subagent-text", "--fallback-model", "--effort"],
        ),
    };
    let (_, help) = probe(provider, accounts, args, stop)
        .filter(|(ok, help)| *ok && !help.is_empty())
        .ok_or_else(||{let name=if provider==Provider::Codex{"codex"}else{"claude"};
            format!("The {name} CLI did not respond. Run {name} --version in a terminal and check AI accounts. Update the CLI if needed.")})?;
    let advertised: std::collections::HashSet<_> = help
        .split_whitespace()
        .flat_map(|token| token.split(['=', ',']))
        .collect();
    let missing: Vec<String> = flags
        .iter()
        .chain(check_flags(provider))
        .copied()
        .filter(|flag| !advertised.contains(*flag))
        .map(str::to_string)
        .collect();
    Ok(missing)
}

pub(super) fn details(provider: Provider, accounts: &Profiles) -> Value {
    let stop = &super::STOPPING;
    let version = probe(provider, accounts, &["--version"], stop)
        .filter(|p| p.0)
        .map(|p| p.1);
    let auth = version
        .as_ref()
        .and_then(|_| login_state(provider, accounts, stop));
    let missing = version
        .as_ref()
        .and_then(|_| missing_flags(provider, accounts, stop).ok());
    json!({"profile":accounts.get(provider).ok(),"installed":version.is_some(),"version":version.unwrap_or_default(),"loggedIn":auth == Some(true),"authChecked":auth.is_some(),"missingFlags":missing})
}

fn login_state(provider: Provider, accounts: &Profiles, stop: &AtomicBool) -> Option<bool> {
    match provider {
        Provider::Codex => probe(provider, accounts, &["login", "status"], stop).map(|p| p.0),
        Provider::Claude => probe(provider, accounts, &["auth", "status", "--json"], stop)
            .and_then(|p| serde_json::from_str::<Value>(&p.1).ok())
            .and_then(|v| v["loggedIn"].as_bool()),
    }
}

pub(super) fn prepare(req: &mut Request, stop: &AtomicBool) -> Result<Command, String> {
    let mut cmd = cli(req.provider)?;
    let profiles = req.accounts.clone().unwrap_or_default();
    let home = profiles.configure(&mut cmd, req.provider)?;
    let isolated = home.is_some();
    req.codex_home = if req.provider == Provider::Codex {
        home
    } else {
        None
    };
    req.missing_flags = missing_flags(req.provider, &profiles, stop)?;
    if (req.naming || req.delegated || isolated)
        && login_state(req.provider, &profiles, stop) != Some(true)
    {
        return Err("Open AI accounts and sign in to the selected CLI profile on this device, then try again.".into());
    }
    Ok(cmd)
}

pub(super) fn status(accounts: Profiles) -> Value {
    let copy = accounts.clone();
    let codex = thread::spawn(move || details(Provider::Codex, &copy));
    let claude = details(Provider::Claude, &accounts);
    json!({"codex":codex.join().unwrap_or_default(),"claude":claude})
}

pub(super) fn codex_home(profile: Option<&Path>) -> Option<PathBuf> {
    profile
        .map(Path::to_owned)
        .or_else(|| std::env::var_os("CODEX_HOME").map(PathBuf::from))
        .or_else(|| std::env::home_dir().map(|p| p.join(".codex")))
}

#[cfg(windows)]
fn windows_sandbox(cmd: &mut Command, home: &Path) {
    let config = match std::fs::read_to_string(home.join("config.toml")) {
        Ok(text) => match text.trim_start_matches('\u{feff}').parse::<toml::Table>() {
            Ok(config) => config,
            Err(_) => return,
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => toml::Table::new(),
        Err(_) => return,
    };
    if config
        .get("windows")
        .and_then(|v| v.get("sandbox"))
        .is_some()
    {
        return;
    }
    if config
        .get("features")
        .and_then(|v| v.get("prefer_mxc"))
        .is_none()
    {
        cmd.args(["-c", "features.prefer_mxc=true"]);
    }
    cmd.args(["-c", r#"windows.sandbox="elevated""#]);
}

fn workspace_env(cmd: &mut Command, root: &Path, read_only: bool, executable: &Path) {
    cmd.env("SHED_WORKSPACE", display(root))
        .env("SHED_READ_ONLY", if read_only { "1" } else { "0" });
    let Some(dir) = executable.parent() else {
        return;
    };
    let cli = dir.join(format!("shed{}", std::env::consts::EXE_SUFFIX));
    // Cargo calls the unbundled desktop binary shed too.
    if cli == executable
        || (dir
            .file_name()
            .is_some_and(|p| p == "debug" || p == "release")
            && dir.join("deps").is_dir())
        || !cli.is_file()
        || !dir
            .join(format!("shed-agent{}", std::env::consts::EXE_SUFFIX))
            .is_file()
    {
        return;
    }
    let path = cmd
        .get_envs()
        .find(|(k, _)| *k == "PATH")
        .and_then(|(_, v)| v.map(|p| p.to_owned()))
        .or_else(|| std::env::var_os("PATH"))
        .unwrap_or_default();
    let dirs =
        std::iter::once(dir.to_owned()).chain(std::env::split_paths(&path).filter(|p| p != dir));
    if let Ok(value) = std::env::join_paths(dirs) {
        cmd.env("PATH", value);
    }
}

pub(super) fn command(
    mut cmd: Command,
    root: &Path,
    req: &Request,
    ctx: &Context,
) -> Result<Command, String> {
    configure(&mut cmd);
    workspace_env(
        &mut cmd,
        root,
        req.read_only,
        &std::env::current_exe().map_err(|e| e.to_string())?,
    );
    cmd.current_dir(display(root));
    let supported = |flag: &str| !req.missing_flags.iter().any(|x| x == flag);
    let require = |flags: &[&str]| {
        if let Some(flag) = flags.iter().find(|f| !supported(f)) {
            return Err(format!(
                "Your local CLI lacks {flag}. Update it before continuing."
            ));
        }
        Ok(())
    };
    match req.provider {
        Provider::Codex => {
            cmd.args([
                "exec",
                "--json",
                "--ephemeral",
                "--skip-git-repo-check",
                if req.read_only && (!req.concepts || req.naming) {
                    "--disable"
                } else {
                    "--enable"
                },
                "image_generation",
                "--sandbox",
                if req.read_only {
                    "read-only"
                } else {
                    "workspace-write"
                },
            ]);
            #[cfg(windows)]
            if !req.naming {
                if let Some(home) = codex_home(req.codex_home.as_deref()) {
                    windows_sandbox(&mut cmd, &home);
                }
            }
            let flag = if req.subagents {
                "--subagents"
            } else {
                "--no-subagents"
            };
            if supported(flag) {
                cmd.arg(flag);
            } else {
                cmd.arg("-c")
                    .arg(format!("features.multi_agent={}", req.subagents));
            }
            for image in &ctx.images {
                cmd.arg("--image").arg(display(image));
            }
            cmd.args(["--color", "never"]);
            if req.naming {
                require(check_flags(req.provider))?;
                cmd.args([
                    "--ignore-user-config",
                    "--no-read-memories",
                    "--web-search",
                    "disabled",
                ]);
            } else if let Some(mode) = req
                .choice
                .web_search
                .as_deref()
                .filter(|s| !matches!(*s, "" | "default" | "auto"))
            {
                if !matches!(mode, "disabled" | "cached" | "live") {
                    return Err("Invalid web search mode".into());
                }
                require(&["--web-search"])?;
                cmd.args(["--web-search", mode]);
            }
        }
        Provider::Claude => {
            if let Some(model) = req
                .choice
                .fallback_model
                .as_deref()
                .filter(|s| !req.naming && !matches!(*s, "" | "default" | "none" | "auto"))
            {
                if !matches!(model, "haiku" | "sonnet" | "opus") {
                    return Err("Invalid Claude fallback model".into());
                }
                if req.choice.model.as_deref() != Some(model) {
                    require(&["--fallback-model"])?;
                    cmd.args(["--fallback-model", model]);
                }
            }
            require(check_flags(req.provider))?;
            let mut tools = if req.naming {
                String::new()
            } else {
                "Read,Glob,Grep".to_owned()
            };
            if !req.read_only {
                tools.push_str(",Edit,Write,Bash")
            }
            if req.subagents {
                tools.push_str(",Agent");
                if supported("--forward-subagent-text") {
                    cmd.arg("--forward-subagent-text");
                }
            }
            cmd.args([
                "--print",
                "--restricted",
                "--strict-mcp-config",
                "--verbose",
                "--output-format",
                "stream-json",
                "--include-partial-messages",
                "--no-session-persistence",
                "--permission-prompts",
                "none",
                "--permission-mode",
                if req.read_only { "plan" } else { "acceptEdits" },
                "--tools",
                &tools,
                "--add-dir",
            ])
            .arg(display(ctx.files.path()));
        }
    }
    if let Some(m) = req
        .choice
        .model
        .as_deref()
        .filter(|s| !matches!(*s, "" | "auto" | "default"))
    {
        if m.len() > 160
            || m.starts_with('-')
            || !m
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"._-:/[]".contains(&c))
        {
            return Err("Invalid agent model".into());
        }
        cmd.args(["--model", m]);
    }
    if let Some(e) = req
        .choice
        .effort
        .as_deref()
        .filter(|s| !matches!(*s, "" | "auto" | "default"))
    {
        if !matches!(
            e,
            "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max"
        ) {
            return Err("Invalid reasoning effort".into());
        }
        if req.provider == Provider::Codex && !supported("--effort") {
            cmd.arg("-c").arg(format!("model_reasoning_effort=\"{e}\""));
        } else {
            require(&["--effort"])?;
            cmd.args(["--effort", e]);
        }
    }
    if req.provider == Provider::Codex {
        cmd.arg("-");
    }
    Ok(cmd)
}

pub(crate) fn stop_tree(pid: u32) {
    if pid <= 1 || pid == std::process::id() {
        return;
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        if let Some(system) = std::env::var_os("SystemRoot") {
            let _ = Command::new(Path::new(&system).join("System32/taskkill.exe"))
                .args(["/T", "/F", "/PID", &pid.to_string()])
                .creation_flags(0x08000000)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
    }
    #[cfg(unix)]
    if let Ok(id) = i32::try_from(pid) {
        use nix::sys::signal::{killpg, Signal};
        use nix::unistd::{getpgrp, Pid};
        let group = Pid::from_raw(id);
        if group != getpgrp() {
            let _ = killpg(group, Signal::SIGKILL);
        }
    }
}

fn stop_child(child: &mut Child) {
    stop_tree(child.id());
    let _ = child.kill();
    let _ = child.wait();
}

pub(super) fn diagnostics(mut stderr: impl Read) -> String {
    let mut buffer = [0; 4096];
    let mut tail = Vec::new();
    let mut truncated = false;
    while let Ok(n) = stderr.read(&mut buffer) {
        if n == 0 {
            break;
        }
        tail.extend_from_slice(&buffer[..n]);
        if tail.len() > buffer.len() {
            tail.drain(..tail.len() - buffer.len());
            truncated = true;
        }
    }
    let raw = String::from_utf8_lossy(&tail);
    if raw.contains("PRIVATE KEY-----") {
        return " Potential credential hidden.".into();
    }
    let mut hint = "";
    let mut lines = Vec::new();
    for line in raw.lines().skip(usize::from(truncated)) {
        let line = super::events::small(line);
        let clean: String = line.chars().filter(|c| !c.is_control()).collect();
        let text = clean.to_ascii_lowercase();
        if text.contains("login") || text.contains("log in") || text.contains("authenticat") {
            hint = " Check CLI sign-in."
        } else if text.contains("unknown option") || text.contains("unexpected argument") {
            hint = " Update the local CLI."
        } else if text.contains("model") && text.contains("support") {
            hint = " Check the selected model."
        }
        if !clean.trim().is_empty() {
            lines.push(clean);
        }
    }
    if lines.is_empty() {
        return hint.into();
    }
    format!("{hint}\n{}", lines.join("\n"))
}

pub(super) fn execute(
    mut cmd: Command,
    input: String,
    stop: &AtomicBool,
    timeout: Option<Duration>,
    mut event: impl FnMut(Value),
) -> Result<(), String> {
    if stop.load(Ordering::Acquire) {
        return Ok(());
    }
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Cannot start agent: {e}"))?;
    let mut stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let (tx, rx) = mpsc::sync_channel(64);
    thread::spawn(move || {
        let _ = stdin.write_all(input.as_bytes());
    });
    thread::spawn(move || {
        for line in BufReader::new(stdout).split(b'\n').map_while(Result::ok) {
            if let Ok(value) = serde_json::from_slice::<Value>(&line) {
                if tx.send(value).is_err() {
                    break;
                }
            }
        }
    });
    let (err_tx, err_rx) = mpsc::channel();
    thread::spawn(move || {
        let _ = err_tx.send(diagnostics(stderr));
    });
    let mut exited = None;
    let start = Instant::now();
    let delay = Duration::from_millis(50);
    loop {
        if exited.is_none() && timeout.is_some_and(|limit| start.elapsed() > limit) {
            stop_child(&mut child);
            return Err("The CLI request timed out".into());
        }
        if stop.load(Ordering::Acquire) && exited.is_none() {
            stop_child(&mut child);
            return Ok(());
        }
        let disconnected = match rx.recv_timeout(delay) {
            Ok(v) => {
                event(v);
                false
            }
            Err(RecvTimeoutError::Disconnected) => true,
            Err(RecvTimeoutError::Timeout) => false,
        };
        if exited.is_none() {
            match child.try_wait() {
                Ok(Some(s)) => exited = Some((s, Instant::now())),
                Ok(None) => {
                    if disconnected {
                        thread::sleep(delay)
                    }
                }
                Err(e) => {
                    stop_child(&mut child);
                    return Err(e.to_string());
                }
            }
        }
        if let Some((status, at)) = exited {
            if disconnected || at.elapsed() > Duration::from_secs(2) {
                let hint = err_rx
                    .recv_timeout(Duration::from_millis(500))
                    .unwrap_or_default();
                if hint.contains("client approval request failed") {
                    event(json!({"type":"error","message":"Codex approval request failed"}));
                }
                if status.success() {
                    return Ok(());
                }
                return Err(format!("Agent exited with {status}.{hint}"));
            }
        }
    }
}

#[cfg(windows)]
#[test]
fn sandbox_defaults_respect_the_selected_profile() {
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("config.toml");
    let args = || {
        let mut cmd = Command::new("codex");
        windows_sandbox(&mut cmd, temp.path());
        cmd.get_args()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect::<Vec<_>>()
    };
    let fallback = r#"windows.sandbox="elevated""#;
    assert_eq!(args(), ["-c", "features.prefer_mxc=true", "-c", fallback]);
    assert!(!file.exists());
    std::fs::write(&file, "[features]\nprefer_mxc = false").unwrap();
    assert_eq!(args(), ["-c", fallback]);
    for existing in [
        "[windows]\nsandbox = 'elevated'",
        "windows.sandbox = 'unelevated'",
        "[invalid",
    ] {
        std::fs::write(&file, existing).unwrap();
        assert!(args().is_empty());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), existing);
    }
}

#[cfg(all(test, windows))]
#[test]
fn windows_cli_installations_work_without_path() {
    let dir = tempfile::tempdir().unwrap();
    let local = dir.path();
    for (name, package, file) in [
        (
            "codex",
            "OpenAI.Codex",
            format!("codex-{}-pc-windows-msvc.exe", std::env::consts::ARCH),
        ),
        ("claude", "Anthropic.ClaudeCode", "claude.exe".into()),
    ] {
        let path = local
            .join("Microsoft/WinGet/Packages")
            .join(format!("{package}_Microsoft.Winget.Source_8wekyb3d8bbwe"))
            .join(file);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "fixture").unwrap();
        assert_eq!(packaged(local, name).unwrap(), path);
        std::fs::remove_file(path).unwrap();
    }
    let bin = local.join("OpenAI/Codex/bin/a1b2c3/codex.exe");
    std::fs::create_dir_all(bin.parent().unwrap()).unwrap();
    std::fs::write(&bin, "fixture").unwrap();
    assert_eq!(packaged(local, "codex").unwrap(), bin);
}

#[test]
fn agents_prefer_bundled_cli_and_keep_tools() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let tool = dir.join("other");
    let file = |name: &str| dir.join(format!("{name}{}", std::env::consts::EXE_SUFFIX));
    std::fs::write(file("shed"), "").unwrap();
    std::fs::write(file("shed-agent"), "").unwrap();
    for agent in ["claude", "codex"] {
        for host in ["shed-agent", "shed-desktop"] {
            let mut cmd = Command::new(agent);
            cmd.env("PATH", &tool);
            workspace_env(&mut cmd, dir, true, &file(host));
            let env = |name: &str| cmd.get_envs().find(|(k, _)| *k == name).unwrap().1.unwrap();
            assert_eq!(env("SHED_READ_ONLY"), "1");
            assert_eq!(env("SHED_WORKSPACE"), dir.as_os_str());
            assert_eq!(
                std::env::split_paths(env("PATH")).collect::<Vec<_>>(),
                [dir, &tool]
            );
        }
    }
}
