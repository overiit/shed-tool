#[path = "agents/accounts.rs"]
pub(crate) mod accounts;
#[path = "agents/connection.rs"]
mod connection;
#[path = "agents/context.rs"]
mod context;
#[path = "agents/delegation.rs"]
mod delegation;
#[path = "agents/events.rs"]
mod events;
#[path = "agents/process.rs"]
pub(crate) mod process;
#[path = "agents/redact.rs"]
mod redact;
#[path = "agents/staging.rs"]
mod staging;
#[cfg(test)]
#[path = "agents/tests.rs"]
mod tests;

use context::Request;
use events::Stream;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, LazyLock, Mutex};
use std::time::Duration;

static JOBS: LazyLock<Mutex<HashMap<String, Arc<AtomicBool>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
static STOPPING: AtomicBool = AtomicBool::new(false);
static DRAINED: Condvar = Condvar::new();

pub fn shutdown() {
    STOPPING.store(true, Ordering::Release);
    cancel_all();
    staging::clear();
}

fn cancel_all() -> bool {
    let jobs = JOBS.lock().unwrap_or_else(|e| e.into_inner());
    for stop in jobs.values() {
        stop.store(true, Ordering::Release)
    }
    let (remaining, _) = DRAINED
        .wait_timeout_while(jobs, Duration::from_secs(3), |jobs| !jobs.is_empty())
        .unwrap_or_else(|e| e.into_inner());
    remaining.is_empty()
}

pub(crate) struct Job {
    id: String,
    stop: Arc<AtomicBool>,
}

impl Job {
    pub(crate) fn stopped(&self) -> bool {
        self.stop.load(Ordering::Acquire)
    }
    pub(crate) fn register(id: &str) -> Result<Self, String> {
        if id.trim().is_empty() {
            return Err("Missing request ID".into());
        }
        let mut jobs = JOBS.lock().unwrap_or_else(|e| e.into_inner());
        if STOPPING.load(Ordering::Acquire) {
            return Err("Shed is closing".into());
        }
        if jobs.contains_key(id) {
            return Err("This request is already running".into());
        }
        let stop = Arc::new(AtomicBool::new(false));
        jobs.insert(id.to_string(), stop.clone());
        Ok(Self {
            id: id.to_string(),
            stop,
        })
    }

    pub(crate) fn cancel(id: &str) -> bool {
        let jobs = JOBS.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(stop) = jobs.get(id) {
            stop.store(true, Ordering::Release);
            return true;
        }
        false
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        JOBS.lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&self.id);
        DRAINED.notify_all();
    }
}

pub fn run(
    root: &Path,
    op: &str,
    args: Value,
    emit: impl Fn(Value) + Send + Sync + 'static,
) -> Result<Value, String> {
    match op {
        "recover" => Ok(json!(cancel_all())),
        "stage" | "staged" | "unstage" => staging::run(root, op, args),
        "accounts" => accounts::manage(&args),
        "status" => Ok(process::status(accounts::selected()?)),
        "providerStatus" => connection::status(&args),
        "connectionTest" => connection::check(&args),
        "cancel" => Ok(json!({"cancelled":Job::cancel(args["id"].as_str().unwrap_or_default())})),
        "run" | "title" => {
            let mut req: Request =
                serde_json::from_value(args).map_err(|e| format!("Invalid agent request: {e}"))?;
            if req.accounts.is_none() {
                req.accounts = Some(accounts::selected()?);
            }
            if op == "title" {
                req.prepare_title()?;
                let dir = tempfile::tempdir().map_err(|e| e.to_string())?;
                let mut output = launch(dir.path(), req, &|_| {}, process::prepare)?;
                let title = output["text"]
                    .as_str()
                    .unwrap_or_default()
                    .lines()
                    .rev()
                    .map(str::trim)
                    .find(|line| !line.is_empty())
                    .unwrap_or_default()
                    .trim_matches(['"', '`'])
                    .chars()
                    .take(64)
                    .collect::<String>();
                if title.is_empty() && output["cancelled"] != true {
                    return Err("No title returned".into());
                }
                output["text"] = json!(title);
                return Ok(output);
            }
            launch(root, req, &emit, process::prepare).map_err(events::hide_home)
        }
        _ => Err("Unknown agent command".into()),
    }
}

fn launch(
    root: &Path,
    mut req: Request,
    emit: &dyn Fn(Value),
    mut prepare: impl FnMut(&mut Request, &AtomicBool) -> Result<std::process::Command, String>,
) -> Result<Value, String> {
    let job = Job::register(&req.id)?;
    let workspace = root.canonicalize().map_err(|e| e.to_string())?;
    if !workspace.is_dir() {
        return Err("Select a workspace folder first".into());
    }
    delegation::run(
        &workspace,
        &mut req,
        &job.stop,
        emit,
        |req, emit, preamble| {
            let prepared = prepare(req, &job.stop);
            invoke(&workspace, req, &job, prepared, emit, preamble)
        },
    )
}

fn capture_folder(root: &Path) -> Option<std::path::PathBuf> {
    let base = root.join(".shed");
    if base.is_symlink() {
        return None;
    }
    std::fs::create_dir_all(&base).ok()?;
    if !base.canonicalize().ok()?.starts_with(root) {
        return None;
    }
    let dir = tempfile::Builder::new()
        .prefix("capture-")
        .tempdir_in(base)
        .ok()?;
    std::fs::write(dir.path().join(".gitignore"), "*\n").ok()?;
    Some(dir.keep())
}

fn prepare_capture(root: &Path, ctx: &mut context::Context) -> Option<std::path::PathBuf> {
    let Some(dir) = capture_folder(root) else {
        ctx.input.insert_str(
            0,
            "Capture storage unavailable. Launch the game without recording and tell the user.\n",
        );
        return None;
    };
    let relative = dir
        .strip_prefix(root)
        .ok()?
        .to_string_lossy()
        .replace('\\', "/");
    let mut instructions = format!("Capture folder: {relative}\nSave final captures directly here. Shed displays them in chat automatically. Wait for a meaningful scene, capture a real PNG screenshot and, where supported, a 3-5 second WebM or MP4 clip and a game-only WAV excerpt. Keep intermediate files outside the capture folder. Verify outputs and omit blank, silent or broken samples. If a format is unavailable, explain briefly and still launch the game.\n");
    let script = ctx.files.path().join("capture-godot.ps1");
    if std::fs::write(&script, include_str!("agents/capture-godot.ps1")).is_ok() {
        instructions.push_str(&format!("For Godot 4 with pwsh available, if a separate four-second capture run is safe, use Shed's helper before launching normally: pwsh -NoProfile -File \"{}\" -Project \"<directory containing project.godot>\" -OutputFolder \"{relative}\" -Godot \"<path to Godot executable>\". It uses --write-movie and optionally ffmpeg. This capture run exits automatically.\n", context::display(&script)));
    }
    ctx.input.insert_str(0, &instructions);
    Some(dir)
}

fn invoke(
    workspace: &Path,
    req: &Request,
    job: &Job,
    prepared: Result<std::process::Command, String>,
    emit: &dyn Fn(Value),
    preamble: &str,
) -> Result<Value, String> {
    let mut stream = Stream::new(&req.id, workspace, req.read_only, emit);
    stream.codex_home = req.codex_home.clone();
    stream.concepts = req.concepts && req.read_only && !req.naming;
    if job.stop.load(Ordering::Acquire) {
        return Ok(stream.finish(true));
    }
    let cmd = prepared?;
    let context = req.prepare_with_stop(workspace, &job.stop);
    if job.stop.load(Ordering::Acquire) {
        return Ok(stream.finish(true));
    }
    let mut context = context?;
    let capture = if req.capture_game && !req.read_only && !req.delegated && !req.naming {
        prepare_capture(workspace, &mut context)
    } else {
        None
    };
    context.input.insert_str(0, preamble);
    let cmd = process::command(cmd, workspace, req, &context)?;
    let result = process::execute(
        cmd,
        context.input,
        &job.stop,
        req.naming.then_some(Duration::from_secs(60)),
        |event| stream.event(event),
    );
    if job.stop.load(Ordering::Acquire) {
        return Ok(stream.finish(true));
    }
    if let Some(dir) = capture {
        stream.captures(&dir);
    }
    if let Some(e) = stream.failure(result.err()) {
        let e = events::hide_home(e);
        emit(json!({"id":req.id,"type":"error","text":e,"status":"failed"}));
        let mut output = stream.finish(false);
        if !req.naming
            && output["media"]
                .as_array()
                .is_some_and(|files| !files.is_empty())
        {
            output["error"] = Value::String(e);
            return Ok(output);
        }
        return Err(e);
    }
    Ok(stream.finish(false))
}
