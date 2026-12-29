use super::*;
use crate::agents::Job;
use sha2::{Digest, Sha256};
use std::collections::VecDeque;
use std::fs;
use std::sync::Mutex;
use std::time::Duration;
use tempfile::TempDir;

fn local(root: &Path) -> Command {
    let mut cmd = git(root);
    cmd.env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_NO_REPLACE_OBJECTS", "1")
        .arg("-c")
        .arg("core.fsmonitor=false");
    cmd
}

fn reason(error: &str) -> &'static str {
    let lower = error.to_lowercase();
    let causes: [(&[&str], &str); 6] = [
        (
            &[
                "permission denied",
                "access is denied",
                "authentication",
                "unauthorized",
                "403",
                "401",
            ],
            "Check your Git credentials and folder permissions.",
        ),
        (
            &[
                "resolve host",
                "could not connect",
                "timed out",
                "unable to access",
            ],
            "Check the connection to your Git server.",
        ),
        (
            &["no space", "disk full", "not enough space"],
            "Free up disk space and try again.",
        ),
        (
            &["filename too long", "file name too long", "invalid path"],
            "The version contains an unsupported file path.",
        ),
        (
            &["couldn't find remote ref", "repository not found"],
            "Check the remote repository and branch in Git.",
        ),
        (
            &["is not a git command"],
            "Check that Git LFS is installed.",
        ),
    ];
    causes
        .into_iter()
        .find(|(keys, _)| keys.iter().any(|k| lower.contains(k)))
        .map(|(_, hint)| hint)
        .unwrap_or("Check Git access, local files and available disk space.")
}

fn asset_status(main: &Path, hashes: &[&str]) -> Result<(usize, u64)> {
    if hashes.is_empty() {
        return Ok((0, 0));
    }
    let mut list = tempfile::tempfile().map_err(err)?;
    for oid in hashes {
        writeln!(list, "{oid}").map_err(err)?;
    }
    list.rewind().map_err(err)?;
    let raw = bytes(
        local(main)
            .args(["cat-file", "--batch=%(objectsize)"])
            .stdin(list),
    )?;
    let mut cursor = raw.as_slice();
    let mut missing = std::collections::BTreeMap::new();
    let cache = main.join(".git/lfs/objects");
    for _ in hashes {
        let newline = cursor
            .iter()
            .position(|&b| b == b'\n')
            .ok_or("Missing object size")?;
        let size = std::str::from_utf8(&cursor[..newline])
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .filter(|n| *n <= 1024)
            .ok_or("Unexpected asset size")?;
        cursor = &cursor[newline + 1..];
        if cursor.len() <= size {
            return Err("Missing asset".into());
        }
        if let Some((oid, len)) = lfs_pointer(&cursor[..size])? {
            if lfs_file(&cache, oid, len)?.is_none() {
                missing.insert(oid, len);
            }
        }
        cursor = &cursor[size + 1..];
    }
    Ok((
        missing.len(),
        missing.values().copied().fold(0u64, u64::saturating_add),
    ))
}

fn tip(main: &Path, reference: &str, inspect: bool) -> Result<Value> {
    let log = text(local(main).args([
        "log",
        "-1",
        "--no-show-signature",
        "--format=%H%x00%ct%x00%s",
        reference,
        "--",
    ]))?;
    let mut fields = log.splitn(3, '\0');
    let sha = fields
        .next()
        .filter(|s| !s.is_empty())
        .ok_or("No commit found")?;
    if !inspect {
        return Ok(json!({"sha":sha}));
    }
    let tree = text(local(main).args(["ls-tree", "-r", "-l", "-z", sha]))?;
    let mut projects = Vec::new();
    let mut small = Vec::new();
    for row in tree.split('\0').filter(|s| !s.is_empty()) {
        let (meta, path) = row.split_once('\t').ok_or("Unreadable Git entry")?;
        if path == "project.godot" {
            projects.push(".");
        } else if let Some(folder) = path.strip_suffix("/project.godot") {
            projects.push(folder);
        }
        if let Some(hash) = small_blob(meta) {
            small.push(hash);
        }
    }
    projects.sort_by_key(|s| if *s == "." { 0 } else { s.split('/').count() });
    small.sort_unstable();
    small.dedup();
    let (missing, size) = asset_status(main, &small)?;
    Ok(
        json!({"sha":sha,"date":fields.next(),"title":fields.next(),"projects":projects,"missing":missing,"size":size}),
    )
}

fn small_blob(meta: &str) -> Option<&str> {
    let mut items = meta.split_whitespace();
    let hash = items.nth(2)?;
    (110..=1024)
        .contains(&items.next()?.parse::<u64>().ok()?)
        .then_some(hash)
}

fn fetch_assets(main: &Path, remote: &str, sha: &str, job: Option<&Job>) -> Result<()> {
    let empty = tempfile::tempdir().map_err(err)?;
    let mut cmd = local(main);
    cmd.arg("-c")
        .arg(format!("core.hooksPath={}", empty.path().display()))
        .args([
            "-c",
            "lfs.fetchrecentalways=false",
            "lfs",
            "fetch",
            "--include=",
            "--exclude=",
            remote,
            sha,
        ]);
    if job.is_some() {
        shared::timed(cmd, Duration::from_secs(1800), job).map(|_| ())
    } else {
        bytes(&mut cmd).map(|_| ())
    }
    .map_err(|e| format!("Could not download Git LFS assets. {}", reason(&e)))?;
    Ok(())
}

static EARLY: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());

pub(super) fn cancel(id: &str) -> Result<Value> {
    let mut pending = EARLY.lock().map_err(|_| "Download unavailable")?;
    if !Job::cancel(&format!("preview:{id}")) && id.len() <= 128 {
        pending.push_front(id.into());
        pending.truncate(64);
    }
    Ok(Value::Null)
}

fn begin(id: &str) -> Result<Job> {
    let mut pending = EARLY.lock().map_err(|_| "Download unavailable")?;
    if let Some(i) = pending.iter().position(|key| key == id) {
        pending.remove(i);
        return Err("Download cancelled.".into());
    }
    Job::register(&format!("preview:{id}"))
}

fn review_guard(id: &str) -> Result<Job> {
    for _ in 0..20 {
        if let Ok(job) = Job::register(id) {
            return Ok(job);
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    Err("A review is already downloading for this branch. Wait a moment and try again.".into())
}

fn preview_error(e: String) -> String {
    match shared::issue(&e) {
        "cancelled" => "Download cancelled.",
        "refs" => "Git could not update the test copy. Check again.",
        "auth" => "Git could not authenticate. Check your account and repository access.",
        "storage" => "Git could not save the version. Check disk space and file permissions.",
        "timeout" => "Git took too long to respond. Check your connection and try again.",
        "offline" => {
            "Could not verify the pushed version. Check your connection to the Git server."
        }
        "missing" => "This branch is not on the Git server. Ask your teammate to push it first.",
        _ => "Could not verify the pushed version. Check Git access and try again.",
    }
    .into()
}

fn shared_tip(main: &Path, args: &Value, name: &str, op: &str) -> Result<Value> {
    let remote = status::remote(main, name)?;
    if remote.is_empty() || remote.starts_with(['-', '.']) {
        return Err("Connect this project to Git before testing a teammate's branch.".into());
    }
    let tracking = format!("refs/remotes/{remote}/{name}");
    let pin = format!(
        "refs/shed/preview/{}",
        hex::encode(Sha256::digest(&tracking))
    );
    let job = args["id"].as_str().map(begin).transpose()?;
    let _guard = (op != "prepare")
        .then(|| review_guard(&format!("review:{}:{}", main.display(), pin)))
        .transpose()?;
    let current = if op == "sharedPreview" {
        let empty = tempfile::tempdir().map_err(err)?;
        let mut cmd = local(main);
        cmd.arg("-c")
            .arg(format!("core.hooksPath={}", empty.path().display()))
            .args([
                "fetch",
                "--no-tags",
                "--no-recurse-submodules",
                "--no-prune",
                "--no-write-fetch-head",
                "--refmap=",
                "--",
                &remote,
                &format!("+refs/heads/{name}:{pin}"),
            ]);
        shared::timed(cmd, Duration::from_secs(600), job.as_ref()).map_err(|e| {
            let url = remote_address(main, &remote);
            format!(
                "{} Source: {} ({}).",
                preview_error(e),
                remote,
                url.as_str().unwrap_or("address hidden")
            )
        })?;
        tip(main, &pin, true)?
    } else {
        let sha = field(args, "sha")?;
        let approved = tip(main, &pin, false)?;
        if args["approved"] != true
            || args["remote"] == true
            || args["tracking"] != tracking
            || approved["sha"] != sha
        {
            return Err("The shared version changed. Check the branch again.".into());
        }
        if op == "primaryAssets" {
            fetch_assets(main, &remote, sha, job.as_ref())?;
            tip(main, sha, true)?
        } else if op == "prepare" {
            approved
        } else {
            return Err("Check the shared version again.".into());
        }
    };
    Ok(json!({"local":current,"tracking":tracking,"address":remote_address(main, &remote)}))
}

pub(super) fn info(root: &Path, args: &Value, op: &str) -> Result<Value> {
    let fetch = op == "primaryFetch";
    let assets = op == "primaryAssets";
    let inspect = op != "prepare";
    let main = main_checkout(root)?;
    let name = field(args, "branch")?;
    branch(&main, name)?;
    if op == "sharedPreview" || args["shared"] == true {
        return shared_tip(&main, args, name, op);
    }
    let reference = format!("refs/heads/{name}");
    if query(&main, &["symbolic-ref", "-q", "HEAD"])
        .ok()
        .as_deref()
        != Some(&reference)
    {
        return Err(
            "The primary branch changed. Refresh the workspace and reopen this preview.".into(),
        );
    }
    let current = tip(&main, &reference, inspect).map_err(|_| {
        format!("No local version available. Save a commit on {name} and check that all project files are downloaded.")
    })?;
    let tracking = text(local(&main).args([
        "for-each-ref",
        "--format=%(upstream:remotename)%00%(upstream:remoteref)%00%(upstream)",
        &reference,
    ]))?;
    let parts: Vec<_> = tracking.split('\0').collect();
    let upstream = match parts.as_slice() {
        [remote, source, dest]
            if !remote.starts_with(['-', '.'])
                && !remote.is_empty()
                && source.starts_with("refs/heads/")
                && dest.starts_with("refs/remotes/") =>
        {
            Some((*remote, *source, *dest))
        }
        _ => None,
    };
    if assets {
        let (remote, _, dest) = upstream.ok_or("Connect a remote branch to download assets.")?;
        let sha = field(args, "sha")?;
        let selected = if args["remote"] == true {
            tip(&main, dest, false)?
        } else {
            current.clone()
        };
        if args["approved"] != true || args["tracking"] != dest || selected["sha"] != sha {
            return Err("The version changed. Review it again before downloading.".into());
        }
        fetch_assets(&main, remote, sha, None)?;
        return info(root, args, "primaryInfo");
    }
    if fetch {
        let (remote, source, dest) = upstream.ok_or("Connect a remote branch first.")?;
        if args["approved"] != true || args["tracking"] != dest || args["sha"] != current["sha"] {
            return Err("The update details changed. Review them again.".into());
        }
        let empty = tempfile::tempdir().map_err(err)?;
        let mut cmd = local(&main);
        cmd.arg("-c")
            .arg(format!("core.hooksPath={}", empty.path().display()))
            .args([
                "fetch",
                "--no-tags",
                "--no-prune",
                "--no-write-fetch-head",
                "--no-recurse-submodules",
                "--no-auto-maintenance",
                "--refmap=",
                "--",
                remote,
                &format!("+{source}:{dest}"),
            ]);
        bytes(&mut cmd).map_err(|e| {
            format!(
                "Could not check for updates. {} You can still use the local version.",
                reason(&e)
            )
        })?;
    }
    let tracking = upstream.map(|(_, _, dest)| dest);
    let remote = tracking.and_then(|dest| tip(&main, dest, inspect).ok());
    if fetch && remote.is_none() {
        return Err("Could not read the downloaded version. Check your Git connection.".into());
    }
    let relation = remote.as_ref().and_then(|tip| {
        if !inspect || tip["sha"] == current["sha"] {
            return None;
        }
        let range = format!("{}...{}", current["sha"].as_str()?, tip["sha"].as_str()?);
        let counts =
            text(local(&main).args(["rev-list", "--left-right", "--count", &range])).ok()?;
        let (ahead, behind) = counts.split_once('\t')?;
        Some(if ahead == "0" {
            "The downloaded version is ahead."
        } else if behind == "0" {
            "Your local version is ahead."
        } else {
            "Both versions have unique commits."
        })
    });
    Ok(json!({"local":current,"tracking":tracking,"remote":remote,"relation":relation}))
}

#[allow(dead_code)]
pub(crate) fn prepare(root: &Path, options: &Value) -> Result<TempDir> {
    if options["approved"] != true {
        return Err("Review the launch before testing.".into());
    }
    let latest = info(root, options, "prepare")?;
    let sha = field(options, "sha")?;
    let slot = if options["remote"] == true {
        "remote"
    } else {
        "local"
    };
    if latest[slot]["sha"] != sha || (slot == "remote" && latest["tracking"] != options["tracking"])
    {
        return Err("The version changed. Reopen the preview to review it again.".into());
    }
    let objects = text(local(root).args([
        "rev-parse",
        "--path-format=absolute",
        "--git-path",
        "objects",
    ]))?;
    let object_format = text(local(root).args(["rev-parse", "--show-object-format"]))?;
    let tree = text(local(root).args(["ls-tree", "-r", "-l", "-z", sha]))?;
    let mut small = Vec::new();
    for row in tree.split('\0').filter(|s| !s.is_empty()) {
        let (meta, path) = row.split_once('\t').ok_or("Unreadable Git entry")?;
        rel(path)?;
        if !meta.starts_with("100") {
            return Err(
                "This version contains links or submodules. Open a regular workspace to run it."
                    .into(),
            );
        }
        if small_blob(meta).is_some() {
            small.push(path);
        }
    }
    let temp = tempfile::Builder::new()
        .prefix("shed-preview-")
        .tempdir()
        .map_err(err)?;
    let admin = temp.path().join("admin");
    let files = temp.path().join("files");
    let config = temp.path().join("empty");
    fs::create_dir(&files).map_err(err)?;
    fs::write(&config, []).map_err(err)?;
    let isolated = || {
        let mut cmd = local(&files);
        cmd.env("GIT_CONFIG_GLOBAL", &config)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_COUNT", "0")
            .env_remove("GIT_CONFIG_PARAMETERS")
            .env("GIT_ATTR_NOSYSTEM", "1")
            .env("GIT_ALLOW_PROTOCOL", "")
            .args(["-c", "core.longpaths=true"]);
        cmd
    };
    bytes(
        isolated()
            .args([
                "init",
                "--bare",
                "--quiet",
                "--template=",
                &format!("--object-format={object_format}"),
            ])
            .arg(&admin),
    )?;
    let mut checkout = isolated();
    checkout
        .env("GIT_DIR", &admin)
        .env("GIT_WORK_TREE", &files)
        .env(
            "GIT_ALTERNATE_OBJECT_DIRECTORIES",
            std::env::join_paths([objects]).map_err(|e| e.to_string())?,
        )
        .args(["read-tree", "--reset", "-u", sha]);
    bytes(&mut checkout).map_err(|e| format!("Could not prepare this version. {}", reason(&e)))?;
    let cache = main_checkout(root)?.join(".git/lfs/objects");
    for path in small {
        let file = files.join(path);
        let pointer = fs::read(&file).map_err(err)?;
        if let Some((oid, size)) = lfs_pointer(&pointer)? {
            let mut input = lfs_file(&cache, oid, size)?
                .ok_or("Download missing Git LFS assets in the primary workspace and try again.")?;
            let mut output = fs::File::create(file).map_err(err)?;
            let mut digest = Sha256::new();
            let mut block = [0; 65536];
            loop {
                let n = input.read(&mut block).map_err(err)?;
                if n == 0 {
                    break;
                }
                digest.update(&block[..n]);
                output.write_all(&block[..n]).map_err(err)?;
            }
            if hex::encode(digest.finalize()) != oid {
                return Err(
                    "A cached Git LFS file does not match this commit. Download it again.".into(),
                );
            }
        }
    }
    Ok(temp)
}
