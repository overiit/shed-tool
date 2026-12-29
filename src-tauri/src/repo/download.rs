use super::*;
use crate::agents::{process::stop_tree, Job};
use std::fs;
use std::sync::mpsc::{sync_channel, RecvTimeoutError};
use std::time::{Duration, Instant};

const CANCELLED: &str = "Download cancelled. You can try again.";
const EXISTS: &str =
    "Choose a new folder name. If the project is already here, open its folder instead.";
const FAILED: &str =
    "Git could not download this project. Check the address, your access and the connection.";
const SPACE: &str = "Not enough disk space. Free some space or choose another drive.";

fn parent(root: &Path) -> Result<&Path> {
    if !root.is_absolute() || root.file_name().is_none() {
        return Err("Choose a full path for the new project folder.".into());
    }
    root.parent()
        .filter(|p| p.is_dir())
        .ok_or_else(|| "Choose an existing parent folder.".into())
}

pub(super) fn available(root: &Path) -> Result<Value> {
    Ok(json!(fs2::available_space(parent(root)?).map_err(err)?))
}

fn destination(root: &Path) -> Result<()> {
    match root.symlink_metadata() {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        _ => Err(EXISTS.into()),
    }
}

fn validate(url: &str) -> Result<()> {
    if url.trim() != url
        || url.is_empty()
        || url.starts_with('-')
        || url.chars().any(char::is_control)
        || url.contains("::")
    {
        return Err("Enter a Git address or a local folder.".into());
    }
    if let Some((protocol, path)) = url.split_once("://") {
        let host = path.split('/').next().unwrap_or_default();
        if path.contains(['?', '#', '\\'])
            || (host.contains('@')
                && (!protocol.eq_ignore_ascii_case("ssh")
                    || host.split('@').next().unwrap_or_default().contains(':')))
        {
            return Err("Use a Git address without embedded credentials or query parameters. Sign in through Git first.".into());
        }
    }
    Ok(())
}

fn stage(line: &str) -> Option<(&'static str, Option<u8>)> {
    let line = line.strip_prefix("remote: ").unwrap_or(line);
    for (prefix, name) in [
        ("Enumerating objects:", "Finding files"),
        ("Counting objects:", "Counting changes"),
        ("Compressing objects:", "Preparing download"),
        ("Receiving objects:", "Downloading history"),
        ("Unpacking objects:", "Downloading history"),
        ("Resolving deltas:", "Rebuilding history"),
        ("Updating files:", "Checking out files"),
        ("Filtering content:", "Downloading large files"),
    ] {
        if let Some(body) = line.strip_prefix(prefix) {
            let percent = body
                .trim_start()
                .split_once('%')
                .and_then(|(n, _)| n.parse::<u8>().ok())
                .filter(|n| *n <= 100);
            return Some((name, percent));
        }
    }
    None
}

fn issue(line: &str) -> Option<&'static str> {
    let text = line.to_ascii_lowercase();
    if text.contains("no space left") || text.contains("not enough space") {
        Some(SPACE)
    } else if text.contains("git-lfs") || text.contains("smudge error") {
        Some("Git LFS could not download the large files. Check Git LFS installation and storage access.")
    } else if text.contains("authentication")
        || text.contains("could not read username")
        || text.contains("permission denied")
        || text.contains("publickey")
        || text.contains("403")
    {
        Some("Git access was denied. Sign in with your Git credentials or check your SSH key.")
    } else if text.contains("not found") || text.contains("does not exist") {
        Some("Project not found. Check the Git address and your access to this project.")
    } else if text.contains("could not resolve")
        || text.contains("failed to connect")
        || text.contains("timed out")
        || text.contains("connection refused")
    {
        Some("Cannot reach the Git server. Check your connection and try again.")
    } else {
        None
    }
}

fn progress(
    mut input: impl Read,
    mut report: impl FnMut(&'static str, Option<u8>),
) -> &'static str {
    let mut message = FAILED;
    let mut buf = [0; 4096];
    let mut row = Vec::new();
    let mut previous = None;
    while let Ok(n) = input.read(&mut buf) {
        if n == 0 {
            break;
        }
        for &c in &buf[..n] {
            if c == b'\n' || c == b'\r' {
                let line = String::from_utf8_lossy(&row);
                if let Some(value) = stage(&line) {
                    if previous != Some(value) {
                        report(value.0, value.1);
                        previous = Some(value)
                    }
                } else if message == FAILED {
                    if let Some(problem) = issue(&line) {
                        message = problem
                    }
                }
                row.clear();
            } else if row.len() < 2048 {
                row.push(c);
            }
        }
    }
    message
}

fn transfer(
    parent: &Path,
    checkout: &Path,
    url: &str,
    job: &Job,
    emit: &impl Fn(&str, Option<u8>),
) -> Result<()> {
    let mut command = git(parent);
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    let mut child = command
        .args(["clone", "--progress", "--no-local", "--", url])
        .arg(checkout)
        .stdout(Stdio::null())
        .spawn()
        .map_err(|_| "Could not start Git. Check that Git is installed and restart Shed.")?;
    let input = child.stderr.take().unwrap();
    let (tx, rx) = sync_channel(64);
    std::thread::spawn(move || {
        let problem = progress(input, |name, pct| {
            let _ = tx.try_send(Ok((name, pct)));
        });
        let _ = tx.send(Err(problem));
    });
    let mut problem = FAILED;
    let mut drained = false;
    let mut exited = None;
    loop {
        if exited.is_none() {
            match child.try_wait() {
                Ok(Some(status)) => exited = Some((status.success(), Instant::now())),
                Ok(None) if !job.stopped() => {}
                _ => {
                    stop_tree(child.id());
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(if job.stopped() { CANCELLED } else { FAILED }.into());
                }
            }
        }
        if let Some((ok, when)) = exited {
            if drained || when.elapsed() > Duration::from_secs(1) {
                return if ok { Ok(()) } else { Err(problem.into()) };
            }
        }
        let delay = Duration::from_millis(60);
        if drained {
            std::thread::sleep(delay);
            continue;
        }
        match rx.recv_timeout(delay) {
            Ok(Ok((name, pct))) => emit(name, pct),
            Ok(Err(message)) => {
                problem = message;
                drained = true;
            }
            Err(RecvTimeoutError::Disconnected) => drained = true,
            Err(RecvTimeoutError::Timeout) => {}
        }
    }
}

pub(crate) fn start(
    root: &Path,
    url: &str,
    id: &str,
    emit: impl Fn(&str, Option<u8>),
) -> Result<Value> {
    validate(url)?;
    let parent = parent(root)?;
    destination(root)?;
    let job = Job::register(&format!("download:{id}"))?;
    emit("Connecting to Git", None);
    if job.stopped() {
        return Err(CANCELLED.into());
    }
    let stage = tempfile::Builder::new()
        .prefix(".shed-download-")
        .tempdir_in(parent)
        .map_err(|_| "Could not create a temporary folder. Check permissions and disk space.")?;
    let checkout = stage.path().join("checkout");
    let result = transfer(parent, &checkout, url, &job, &emit).and_then(|_| {
        emit("Finishing download", None);
        if job.stopped() {
            return Err(CANCELLED.into());
        }
        destination(root)?;
        fs::rename(&checkout, root).map_err(|_| {
            "Could not finish saving the project. Check the folder name and permissions."
                .to_string()
        })
    });
    if stage.close().is_err() && result.is_err() {
        return Err("Download stopped. Some temporary files could not be removed. Check for a .shed-download- folder in the destination's parent folder.".into());
    }
    result?;
    Ok(Value::Null)
}

pub(super) fn cancel(id: &str) -> Value {
    json!(Job::cancel(&format!("download:{id}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sanitize_clone_diagnostics() {
        for url in [
            "https://user:secret@example.com/repo",
            "https://secret@example.com/demo",
            "https://test/repo?secret",
            "ssh://user:secret@example.com/repo",
            "ext::foo",
        ] {
            assert!(!validate(url).unwrap_err().contains("secret"));
        }
        for url in [
            "git@example.com:team/demo.git",
            "ssh://git@example.com/team/demo.git",
            "https://example.com/team/demo.git",
        ] {
            validate(url).unwrap();
        }
        let mut events = Vec::new();
        let lines = concat!(
            "remote: Counting objects: 9% private\r",
            "Receiving objects: 50% token\r",
            "Resolving deltas: 100%\nremote: private\n",
            "fatal: authentication failed: private\n",
        );
        let message = progress(lines.as_bytes(), |stage, pct| events.push((stage, pct)));
        assert_eq!(
            events,
            vec![
                ("Counting changes", Some(9)),
                ("Downloading history", Some(50)),
                ("Rebuilding history", Some(100))
            ]
        );
        assert!(message.contains("access"));
        assert!(!message.contains("private"));
    }
    #[test]
    fn destination_claimed_while_cloning_is_untouched() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("source");
        let output = dir.path().join("copy");
        fs::create_dir(&source).unwrap();
        query(&source, &["init", "-b", "main"]).unwrap();
        let result = start(
            &output,
            source.to_str().unwrap(),
            "test-claim",
            |stage, _| {
                if stage == "Finishing download" {
                    fs::create_dir(&output).unwrap();
                    fs::write(output.join("keep.txt"), "saved").unwrap();
                }
            },
        );
        assert_eq!(result.unwrap_err(), EXISTS);
        assert_eq!(
            fs::read_to_string(output.join("keep.txt")).unwrap(),
            "saved"
        );
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2);
    }
    #[test]
    fn cancelled_and_failed_clones_preserve_neighbor_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("checkout");
        fs::write(dir.path().join("keep.txt"), "saved").unwrap();
        assert_eq!(
            start(&path, "missing", "test-cancel", |_, _| {
                cancel("test-cancel");
            })
            .unwrap_err(),
            CANCELLED
        );
        assert!(start(&path, "missing", "test-failed", |_, _| {}).is_err());
        assert!(available(&path).unwrap().is_number());
        assert_eq!(
            fs::read_to_string(dir.path().join("keep.txt")).unwrap(),
            "saved"
        );
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
        fs::create_dir(&path).unwrap();
        assert_eq!(
            start(&path, "missing", "test-preserve", |_, _| {}).unwrap_err(),
            EXISTS
        );
        assert!(path.exists());
    }
}
