use super::*;
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::time::Duration;

const CHANGED: &str = "The workspace or destination changed. Review it again before continuing.";
const MOVED: &str = "The team branch changed. Check Git again to review the latest version.";

fn push_error(message: String) -> String {
    let lower = message.to_lowercase();
    let hint = if lower == "cancelled" {
        "Upload stopped. The remote may already have received the commit."
    } else if lower.contains("push protection")
        || lower.contains("cannot contain secrets")
        || lower.contains("secret scanning")
    {
        "Remove the secret from unpublished commits and rotate exposed credentials before retrying."
    } else if lower.contains("gh001")
        || lower.contains("file size limit")
        || lower.contains("exceeds the limit")
        || lower.contains("exceeds github")
    {
        "A file exceeds the server limit. Remove it from the unpublished commits or migrate it to Git LFS before retrying."
    } else if lower.contains("git-lfs:")
        || lower.contains("git lfs:")
        || lower.contains("lfs objects")
        || lower.contains("uploading lfs")
    {
        "Check Git LFS access and missing objects."
    } else if lower.contains("submodule") {
        "Publish the referenced submodule commits separately first."
    } else if lower.contains("non-fast-forward") || lower.contains("fetch first") {
        return MOVED.into();
    } else if lower.contains("protected branch") || lower.contains("pull request is required") {
        "This branch is protected. Publish from another workspace and open a pull request."
    } else if lower.contains("repository rule") {
        "Review the repository rules and correct rejected commits before retrying."
    } else if lower.contains("hook declined") || lower.contains("hook failed") {
        "A Git hook rejected the push. Review this project's checks."
    } else {
        match shared::issue(&message) {
            "auth" => "Check your Git account and write access.",
            "storage" => "Check free disk space and file permissions.",
            "offline" | "timeout" => "Check your internet connection and the Git server.",
            _ => "Check Git access, branch rules and file size limits.",
        }
    };
    format!("Push not verified. {hint} Check the team branch again before retrying.")
}

fn scope(root: &Path, args: &Value) -> Result<Value> {
    let name = field(args, "branch")?;
    branch(root, name)?;
    if query(root, &["symbolic-ref", "-q", "HEAD"]).ok() != Some(format!("refs/heads/{name}")) {
        return Err(CHANGED.into());
    }
    if status::operation(root)?.is_some() {
        return Err("Finish the Git operation in Changes before sending.".into());
    }
    let changes = status::changes(root)?;
    if changes.iter().any(|c| c["conflict"] == true) {
        return Err("Resolve conflicts in Changes before sending.".into());
    }
    let remote = status::remote(root, name)?;
    if remote.is_empty() || remote.starts_with(['-', '.']) {
        return Err(
            "Connect a writable Git remote first. Team sync alone does not publish project files."
                .into(),
        );
    }
    let url = query(root, &["remote", "get-url", "--all", "--", &remote]).map_err(|_| CHANGED)?;
    let push = query(
        root,
        &["remote", "get-url", "--push", "--all", "--", &remote],
    )
    .map_err(|_| CHANGED)?;
    if url != push
        || url.lines().count() != 1
        || query(
            root,
            &[
                "config",
                "--bool",
                "--get",
                &format!("remote.{remote}.mirror"),
            ],
        )
        .is_ok_and(|s| s == "true")
    {
        return Err("The fetch and push destinations must be one matching Git remote without mirroring. Review the Git configuration.".into());
    }
    let address = remote_address(root, &remote);
    let address = if address.is_string() {
        address
    } else if Path::new(&url).is_absolute()
        && Path::new(&url).is_dir()
        && !url.contains(['@', '?', '#'])
    {
        json!(url)
    } else {
        return Err(
            "Cannot safely display this remote. Use a standard HTTPS or SSH Git address.".into(),
        );
    };
    let upstream = query(
        root,
        &[
            "for-each-ref",
            "--format=%(upstream)",
            &format!("refs/heads/{name}"),
        ],
    )?;
    if !upstream.is_empty() && upstream != format!("refs/remotes/{remote}/{name}") {
        return Err(
            "This workspace tracks a different branch. Start a new Shed workspace from this commit or correct the upstream in Git before sending."
                .into(),
        );
    }
    let head = revision(root, "HEAD").unwrap_or_default();
    let stamp = hex::encode(Sha256::digest(format!(
        "{name}\0{remote}\0{head}\0{url}\0{upstream}"
    )));
    Ok(
        json!({"branch":name,"remote":remote,"address":address,"head":head,"changes":changes,"stamp":stamp,"link":upstream.is_empty()}),
    )
}

fn selection(root: &Path, args: &Value, scope: &Value) -> Result<Value> {
    let selected = paths(args)?;
    let changes = scope["changes"].as_array().unwrap();
    let map: HashMap<_, _> = changes
        .iter()
        .map(|row| (row["path"].as_str().unwrap(), row))
        .collect();
    if map.len() != changes.len() {
        return Err(
            "Some files have both deleted and new versions. Review them in Changes.".into(),
        );
    }
    let root = root.canonicalize().map_err(err)?;
    let mut stamp = Sha256::new();
    let mut rows = Vec::new();
    for path in selected {
        let change = map.get(path).ok_or(CHANGED)?;
        if let Some(old) = change["oldPath"].as_str() {
            if change["index"] != "R"
                || map.contains_key(old)
                || root.join(rel(old)?).try_exists().map_err(err)?
            {
                return Err(
                    "Review the copied or renamed files in Changes before committing.".into(),
                );
            }
        }
        let file = root.join(path);
        stamp.update(change.to_string());
        match fs::symlink_metadata(&file) {
            Ok(m) if m.is_file() && file.canonicalize().map_err(err)?.starts_with(&root) => {
                let mut src = fs::File::open(&file).map_err(err)?;
                stamp.update(m.len().to_le_bytes());
                let mut buf = vec![0; 65536];
                loop {
                    let n = src.read(&mut buf).map_err(err)?;
                    if n == 0 {
                        break;
                    }
                    stamp.update(&buf[..n]);
                }
                rows.push(json!({"path":path,"size":m.len(),"oldPath":change["oldPath"]}));
            }
            Err(e)
                if e.kind() == io::ErrorKind::NotFound
                    && (change["work"] == "D" || change["index"] == "D") =>
            {
                stamp.update(b"deleted");
                rows.push(json!({"path":path,"size":null}));
            }
            _ => {
                return Err(format!(
                    "Review {path} in Changes. Only regular files and deletions can be saved here."
                ))
            }
        }
    }
    Ok(json!({"token":hex::encode(stamp.finalize()),"files":rows}))
}

fn known_tips(root: &Path, remote: &str, history: &shared::History<'_>) -> Result<Vec<String>> {
    history.stage("Checking the default branch")?;
    let known = query(
        root,
        &[
            "for-each-ref",
            "--format=%(objectname)",
            &format!("refs/remotes/{remote}"),
        ],
    )?;
    let mut cmd = git(root);
    cmd.args(["ls-remote", "--", remote, "HEAD", "refs/heads/*"]);
    let actual = shared::timed(cmd, Duration::from_secs(12), history.job)
        .map_err(|_| "Could not verify branch history. Check Git again.")?;
    let tips = actual
        .lines()
        .filter_map(|line| line.split_once('\t').map(|(id, _)| id))
        .collect::<BTreeSet<_>>();
    let mut bases: Vec<String> = known
        .lines()
        .filter(|id| tips.contains(id))
        .take(256)
        .map(str::to_owned)
        .collect();
    if let Some(head) = actual
        .lines()
        .find_map(|line| line.strip_suffix("\tHEAD"))
        .filter(|id| {
            matches!(id.len(), 40 | 64)
                && id.bytes().all(|b| b.is_ascii_hexdigit())
                && !bases.iter().any(|b| b == id)
        })
    {
        if revision(root, head).is_err() {
            shared::fetch_history(root, remote, "HEAD", Some(history))?;
        }
        bases.push(revision(root, head).map_err(|_| MOVED)?);
    }
    Ok(bases)
}

fn commits(
    root: &Path,
    head: &str,
    bases: &[String],
    check: &shared::History<'_>,
) -> Result<Value> {
    let log = |args: &[&str]| -> Result<String> {
        let mut cmd = git(root);
        cmd.arg("log").args(args).arg(head);
        if !bases.is_empty() {
            cmd.arg("--not").args(bases);
        }
        cmd.arg("--");
        shared::timed(cmd, Duration::from_secs(1800), check.job).map_err(|error| {
            if error == "timeout" {
                "History check exceeded 30 minutes. Check the repository and try again."
            } else {
                "Could not read Git history. Check the repository and try again."
            }
            .into()
        })
    };
    check.stage("Finding commits")?;
    let history = log(&["--max-count=5001", "--no-decorate", "--format=%H%x00%s"])?;
    if history.lines().count() > 5000 {
        return Err("More than 5,000 commits need review. Ask the project owner to verify the Git address and publish the initial history first.".into());
    }
    let commits = history
        .lines()
        .filter_map(|line| line.split_once('\0'))
        .map(|(id, title)| json!({"id":id,"title":title}))
        .collect::<Vec<_>>();
    check.stage("Checking changed files")?;
    let files = log(&[
        "--no-ext-diff",
        "--no-textconv",
        "--format=",
        "--root",
        "--diff-merges=first-parent",
        "--name-only",
        "--no-renames",
        "-z",
    ])?;
    let files = files
        .split_terminator('\0')
        .filter(|s| !s.is_empty())
        .collect::<BTreeSet<_>>();
    if files.len() > 100_000 {
        return Err("More than 100,000 files need review. Ask the project owner to check and publish this large update using Git.".into());
    }
    Ok(json!({"commits":commits,"files":files}))
}

fn review(
    root: &Path,
    scope: &Value,
    history: &shared::History<'_>,
    preflight: bool,
) -> Result<Value> {
    history.stage("Checking the Git server")?;
    let name = &scope["branch"];
    let remote =
        shared::run_with_history(root, "sharedRevision", &json!({"name":name}), Some(history))?;
    if remote["local"] != scope["head"] || remote["remote"] != scope["remote"] {
        return Err(CHANGED.into());
    }
    let head = scope["head"].as_str().unwrap();
    let (state,target)=match remote["source"].as_str(){
        Some("live")=>(remote["relation"].as_str().unwrap_or("different"),remote["pushed"].as_str()),
        Some("missing")=>("new",None),
        Some("auth")=>return Err("Git access was denied. Check your account and repository permissions, then try again.".into()),
        _=>return Err("Cannot verify the latest team version. Check your connection and Git address, then retry.".into()),
    };
    if preflight {
        return Ok(json!({"state":state}));
    }
    let mut summary = match state {
        "new" => commits(
            root,
            head,
            &known_tips(root, field(scope, "remote")?, history)?,
            history,
        )?,
        "ahead" => commits(root, head, &[target.ok_or(MOVED)?.to_owned()], history)?,
        "behind" => commits(root, target.ok_or(MOVED)?, &[head.to_owned()], history)?,
        _ => json!({"commits":[],"files":[]}),
    };
    summary["state"] = json!(state);
    summary["target"] = json!(target);
    summary["summary"] = remote["localSummary"].clone();
    Ok(summary)
}

pub(super) fn run(
    root: &Path,
    op: &str,
    args: &Value,
    emit: &dyn Fn(&str, Option<u8>),
) -> Result<Value> {
    let job = if op == "sendPush" {
        let id = field(args, "id")?;
        if !id.starts_with("send-") || id.len() > 100 {
            return Err("Invalid push ID.".into());
        }
        Some(primary::begin(id).map_err(|_| "Push did not start. Check the branch again.")?)
    } else if op == "sendReview" && args.get("id").is_some() {
        let id = field(args, "id")?;
        if !id.starts_with("history-") || id.len() > 100 {
            return Err("Invalid check ID.".into());
        }
        Some(primary::begin(id).map_err(|_| shared::CHECK_STOPPED)?)
    } else {
        None
    };
    if op == "sendPull" {
        let s = scope(root, args)?;
        if args["approved"] != true || args["stamp"] != s["stamp"] {
            return Err(CHANGED.into());
        }
        return shared::run(
            root,
            "advanceShared",
            &json!({"name":s["branch"],"remote":s["remote"],"local":s["head"],"target":args["target"]}),
        );
    }
    with_agent(root, || {
        let s = scope(root, args)?;
        if op == "sendInspect" {
            return Ok(s);
        }
        if args["stamp"] != s["stamp"] {
            return Err(CHANGED.into());
        }
        if op == "sendSelection" {
            return selection(root, args, &s);
        }
        if args["approved"] != true {
            return Err("Review this step before continuing.".into());
        }
        if op == "sendCommit" {
            if selection(root, args, &s)?["token"] != args["token"] {
                return Err(CHANGED.into());
            }
            commit(root, args)?;
            return Ok(json!(revision(root, "HEAD")?));
        }
        let name = field(&s, "branch")?;
        let remote = field(&s, "remote")?;
        let head = field(&s, "head")?;
        if op == "sendReview" {
            let history = shared::History {
                job: job.as_ref(),
                emit,
            };
            let result = review(root, &s, &history, args["preflight"] == true);
            if history.job.is_some_and(|job| job.stopped()) {
                return Err(shared::CHECK_STOPPED.into());
            }
            return result;
        }
        let live = shared::remote_head(root, remote, name)
            .map_err(|_| "Cannot reach the Git remote. Check your connection.")?;
        if op == "sendVerify" {
            if live.as_deref() != Some(head) {
                return Err(MOVED.into());
            }
            let current = scope(root, args)?;
            if current["stamp"] != s["stamp"] {
                return Err(CHANGED.into());
            }
            return Ok(current);
        }
        if op != "sendPush" || args.get("target") != Some(&json!(live)) {
            return Err(MOVED.into());
        }
        if let Some(base) = live {
            if base == head
                || capture(
                    git(root).args(["merge-base", "--is-ancestor", &base, head]),
                    &[0],
                )
                .is_err()
            {
                return Err(MOVED.into());
            }
        }
        if scope(root, args)?["stamp"] != s["stamp"] {
            return Err(CHANGED.into());
        }
        let mut cmd = git(root);
        cmd.args([
            "push",
            "--no-follow-tags",
            "--recurse-submodules=check",
            "--",
            remote,
            &format!("{head}:refs/heads/{name}"),
        ]);
        shared::timed(cmd, Duration::from_secs(4 * 3600), job.as_ref()).map_err(push_error)?;
        if shared::remote_head(root, remote, name)
            .ok()
            .flatten()
            .as_deref()
            != Some(head)
        {
            return Err(
                "Push finished but could not be verified. Check the team branch again.".into(),
            );
        }
        if s["link"] == true && scope(root, args)?["stamp"] == s["stamp"] {
            query(root,&["branch",&format!("--set-upstream-to=refs/remotes/{remote}/{name}"),"--",name]).map_err(|_|"Pushed, but could not link the branch. Check the remote again to share this revision.")?;
        }
        Ok(Value::Null)
    })
}

#[test]
fn send_push_diagnostics_are_actionable_and_redacted() {
    let secret = push_error(
        "GH013 Repository rule violations. Push cannot contain secrets. sampleValue".into(),
    );
    assert!(secret.contains("rotate"));
    assert!(!secret.contains("sampleValue"));
    let oversized =
        push_error("GH001: Large files detected. https://git-lfs.github.com secret.bin".into());
    assert!(oversized.contains("exceeds"));
    assert!(!oversized.contains("secret"));
    let denied =
        push_error("Authentication failed for https://example.invalid/webhook-game.git".into());
    assert!(denied.contains("access"));
    assert!(!denied.contains("webhook"));
}
