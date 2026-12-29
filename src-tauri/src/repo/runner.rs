use super::*;
use checkpoint::temp_git;

const MAX_PATCH: usize = 24 * 1024 * 1024;
const TOO_LARGE: &str =
    "Runner patches are limited to 24 MiB encoded. Commit and push large assets first.";

fn object_id(id: &str, len: usize) -> Result<&str> {
    if id.len() != len || !id.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("Invalid Git object".into());
    }
    Ok(id)
}

fn snapshot(root: &Path, args: &Value, head: &str, tree: &str) -> Result<Value> {
    if let Some(id) = args["checkpoint"].as_str() {
        if id.is_empty() || !id.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-') {
            return Err("Invalid checkpoint".into());
        }
        let cp = format!("refs/worktree/shed/{id}");
        if revision(root, &format!("{cp}^^"))? != head
            || query(root, &["rev-parse", "--verify", &format!("{cp}^{{tree}}")])? != tree
        {
            return Err(
                "Files changed since the checkpoint. Retry from a fresh checkpoint.".into(),
            );
        }
    }
    let base = object_id(args["baseTree"].as_str().unwrap_or(head), head.len())?;
    let patch = delta(root, base, tree)?;
    if patch.len() > MAX_PATCH / 4 * 3 {
        return Err(TOO_LARGE.into());
    }
    if args["review"] == true {
        let names = query(
            root,
            &[
                "diff",
                "--name-status",
                "-z",
                "--no-renames",
                "--no-ext-diff",
                "--no-textconv",
                base,
                tree,
                "--",
            ],
        )?;
        let mut fields = names.split_terminator('\0');
        let mut changes = Vec::new();
        while let Some(status) = fields.next() {
            let path = fields.next().ok_or("Incomplete runner file list")?;
            changes.push(json!({"status":status,"path":path}));
        }
        return Ok(json!({"head":head, "tree":tree, "changes":changes}));
    }
    Ok(json!({"head":head,"tree":tree,"patch":STANDARD.encode(patch)}))
}
fn delta(root: &Path, from: &str, to: &str) -> Result<Vec<u8>> {
    bytes(git(root).args([
        "diff",
        "--binary",
        "--full-index",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        "--src-prefix=a/",
        "--dst-prefix=b/",
        from,
        to,
        "--",
    ]))
}

fn apply(
    root: &Path,
    args: &Value,
    dir: &tempfile::TempDir,
    head: &str,
    tree: &str,
) -> Result<Value> {
    if args["head"] != head || args["tree"] != tree {
        return Err("Workspace changed since the runner started. Keep local edits and review the patch separately.".into());
    }
    let data = args["patch"].as_str().ok_or("Missing patch")?;
    if data.len() > MAX_PATCH {
        return Err(TOO_LARGE.into());
    }
    let patch = STANDARD.decode(data).map_err(|_| "Invalid patch data")?;
    if patch.is_empty() {
        return Ok(json!({"head":head,"tree":tree,"text":"No changes"}));
    }
    let local = text(temp_git(root, dir).args(["ls-files", "--others", "-z"]))?;
    pipe_bytes(
        temp_git(root, dir).args(["apply", "--binary", "--whitespace=nowarn", "--cached"]),
        &patch,
    )?;
    let target = text(temp_git(root, dir).arg("write-tree"))?;
    let paths = query(
        root,
        &[
            "diff",
            "--name-only",
            "--no-renames",
            "-z",
            tree,
            &target,
            "--",
        ],
    )?;
    maintenance::check_collisions(root, &local, paths.split_terminator('\0'))?;
    let canonical = delta(root, tree, &target)?;
    if canonical.is_empty() {
        return Err("Runner patch had no effect".into());
    }
    if revision(root, "HEAD")? != head {
        return Err("Workspace changed during review".into());
    }
    pipe_bytes(
        git(root).args(["apply", "--binary", "--check", "--whitespace=nowarn"]),
        &canonical,
    )?;
    pipe_bytes(
        git(root).args(["apply", "--binary", "--whitespace=nowarn"]),
        &canonical,
    )?;
    Ok(json!({"head":head,"tree":target,"text":"Applied runner changes"}))
}

pub(super) fn run(root: &Path, op: &str, args: &Value) -> Result<Value> {
    with_agent(root, || {
        if status::operation(root)?.is_some() {
            return Err("Finish the pending Git operation first.".into());
        }
        let head = revision(root, "HEAD")
            .map_err(|_| "Commit and push this workspace before using a runner.")?;
        let dir = tempfile::tempdir().map_err(err)?;
        let index = query(root, &["write-tree"])?;
        let tree = checkpoint::working_tree(root, &dir, &index, true)?;
        if op == "runnerSnapshot" {
            snapshot(root, args, &head, &tree)
        } else {
            apply(root, args, &dir, &head, &tree)
        }
    })
}
