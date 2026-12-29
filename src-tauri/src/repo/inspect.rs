use super::*;
use std::time::{Duration, Instant};

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::{mpsc, LazyLock, Mutex};

const FAILED: &str = "Could not read the project's Git settings.";
const TIMEOUT: &str = "Git address lookup timed out.";
static CHECKING: LazyLock<Mutex<HashSet<PathBuf>>> = LazyLock::new(Default::default);

fn collect(mut pipe: impl Read + Send + 'static) -> mpsc::Receiver<Result<String>> {
    let (send, receive) = mpsc::channel();
    std::thread::spawn(move || {
        let mut output = Vec::new();
        let data = match pipe.by_ref().take(65537).read_to_end(&mut output) {
            Ok(n) if n <= 65536 => utf8(output),
            _ => Err(FAILED.to_string()),
        };
        let _ = send.send(data);
    });
    receive
}

fn inspect(root: &Path, args: &[&str], until: Instant) -> Result<String> {
    let mut command = git(root);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = command.args(args).spawn().map_err(|_| FAILED)?;
    let output = collect(child.stdout.take().ok_or(FAILED)?);
    let errors = collect(child.stderr.take().ok_or(FAILED)?);
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => {
                return output
                    .recv_timeout(until.saturating_duration_since(Instant::now()))
                    .map_err(|_| TIMEOUT)?
            }
            Ok(Some(_)) => {
                if let Ok(Ok(e)) =
                    errors.recv_timeout(until.saturating_duration_since(Instant::now()))
                {
                    if e.contains("detected dubious ownership") {
                        return Err("Git declined the folder ownership.".into());
                    }
                }
                return Err(FAILED.into());
            }
            Ok(None) if Instant::now() < until => std::thread::sleep(Duration::from_millis(10)),
            _ => {
                crate::agents::process::stop_tree(child.id());
                let _ = child.kill();
                let _ = child.wait();
                return Err(TIMEOUT.into());
            }
        }
    }
}

pub(super) fn addresses(root: &Path) -> Result<Value> {
    if !CHECKING.lock().map_err(|_| FAILED)?.insert(root.to_owned()) {
        return Err("Git is still checking this folder.".into());
    }
    let result = scan(root);
    CHECKING.lock().map_err(|_| FAILED)?.remove(root);
    result
}

fn scan(root: &Path) -> Result<Value> {
    let until = Instant::now() + Duration::from_secs(5);
    let folder = inspect(
        root,
        &["rev-parse", "--show-prefix", "--is-inside-work-tree"],
        until,
    )?;
    if !folder.lines().eq(["", "true"]) {
        return Err("Choose the repository root".into());
    }
    let listing = inspect(root, &["remote", "-v"], until)?;
    if listing.is_empty() {
        return Ok(json!(""));
    }
    let mut urls = Vec::new();
    let mut count = 0;
    for line in listing.lines() {
        let (_, entry) = line.split_once('\t').ok_or(FAILED)?;
        if entry.is_empty() {
            count += 1;
            continue;
        }
        let Some((address, suffix)) = entry.rsplit_once(" (fetch)") else {
            if entry.ends_with(" (push)") {
                continue;
            }
            return Err(FAILED.into());
        };
        if !suffix.is_empty() && !(suffix.starts_with(" [") && suffix.ends_with(']')) {
            return Err(FAILED.into());
        }
        count += 1;
        if let Value::String(url) = safe_address(address.to_string()) {
            if !urls.contains(&url) {
                urls.push(url);
            }
        }
    }
    if count == 0 {
        return Err(FAILED.into());
    }
    if count == 1 && urls.len() == 1 {
        Ok(json!(urls[0]))
    } else {
        Ok(json!({"choices":urls}))
    }
}
