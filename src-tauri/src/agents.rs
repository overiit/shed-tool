mod context;
mod events;
mod process;
mod redact;
#[cfg(test)]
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
    let jobs = JOBS.lock().unwrap_or_else(|e| e.into_inner());
    for stop in jobs.values() {
        stop.store(true, Ordering::Release)
    }
    drop(DRAINED.wait_timeout_while(jobs, Duration::from_secs(3), |jobs| !jobs.is_empty()));
}

struct Job {
    id: String,
    stop: Arc<AtomicBool>,
}

impl Job {
    fn register(id: &str) -> Result<Self, String> {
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

    fn cancel(id: &str) -> bool {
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
        "status" => Ok(process::status()),
        "cancel" => Ok(json!({"cancelled":Job::cancel(args["id"].as_str().unwrap_or_default())})),
        "run" | "title" => {
            let mut req: Request =
                serde_json::from_value(args).map_err(|e| format!("Invalid agent request: {e}"))?;
            let cmd = process::cli(req.provider)?;
            req.missing_flags = process::missing_flags(req.provider)?;
            if op == "title" {
                req.prepare_title()?;
                let dir = tempfile::tempdir().map_err(|e| e.to_string())?;
                let mut output = launch(dir.path(), req, &|_| {}, cmd)?;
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
            launch(root, req, &emit, cmd)
        }
        _ => Err("Unknown agent command".into()),
    }
}

fn launch(
    root: &Path,
    req: Request,
    emit: &dyn Fn(Value),
    cmd: std::process::Command,
) -> Result<Value, String> {
    let job = Job::register(&req.id)?;
    if req.naming && !process::logged_in(req.provider) {
        return Err("Sign in to the local CLI before generating titles".into());
    }
    let workspace = root.canonicalize().map_err(|e| e.to_string())?;
    if !workspace.is_dir() {
        return Err("Select a workspace folder first".into());
    }
    let context = req.prepare(&workspace)?;
    let cmd = process::command(cmd, &workspace, &req, &context)?;
    let mut stream = Stream::new(&req.id, &workspace, req.read_only, emit);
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
    if let Some(e) = stream.failure(result.err()) {
        emit(json!({"id":req.id,"type":"error","text":e,"status":"failed"}));
        return Err(e);
    }
    Ok(stream.finish(false))
}
