use super::*;
use sha2::{Digest, Sha256};
use std::time::{Duration, Instant};

pub(super) fn timed(
    mut cmd: Command,
    timeout: Duration,
    job: Option<&crate::agents::Job>,
) -> Result<String> {
    if job.is_some_and(|j| j.stopped()) {
        return Err("cancelled".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd.spawn().map_err(err)?;
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let out = std::thread::spawn(move || read(stdout));
    let errors = std::thread::spawn(move || read(stderr));
    let deadline = Instant::now() + timeout;
    loop {
        if let Some(status) = child.try_wait().map_err(err)? {
            if status.success() {
                return utf8(out.join().map_err(|_| "Cannot read Git output")??);
            }
            return Err(String::from_utf8_lossy(
                &errors.join().map_err(|_| "Cannot read Git diagnostics")??,
            )
            .to_string());
        }
        let cancelled = job.is_some_and(|j| j.stopped());
        if cancelled || Instant::now() >= deadline {
            crate::agents::process::stop_tree(child.id());
            let _ = child.kill();
            let _ = child.wait();
            return Err(if cancelled { "cancelled" } else { "timeout" }.into());
        }
        std::thread::sleep(Duration::from_millis(30));
    }
}
pub(super) const CHECK_STOPPED: &str = "History check stopped. Nothing pushed.";

pub(super) struct History<'a> {
    pub job: Option<&'a crate::agents::Job>,
    pub emit: &'a dyn Fn(&str, Option<u8>),
}

impl History<'_> {
    pub fn stage(&self, name: &str) -> Result<()> {
        if self.job.is_some_and(|job| job.stopped()) {
            return Err(CHECK_STOPPED.into());
        }
        (self.emit)(name, None);
        Ok(())
    }
}

pub(super) fn fetch_history(
    root: &Path,
    remote: &str,
    spec: &str,
    history: Option<&History<'_>>,
) -> Result<()> {
    let mut cmd = git(root);
    cmd.arg("fetch");
    if history.is_some() {
        cmd.arg("--progress");
    }
    cmd.args([
        "--no-tags",
        "--no-recurse-submodules",
        "--no-prune",
        "--no-write-fetch-head",
        "--refmap=",
        "--",
        remote,
        spec,
    ]);
    if let Some(history) = history {
        history.stage("Downloading branch history")?;
        download::receive(
            cmd,
            history.job,
            history.emit,
            Some(Duration::from_secs(600)),
        )
    } else {
        timed(cmd, Duration::from_secs(90), None).map(|_| ())
    }
}

pub(super) fn issue(error: &str) -> &'static str {
    let lower = error.to_ascii_lowercase();
    let contains = |patterns: &[&str]| patterns.iter().any(|text| lower.contains(text));
    if lower == "cancelled" {
        "cancelled"
    } else if lower.contains("couldn't find remote ref") {
        "missing"
    } else if lower == "timeout" {
        "timeout"
    } else if contains(&[
        "cannot lock ref",
        "unable to update local ref",
        "would clobber",
        "cannot update the ref",
    ]) {
        "refs"
    } else if contains(&[
        "authentication",
        "permission denied (publickey",
        "could not read username",
        "terminal prompts disabled",
        "401",
        "403",
        "access denied",
        "repository not found",
    ]) {
        "auth"
    } else if contains(&[
        "no space",
        "permission denied",
        "unable to create",
        "unable to write",
        "disk full",
        "read-only file system",
    ]) {
        "storage"
    } else if contains(&[
        "could not resolve",
        "unable to access",
        "could not connect",
        "could not read from remote",
        "does not appear to be a git repository",
        "connection refused",
        "timed out",
        "network is unreachable",
    ]) {
        "offline"
    } else {
        "error"
    }
}

fn archive(remote: &str, name: &str) -> String {
    format!(
        "refs/shed/shared/{}",
        hex::encode(Sha256::digest(format!("{remote}\0{name}")))
    )
}

fn preserved(root: &Path, remote: &str, name: &str, id: &str) -> bool {
    !remote.is_empty()
        && query(
            root,
            &[
                "for-each-ref",
                "--count=1",
                "--format=%(objectname)",
                "--contains",
                id,
                &archive(remote, name),
            ],
        )
        .is_ok_and(|s| !s.is_empty())
}

pub(super) fn remote_head(root: &Path, remote: &str, name: &str) -> Result<Option<String>> {
    lookup(root, remote, name, None)
}

fn lookup(
    root: &Path,
    remote: &str,
    name: &str,
    job: Option<&crate::agents::Job>,
) -> Result<Option<String>> {
    let source = format!("refs/heads/{name}");
    let mut cmd = git(root);
    cmd.args(["ls-remote", "--heads", "--", remote, &source]);
    let rows = timed(cmd, Duration::from_secs(12), job)?;
    Ok(rows
        .lines()
        .filter_map(|line| line.split_once('\t'))
        .find(|(_, reference)| *reference == source)
        .map(|(id, _)| id.to_owned()))
}

fn check(
    root: &Path,
    name: &str,
    remote: &str,
    history: Option<&History<'_>>,
) -> Result<(&'static str, Option<String>)> {
    if remote.is_empty() {
        return Ok(("unconfigured", None));
    }
    let reference = format!("refs/remotes/{remote}/{name}");
    let cached = || revision(root, &reference).ok();
    let result = match lookup(root, remote, name, history.and_then(|h| h.job)) {
        Ok(v) => v,
        Err(e) => return Ok((issue(&e), cached())),
    };
    let Some(head) = result else {
        return Ok(("missing", cached()));
    };
    if let Some(old) = cached() {
        if old == head {
            return Ok(("live", Some(head)));
        }
        let backup = format!("{}/{old}", archive(remote, name));
        if let Err(e) = query(root, &["update-ref", "--no-deref", &backup, &old]) {
            return Ok((issue(&e), Some(old)));
        }
    }
    let spec = format!("+refs/heads/{name}:{reference}");
    if let Err(e) = fetch_history(root, remote, &spec, history) {
        if history.is_some() {
            return Err(e);
        }
        return Ok((issue(&e), cached()));
    }
    let current = cached();
    if history.is_some() && current.as_deref() != Some(head.as_str()) {
        return Err("The branch changed during the check. Check Git again.".into());
    }
    Ok(("live", current))
}

fn ancestor(root: &Path, from: &str, to: &str) -> bool {
    capture(
        git(root).args(["merge-base", "--is-ancestor", from, to]),
        &[0],
    )
    .is_ok()
}

pub(super) fn run(root: &Path, op: &str, args: &Value) -> Result<Value> {
    run_with_history(root, op, args, None)
}

pub(super) fn run_with_history(
    root: &Path,
    op: &str,
    args: &Value,
    history: Option<&History<'_>>,
) -> Result<Value> {
    let name = field(args, "name")?;
    branch(root, name)?;
    let remote = status::remote(root, name)?;
    if op == "advanceShared" {
        let target = field(args, "target")?;
        let local = field(args, "local")?;
        if remote.is_empty()
            || args["remote"] != remote
            || remote_head(root, &remote, name).ok().flatten().as_deref() != Some(target)
        {
            return Err("The pushed version changed or is offline. Check again.".into());
        }
        return with_agent(root, || {
            if status::remote(root, name)? != remote
                || revision(root, &format!("refs/remotes/{remote}/{name}"))? != target
            {
                return Err("The pushed version changed or is offline. Check again.".into());
            }
            maintenance::clean(root, false)?;
            if query(root, &["symbolic-ref", "HEAD"])? != format!("refs/heads/{name}")
                || revision(root, "HEAD")? != local
                || !ancestor(root, local, target)
            {
                return Err("The local workspace changed. Check again.".into());
            }
            maintenance::protect_files(root, op, target)?;
            query(
                root,
                &[
                    "merge",
                    "--ff-only",
                    "--no-autostash",
                    "--no-overwrite-ignore",
                    target,
                ],
            )?;
            Ok(Value::Null)
        });
    }
    let expected = args["expected"].as_str().filter(|v| !v.is_empty());
    if expected
        .is_some_and(|v| !matches!(v.len(), 40 | 64) || !v.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        return Err("Invalid shared revision".into());
    }
    let (source, pushed) = check(root, name, &remote, history)?;
    if let Some(history) = history {
        history.stage("Comparing branches")?;
    }
    let local = revision(root, &format!("refs/heads/{name}")).ok();
    let target = match expected {
        Some(id) => (pushed
            .iter()
            .chain(local.iter())
            .any(|head| ancestor(root, id, head))
            || preserved(root, &remote, name, id))
        .then_some(id),
        None => pushed.as_deref(),
    };
    let tree = if history.is_some() {
        None
    } else {
        status::trees(root)?
            .into_iter()
            .find(|t| t["branch"] == name)
    };
    let path = tree.as_ref().and_then(|t| t["path"].as_str());
    let missing = path.is_some_and(|p| !Path::new(p).is_dir());
    let dirty = missing || path.is_some_and(|p| maintenance::clean(Path::new(p), false).is_err());
    let mut relation = "new";
    let mut count = 0;
    let subject = |id: &str| -> Result<String> {
        Ok(query(root, &["log", "-1", "--format=%s", id, "--"])?
            .chars()
            .take(240)
            .collect())
    };
    let local_summary = local
        .as_deref()
        .map(subject)
        .transpose()?
        .unwrap_or_default();
    let mut summary = String::new();
    if let Some(id) = target {
        summary = if local.as_deref() == Some(id) {
            local_summary.clone()
        } else {
            subject(id)?
        };
        if let Some(head) = &local {
            relation = if head == id {
                "same"
            } else if ancestor(root, head, id) {
                if history.is_none() {
                    count = query(root, &["rev-list", "--count", &format!("{head}..{id}")])?
                        .parse::<u64>()
                        .unwrap_or_default();
                }
                "behind"
            } else if ancestor(root, id, head) {
                "ahead"
            } else {
                "different"
            };
        }
    }
    Ok(json!({
        "source":source, "remote":remote, "pushed":pushed,
        "target":target,"summary":summary,"local":local,"localSummary":local_summary,
        "relation":relation,"count":count,"dirty":dirty,"path":path,"missing":missing
    }))
}

#[test]
fn bounded_remote_check() {
    assert_eq!(issue("fatal: Authentication failed for xyz"), "auth");
    assert_eq!(
        issue("error: unable to write: No space left on device"),
        "storage"
    );
    let temp = tempfile::tempdir().unwrap();
    let job = crate::agents::Job::register("preview:slow-test").unwrap();
    let mut slow = git(temp.path());
    slow.args(["-c", "alias.wait=!sleep 30", "wait"]);
    let cancel = std::thread::spawn(|| {
        std::thread::sleep(Duration::from_millis(240));
        crate::agents::Job::cancel("preview:slow-test")
    });
    assert_eq!(
        timed(slow, Duration::from_secs(8), Some(&job)).unwrap_err(),
        "cancelled"
    );
    assert!(cancel.join().unwrap());
    let mut cmd = git(temp.path());
    cmd.args(["-c", "alias.wait=!sleep 30", "wait"]);
    assert_eq!(
        timed(cmd, Duration::from_millis(300), None).unwrap_err(),
        "timeout"
    );
}
