use super::*;
use crate::agents::{process::stop_tree, Job};
use std::fs;
use std::sync::mpsc::{sync_channel, RecvTimeoutError};
use std::time::{Duration, Instant};

const STALLED: &str =
    "The download stopped reporting progress. Check the connection and try again.";
pub(super) const CANCELLED: &str = "Download cancelled. You can try again.";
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

pub(super) fn suggest(home: &Path, name: &str) -> Option<PathBuf> {
    let projects = home.join("Projects");
    let base = if projects.symlink_metadata().is_ok_and(|info| info.is_dir()) {
        &projects
    } else {
        home
    };
    if !base.is_absolute()
        || !base.is_dir()
        || base
            .ancestors()
            .any(|dir| dir.join(".git").try_exists().unwrap_or(true))
    {
        return None;
    }
    let stem = name.split('.').next()?.to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "NUL" | "AUX")
        || (stem.chars().count() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.ends_with([
                '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '\u{b9}', '\u{b2}', '\u{b3}',
            ]));
    let name = if name.is_empty()
        || name.len() > 96
        || name.starts_with(['.', '-', ' '])
        || name.ends_with(['.', ' '])
        || reserved
        || !name
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | ' ' | '.'))
    {
        "checkout"
    } else {
        name
    };
    (1..=99)
        .map(|i| {
            if i == 1 {
                base.join(name)
            } else {
                base.join(format!("{name}-{i}"))
            }
        })
        .find(|path| destination(path).is_ok())
}

fn destination(root: &Path) -> Result<()> {
    match root.symlink_metadata() {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        _ => Err(EXISTS.into()),
    }
}

fn validate(url: &str) -> Result<String> {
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
        if protocol.eq_ignore_ascii_case("https") && !path.contains(['?', '#', '\\']) {
            if let Some((user, domain)) = host.split_once('@') {
                if !user.is_empty()
                    && !user.contains([':', '%'])
                    && !domain.is_empty()
                    && !domain.contains('@')
                {
                    return Ok(format!("https://{}", &path[user.len() + 1..]));
                }
            }
        }
        if path.contains(['?', '#', '\\'])
            || (host.contains('@')
                && (!protocol.eq_ignore_ascii_case("ssh")
                    || host.split('@').next().unwrap_or_default().contains(':')))
        {
            return Err("Use a Git address without embedded credentials or query parameters. Sign in through Git first.".into());
        }
    }
    Ok(url.to_string())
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
    if text.starts_with("cloning into ") || text.starts_with("remote: ") {
        None
    } else if text.contains("couldn't find remote ref") {
        Some("This branch is not on the Git server. Ask your teammate to push it first.")
    } else if text.contains("cannot lock ref") && text.contains("permission denied") {
        Some("Git cannot update this copy. Check permissions on the Git folder.")
    } else if text.contains("cannot lock ref") && !text.contains("no space left") {
        Some("Git could not update a reference. Check for other Git jobs or a stale lock before trying again.")
    } else if text.contains("host key verification failed") {
        Some("Verify this server with your SSH client before trying again.")
    } else if text.contains("certificate") {
        Some("The Git server certificate could not be verified. Check the server address and certificate.")
    } else if text.contains("filename too long") || text.contains("file name too long") {
        Some("A file name is too long. Download to a shorter path.")
    } else if text.contains("no space left") || text.contains("not enough space") {
        Some(SPACE)
    } else if text.contains("git-lfs") || text.contains("smudge error") {
        Some("Git LFS could not download the large files. Check Git LFS installation and storage access.")
    } else if text.contains("authentication")
        || text.contains("could not read username")
        || text.contains("permission denied")
        || text.contains("publickey")
        || text.contains("returned error: 403")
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
    mut activity: impl FnMut(),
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
        activity();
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
    #[cfg(windows)]
    command.args(["-c", "core.longpaths=true"]);
    command
        .args(["clone", "--progress", "--no-local", "--", url])
        .arg(checkout);
    receive(command, Some(job), emit, None)
}

pub(super) fn receive(
    mut command: Command,
    job: Option<&Job>,
    emit: &dyn Fn(&str, Option<u8>),
    idle: Option<Duration>,
) -> Result<()> {
    if job.is_some_and(Job::stopped) {
        return Err(CANCELLED.into());
    }
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    let mut child = command
        .stdout(Stdio::null())
        .spawn()
        .map_err(|_| "Could not start Git. Check that Git is installed and restart Shed.")?;
    let input = child.stderr.take().ok_or("Missing Git progress stream")?;
    let (tx, rx) = sync_channel(64);
    let active = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let receiving = active.clone();
    let started = Instant::now();
    let mut last = started;
    std::thread::spawn(move || {
        let problem = progress(
            input,
            || receiving.store(true, std::sync::atomic::Ordering::Relaxed),
            |name, pct| {
                let _ = tx.try_send(Ok((name, pct)));
            },
        );
        let _ = tx.send(Err(problem));
    });
    let mut problem = FAILED;
    let mut drained = false;
    let mut exited = None;
    loop {
        if exited.is_none() {
            if active.swap(false, std::sync::atomic::Ordering::Relaxed) {
                last = Instant::now();
            }
            let stopped = job.is_some_and(Job::stopped);
            let stalled = idle.is_some_and(|limit| last.elapsed() >= limit);
            let expired = idle.is_some() && started.elapsed() >= Duration::from_secs(4 * 3600);
            match child.try_wait() {
                Ok(Some(status)) => exited = Some((status.success(), Instant::now())),
                Ok(None) if !stopped && !stalled && !expired => {}
                _ => {
                    stop_tree(child.id());
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(if stopped {
                        CANCELLED
                    } else if expired {
                        "The test download reached its four hour limit. Fetch this branch in Git before trying again."
                    } else if stalled {
                        STALLED
                    } else {
                        FAILED
                    }
                    .into());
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
    let url = validate(url)?;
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
    let result = transfer(parent, &checkout, &url, &job, &emit).and_then(|_| {
        emit("Finishing download", None);
        if job.stopped() {
            return Err(CANCELLED.into());
        }
        for delay in [0, 80, 200, 500, 900] {
            if delay > 0 {
                std::thread::sleep(Duration::from_millis(delay));
            }
            if job.stopped() {
                return Err(CANCELLED.into());
            }
            destination(root)?;
            if fs::rename(&checkout, root).is_ok() {
                return Ok(());
            }
        }
        Err("Could not finish saving the project. Check the folder name and permissions.".into())
    });
    if let Err(message) = result {
        if message != EXISTS
            && message != CANCELLED
            && checkout.join(".git").is_dir()
            && query(&checkout, &["rev-parse", "--verify", "HEAD"]).is_ok()
        {
            let saved = stage.keep().join("checkout");
            return Err(format!("{message} Git history was saved in {}. Open that folder to review the incomplete checkout.",saved.display()));
        }
        if stage.close().is_err() {
            return Err(format!("{message} Some temporary files could not be removed. Check the .shed-download- folder in the parent directory."));
        }
        return Err(message);
    }
    Ok(Value::Null)
}

pub(super) fn cancel(id: &str) -> Value {
    json!(Job::cancel(&format!("download:{id}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn interrupt_unresponsive_transfer() {
        let temp = tempfile::tempdir().unwrap();
        let mut silent = git(temp.path());
        silent.args(["-c", "alias.wait=!sleep 30", "wait"]);
        assert_eq!(
            receive(silent, None, &|_, _| {}, Some(Duration::from_millis(300))).unwrap_err(),
            STALLED
        );
        let mut active = git(temp.path());
        active.args([
            "-c",
            "alias.updates=!for i in 1 2 3 4; do echo Receiving objects: $i% >&2; sleep 0.6; done",
            "updates",
        ]);
        let progress = std::cell::RefCell::new(Vec::new());
        receive(
            active,
            None,
            &|_, pct| progress.borrow_mut().push(pct),
            Some(Duration::from_millis(1800)),
        )
        .unwrap();
        assert_eq!(*progress.borrow(), [Some(1), Some(2), Some(3), Some(4)]);
    }
    #[test]
    fn sanitize_clone_diagnostics() {
        for url in [
            "https://user:secret@example.com/repo",
            "https://user%3Asecret@example.com/demo",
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
        assert_eq!(
            validate("https://user@example.com/demo").unwrap(),
            "https://example.com/demo"
        );
        assert_eq!(issue("Cloning into /git-lfs-403/..."), None);
        assert!(issue("fatal: filename too long")
            .unwrap()
            .contains("shorter"));
        assert!(issue("Host key verification failed.")
            .unwrap()
            .contains("SSH"));
        let mut events = Vec::new();
        let lines = concat!(
            "remote: Counting objects: 9% private\r",
            "Receiving objects: 50% token\r",
            "Resolving deltas: 100%\nremote: private\n",
            "fatal: authentication failed: private\n",
        );
        let message = progress(
            lines.as_bytes(),
            || {},
            |stage, pct| events.push((stage, pct)),
        );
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
    fn suggests_a_free_folder_without_writing() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path();
        for name in [
            "..",
            ".git",
            "a/b",
            r"a\b",
            "COM1",
            "COM\u{b9}",
            "LPT\u{b2}.txt",
            "Aux.log",
            "ABC.",
            "x:y",
            "",
        ] {
            assert_eq!(suggest(home, name), Some(home.join("checkout")));
        }
        let base = home.join("Projects");
        let taken = base.join("Room");
        fs::create_dir_all(&taken).unwrap();
        fs::write(base.join("Room-2"), "keep").unwrap();
        assert_eq!(suggest(home, "Room"), Some(base.join("Room-3")));
        assert!(!base.join("Room-3").exists());
        fs::create_dir(base.join(".git")).unwrap();
        assert_eq!(suggest(home, "Room"), None);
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
