use super::*;
use std::{fs, sync::Mutex};

static ACTIVE: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

struct Guard(PathBuf);

impl Drop for Guard {
    fn drop(&mut self) {
        if let Ok(mut roots) = ACTIVE.lock() {
            roots.retain(|p| p != &self.0);
        }
    }
}

fn reserve(path: &Path) -> Result<Guard> {
    let path = path.canonicalize().map_err(err)?;
    let mut roots = ACTIVE.lock().map_err(|_| "Workspace status unavailable")?;
    if roots
        .iter()
        .any(|p| p.starts_with(&path) || path.starts_with(p))
    {
        return Err("Workspace in use. Wait for the agent or Git operation to finish.".into());
    }
    roots.push(path.clone());
    Ok(Guard(path))
}

pub fn with_agent(root: &Path, work: impl FnOnce() -> Result<Value>) -> Result<Value> {
    let _guard = reserve(root)?;
    work()
}

fn blockers<'a>(message: &str, paths: impl Iterator<Item = &'a str>) -> String {
    let mut lines = paths.take(11).collect::<Vec<_>>();
    if lines.len() > 10 {
        lines[10] = "Additional files omitted.";
    }
    format!("{message}\n{}", lines.join("\n"))
}

pub(super) fn protect_files(root: &Path, op: &str, rev: &str) -> Result<()> {
    let local = query(root, &["ls-files", "--others", "-z"])?;
    if local.is_empty() {
        return Ok(());
    }
    let diff = |from: &str, to: &str| {
        query(
            root,
            &[
                "diff",
                "--name-only",
                "--no-renames",
                "--diff-filter=AMT",
                "-z",
                from,
                to,
                "--",
            ],
        )
    };
    let mut changes = match op {
        "cherryPick" => query(
            root,
            &[
                "diff-tree",
                "--root",
                "--no-commit-id",
                "-r",
                "--name-only",
                "--no-renames",
                "--diff-filter=AMT",
                "-z",
                rev,
                "--",
            ],
        )?,
        "stashApply" => {
            let parents = query(root, &["rev-list", "--parents", "-1", rev])?;
            let mut parents = parents.split_whitespace().skip(1);
            let base = parents.next().ok_or("Missing stash base")?;
            let index = parents.next().ok_or("Missing stash index")?;
            let mut files = diff(base, rev)?;
            files.push_str(&diff(base, index)?);
            if let Some(untracked) = parents.next() {
                files.push_str(&query(
                    root,
                    &["ls-tree", "-r", "--name-only", "-z", untracked, "--"],
                )?);
            }
            files
        }
        _ => diff("HEAD", rev)?,
    };
    if op == "rebase" {
        changes.push_str(&query(
            root,
            &[
                "log",
                "--format=",
                "--name-only",
                "--no-renames",
                "--diff-filter=AMT",
                "-z",
                &format!("{rev}..HEAD"),
                "--",
            ],
        )?);
    }
    check_collisions(root, &local, changes.split_terminator('\0'))
}

pub(super) fn check_collisions<'a>(
    root: &Path,
    local: &str,
    paths: impl Iterator<Item = &'a str>,
) -> Result<()> {
    let fold = cfg!(windows)
        || query(root, &["config", "--bool", "core.ignorecase"]).as_deref() == Ok("true");
    let key = |s: &str| if fold { s.to_lowercase() } else { s.to_owned() };
    let incoming = paths
        .filter(|s| !s.is_empty())
        .map(key)
        .collect::<std::collections::BTreeSet<_>>();
    let mut conflicts = local
        .split_terminator('\0')
        .filter(|s| {
            let path = key(s.trim_end_matches('/'));
            if incoming.contains(&path)
                || path
                    .match_indices('/')
                    .any(|(i, _)| incoming.contains(&path[..i]))
            {
                return true;
            }
            let prefix = format!("{path}/");
            incoming
                .range(prefix.clone()..)
                .next()
                .is_some_and(|p| p.starts_with(&prefix))
        })
        .peekable();
    if conflicts.peek().is_some() {
        return Err(blockers(
            "Move these ignored or untracked files to a safe location before bringing in changes:",
            conflicts,
        ));
    }
    Ok(())
}

pub(super) fn clean(path: &Path, removing: bool) -> Result<()> {
    if let Some(op) = status::operation(path)? {
        return Err(format!("Finish the pending {op} first."));
    }
    let mut args = vec![
        "status",
        "--porcelain",
        "--untracked-files=all",
        "--ignore-submodules=none",
    ];
    if removing {
        args.push("--ignored")
    }
    let dirty = query(path, &args)?;
    if !dirty.is_empty() {
        return Err(blockers("Save local changes and move ignored (!!) or untracked (??) files to a safe location first:",dirty.lines()));
    }
    if query(path, &["ls-files", "-v", "-z"])?
        .split_terminator('\0')
        .any(|line| !line.starts_with("H "))
    {
        return Err(
            "Cannot verify all tracked files. Check sparse checkout and assume-unchanged flags."
                .into(),
        );
    }
    Ok(())
}

fn archive(root: &Path, target: &Path) -> Result<()> {
    let common = PathBuf::from(query(
        root,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )?);
    for entry in fs::read_dir(common.join("worktrees")).map_err(err)? {
        let admin = entry.map_err(err)?.path();
        if !admin.join("gitdir").is_file() {
            continue;
        }
        let gitdir = fs::read_to_string(admin.join("gitdir")).map_err(err)?;
        let registered = admin.join(gitdir.trim_end());
        let expected = target.join(".git");
        if registered != expected
            && registered
                .canonicalize()
                .ok()
                .zip(expected.canonicalize().ok())
                .is_none_or(|(a, b)| a != b)
        {
            continue;
        }
        let read = |args: &[&str]| {
            text(
                git(root)
                    .env("GIT_DIR", &admin)
                    .env("GIT_WORK_TREE", root)
                    .args(args),
            )
        };
        if !read(&["diff", "--cached", "--name-only", "HEAD", "--"])?.is_empty()
            || [
                "index.lock",
                "MERGE_HEAD",
                "CHERRY_PICK_HEAD",
                "REVERT_HEAD",
                "rebase-merge",
                "rebase-apply",
                "sequencer",
                "BISECT_LOG",
            ]
            .iter()
            .any(|s| admin.join(s).exists())
        {
            return Err(
                "Workspace contains pending Git state. Finish or recover the operation first."
                    .into(),
            );
        }
        let refs = read(&[
            "for-each-ref",
            "--format=%(refname) %(objectname)",
            "refs/worktree/shed/",
        ])?;
        for line in refs.lines() {
            let (name, id) = line.split_once(' ').ok_or("Malformed checkpoint")?;
            if revision(root, name).as_deref() != Ok(id) {
                query(root, &["update-ref", name, id, ""])?;
            }
        }
        return Ok(());
    }
    Err("Cannot verify workspace metadata. Refresh and retry.".into())
}

pub(super) fn run(root: &Path, op: &str, args: &Value) -> Result<String> {
    if op != "checkWorkspace" && args["confirmed"] != true {
        return Err("Confirm this workspace operation first.".into());
    }
    let name = field(args, "name")?;
    branch(root, name)?;
    let trees = status::trees(root)?;
    let primary = trees.first().ok_or("Missing primary workspace")?;
    let here = trees
        .iter()
        .find(|t| t["path"].as_str().map(Path::new) == Some(root))
        .ok_or("Workspace not registered")?;
    let busy = |path: &str| {
        args["activeRoots"].as_array().is_some_and(|paths| {
            paths
                .iter()
                .filter_map(Value::as_str)
                .any(|p| Path::new(p) == Path::new(path))
        })
    };
    let occupied = trees.iter().find(|t| t["branch"] == name);
    let expected = field(args, "rev")?;
    let head = revision(root, &format!("refs/heads/{name}"))?;
    if expected != head {
        return Err("Branch changed. Refresh and review it again.".into());
    }
    match op {
        "deleteBranch" => {
            if occupied.is_some() || matches!(name, "main" | "master") {
                return Err(
                    "Cannot delete the primary branch or a branch with a workspace.".into(),
                );
            }
            query(
                root,
                &[
                    "merge-base",
                    "--is-ancestor",
                    &head,
                    field(primary, "head")?,
                ],
            )
            .map_err(|_| "Merge this branch into the primary branch first.")?;
            query(root, &["branch", "-d", "--", name])
        }
        "switchBranch" => {
            if occupied.is_some()
                || here == primary
                || here["locked"] == true
                || busy(field(here, "path")?)
                || here["branch"] != args["from"]
                || field(here, "branch").is_err()
            {
                return Err(
                    "Use an idle, unlocked secondary workspace and an unused local branch.".into(),
                );
            }
            let _guard = reserve(root)?;
            clean(root, false)?;
            query(root, &["checkout", "--no-overwrite-ignore", name, "--"])?;
            Ok(format!("Switched to {name}"))
        }
        "suspendWorkspace" | "resumeWorkspace" | "checkWorkspace" | "removeWorkspace"
        | "pruneWorkspace" => {
            let tree = occupied.ok_or("Workspace no longer exists")?;
            let path = field(tree, "path")?;
            let target = Path::new(path);
            let missing = op == "pruneWorkspace";
            if tree == primary
                || tree == here
                || tree["locked"] == true
                || tree["bare"] == true
                || tree["head"] != head
                || Path::new(field(args, "path")?) != target
                || busy(path)
                || tree["prunable"] != missing
                || target.try_exists().map_err(err)? == missing
            {
                return Err(
                    "Workspace is active, protected or changed. Refresh before continuing.".into(),
                );
            }
            let _guard = if missing {
                if target.symlink_metadata().is_ok() {
                    return Err("Cannot prune a linked folder.".into());
                }
                None
            } else {
                let guard = reserve(target)?;
                if target.symlink_metadata().map_err(err)?.is_symlink()
                    || root.canonicalize().map_err(err)?.starts_with(&guard.0)
                    || !target.join(".git").is_file()
                {
                    return Err("Cannot remove a linked or enclosing folder.".into());
                }
                let admin = PathBuf::from(query(target, &["rev-parse", "--absolute-git-dir"])?);
                if admin.join("modules").try_exists().map_err(err)?
                    || query(target, &["ls-files", "--stage", "-z"])?
                        .split_terminator('\0')
                        .any(|record| record.starts_with("160000 "))
                {
                    return Err("Git cannot safely move or close workspaces with submodules. Hide or archive this workspace instead.".into());
                }
                if matches!(op, "suspendWorkspace" | "resumeWorkspace") {
                    if status::operation(target)?.is_some() {
                        return Err("Finish the pending Git operation first.".into());
                    }
                    let filename = target
                        .file_name()
                        .and_then(|n| n.to_str())
                        .ok_or("Missing workspace name")?;
                    let suffix = ".shed-suspended";
                    let next = if op == "suspendWorkspace" {
                        if filename.ends_with(suffix) {
                            return Err("Workspace already suspended".into());
                        }
                        format!("{filename}{suffix}")
                    } else {
                        let original = filename
                            .strip_suffix(suffix)
                            .ok_or("Workspace is not suspended")?;
                        if matches!(original, "" | "." | "..") {
                            return Err("Invalid workspace name".into());
                        }
                        original.to_owned()
                    };
                    let dest = target.with_file_name(next);
                    if dest.try_exists().map_err(err)? || dest.symlink_metadata().is_ok() {
                        return Err("Destination occupied. Move the other folder first.".into());
                    }
                    if op == "suspendWorkspace" {
                        checkpoint::create(target, &format!("Suspended {name}"))?;
                    }
                    bytes(git(root).args(["worktree", "move", "--", path]).arg(&dest)).map_err(
                        |error| {
                            if op == "suspendWorkspace" {
                                format!("Suspension failed. Kept the recovery checkpoint. {error}")
                            } else {
                                error
                            }
                        },
                    )?;
                    return query(&dest, &["rev-parse", "--show-toplevel"]);
                }
                clean(target, true)?;
                Some(guard)
            };
            if op == "checkWorkspace" {
                return Ok("Ready to close".into());
            }
            archive(root, target)?;
            query(root, &["worktree", "remove", "--", path])?;
            Ok(format!(
                "Workspace removed. Kept branch {name} and its checkpoints."
            ))
        }
        _ => Err("Unknown workspace operation".into()),
    }
}
