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

fn clean(path: &Path, removing: bool) -> Result<()> {
    if status::operation(path)?.is_some()
        || !query(
            path,
            &[
                "status",
                "--porcelain",
                "--untracked-files=all",
                "--ignore-submodules=none",
                "-z",
            ],
        )?
        .is_empty()
    {
        return Err("Finish pending operations and commit or stash local files first.".into());
    }
    if removing && !query(path, &["ls-files", "--others", "-z"])?.is_empty() {
        return Err("This workspace contains ignored or untracked files. Move them to a safe location first.".into());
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
        if Path::new(gitdir.trim_end()) != target.join(".git") {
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
    if args["confirmed"] != true {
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
        "removeWorkspace" | "pruneWorkspace" => {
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
                clean(target, true)?;
                Some(guard)
            };
            archive(root, target)?;
            query(root, &["worktree", "remove", "--", path])?;
            Ok(format!(
                "Workspace removed. Kept branch {name} and its checkpoints."
            ))
        }
        _ => Err("Unknown workspace operation".into()),
    }
}
