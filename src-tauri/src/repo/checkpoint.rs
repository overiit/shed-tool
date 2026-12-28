use super::*;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(serde::Serialize, serde::Deserialize)]
struct Pending {
    operation: Option<String>,
    entries: String,
}

fn pending_id(root: &Path) -> Result<Option<String>> {
    let Some(op) = status::operation(root)? else {
        return Ok(None);
    };
    let marker = match op {
        "merge" => "MERGE_HEAD",
        "cherry-pick" => "CHERRY_PICK_HEAD",
        "revert" => "REVERT_HEAD",
        "rebase" => "REBASE_HEAD",
        _ => return Err(format!("Finish {op} before editing files")),
    };
    Ok(Some(format!("{op}:{}", revision(root, marker)?)))
}

fn index_info(root: &Path) -> Result<(String, String)> {
    let operation = pending_id(root)?;
    let entries = query(root, &["ls-files", "-u", "-z"])?;
    if entries.is_empty() && operation.is_none() {
        return Ok((query(root, &["write-tree"])?, "Staged files".into()));
    }
    let temp = tempfile::tempdir().map_err(err)?;
    let records = query(root, &["ls-files", "-s", "-z"])?;
    let mut regular = String::new();
    for row in records.split_terminator('\0') {
        if row
            .split_once('\t')
            .is_some_and(|(header, _)| header.ends_with(" 0"))
        {
            regular.push_str(row);
            regular.push('\0');
        }
    }
    bytes(temp_git(root, &temp).args(["read-tree", "--empty"]))?;
    pipe(
        temp_git(root, &temp).args(["update-index", "-z", "--index-info"]),
        &regular,
    )?;
    let tree = text(temp_git(root, &temp).arg("write-tree"))?;
    let payload =
        serde_json::to_string(&Pending { operation, entries }).map_err(|e| e.to_string())?;
    Ok((tree, format!("Staged files\n\n{payload}")))
}

fn pending(root: &Path, staged: &str) -> Result<Pending> {
    let metadata = query(root, &["show", "-s", "--format=%B", staged])?;
    let pending = match metadata.split_once("\n\n") {
        None => Pending {
            operation: None,
            entries: String::new(),
        },
        Some((_, body)) => serde_json::from_str(body).map_err(|e| e.to_string())?,
    };
    if pending.operation != pending_id(root)? {
        return Err("This checkpoint belongs to a different Git operation".into());
    }
    Ok(pending)
}

fn restore_pending(
    root: &Path,
    metadata: Pending,
    selected: &[&str],
    hash_len: usize,
) -> Result<()> {
    let mut input = String::new();
    let mut last = "";
    for record in metadata.entries.split_terminator('\0') {
        let (_, path) = record.split_once('\t').ok_or("Malformed checkpoint")?;
        if selected != ["."] && !selected.contains(&path) {
            continue;
        }
        if last != path {
            input.push_str(&format!("0 {}\t{path}\0", "0".repeat(hash_len)));
            last = path;
        }
        input.push_str(record);
        input.push('\0');
    }
    if !input.is_empty() {
        pipe(
            git(root).args(["update-index", "-z", "--index-info"]),
            &input,
        )?;
    }
    Ok(())
}

const PREFIX: &str = "refs/worktree/shed/";

pub(super) fn list(root: &Path) -> Result<Vec<Value>> {
    let raw = query(
        root,
        &[
            "for-each-ref",
            "--sort=-refname",
            "--format=%(refname)%00%(subject)%00%(committerdate:unix)",
            PREFIX,
        ],
    )?;
    Ok(raw
        .lines()
        .filter_map(|line| {
            let mut cols = line.split('\0');
            let id = cols.next()?.strip_prefix(PREFIX)?;
            let message = cols.next()?;
            let time = cols.next()?.parse::<i64>().ok()?;
            Some(json!({"id":id,"message":message,"time":time}))
        })
        .collect())
}

fn snapshot_commit(root: &Path, tree: &str, parent: Option<&str>, message: &str) -> Result<String> {
    let mut cmd = git(root);
    cmd.env("GIT_AUTHOR_NAME", "Shed checkpoint")
        .env("GIT_COMMITTER_NAME", "Shed checkpoint")
        .env("GIT_AUTHOR_EMAIL", "snapshot@localhost")
        .env("GIT_COMMITTER_EMAIL", "snapshot@localhost")
        .args(["commit-tree", tree]);
    if let Some(p) = parent {
        cmd.args(["-p", p]);
    }
    pipe(cmd.args(["-F", "-"]), message)
}

pub(super) fn temp_git(root: &Path, dir: &tempfile::TempDir) -> Command {
    let mut cmd = git(root);
    cmd.arg("--literal-pathspecs");
    cmd.env("GIT_INDEX_FILE", dir.path().join("index"));
    cmd
}

pub(super) fn working_tree(
    root: &Path,
    dir: &tempfile::TempDir,
    index_tree: &str,
    regular: bool,
) -> Result<String> {
    let index = PathBuf::from(query(
        root,
        &["rev-parse", "--path-format=absolute", "--git-path", "index"],
    )?);
    if regular && index.is_file() {
        let mut source = std::fs::File::open(index).map_err(err)?;
        let modified = source.metadata().and_then(|m| m.modified()).map_err(err)?;
        let mut copy = std::fs::File::create_new(dir.path().join("index")).map_err(err)?;
        io::copy(&mut source, &mut copy).map_err(err)?;
        copy.set_modified(modified).map_err(err)?;
        drop(copy);
        if text(temp_git(root, dir).arg("write-tree"))? != index_tree {
            return Err("The index changed while saving. Try again.".into());
        }
    } else {
        bytes(temp_git(root, dir).args(["read-tree", index_tree]))?;
    }
    bytes(temp_git(root, dir).args(["add", "-A", "--", "."]))?;
    text(temp_git(root, dir).arg("write-tree"))
}

pub(super) fn create(root: &Path, message: &str) -> Result<Value> {
    let head = revision(root, "HEAD").ok();
    let (index_tree, metadata) = index_info(root)?;
    let staged = snapshot_commit(root, &index_tree, head.as_deref(), &metadata)?;
    let dir = tempfile::tempdir().map_err(err)?;
    let tree = working_tree(root, &dir, &index_tree, metadata == "Staged files")?;
    let message = message.split_whitespace().collect::<Vec<_>>().join(" ");
    let note = message.chars().take(160).collect::<String>();
    let hash = snapshot_commit(root, &tree, Some(&staged), &note)?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| e.to_string())?;
    let id = format!("{}-{}", now.as_nanos(), &hash[..10]);
    query(root, &["update-ref", &format!("{PREFIX}{id}"), &hash, ""])?;
    Ok(json!({"id":id,"message":note,"time":now.as_secs(),"rev":hash}))
}

pub(super) fn changes(root: &Path, rev: &str) -> Result<String> {
    let temp = tempfile::tempdir().map_err(err)?;
    bytes(temp_git(root, &temp).args(["read-tree", rev]))?;
    let mut files =
        text(temp_git(root, &temp).args(["diff", "--name-only", "--no-renames", "-z", rev, "--"]))?;
    files.push_str(&text(temp_git(root, &temp).args([
        "ls-files",
        "--others",
        "--exclude-standard",
        "-z",
    ]))?);
    files.push_str(&query(
        root,
        &[
            "diff",
            "--cached",
            "--name-only",
            "--no-renames",
            "-z",
            &format!("{rev}^"),
            "--",
        ],
    )?);
    Ok(files)
}

pub(super) fn restore(root: &Path, args: &Value) -> Result<Value> {
    let id = field(args, "id")?;
    if !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
        return Err("Invalid checkpoint id".into());
    }
    let snapshot = revision(root, &format!("{PREFIX}{id}"))?;
    let staged = revision(root, &format!("{snapshot}^"))?;
    let metadata = pending(root, &staged)?;
    let prior = revision(root, &format!("{staged}^")).ok();
    let head = revision(root, "HEAD").ok();
    let moved = prior != head;
    if moved
        && (head.is_none()
            || args["onto"].as_str() != head.as_deref()
            || metadata.operation.is_some()
            || !metadata.entries.is_empty()
            || !query(root, &["ls-files", "-u", "-z"])?.is_empty())
    {
        return Err("The revision changed. Review the saved files under Checkpoints and confirm restoring onto the current commit.".into());
    }
    let selected = if args.get("paths").is_some() {
        paths(args)?
    } else {
        vec!["."]
    };
    let backup = create(root, "Before restoring a checkpoint")?;
    let current = field(&backup, "rev")?;
    let introduced = query(
        root,
        &[
            "diff",
            "-z",
            "--name-only",
            "--no-renames",
            "--diff-filter=A",
            current,
            &snapshot,
            "--",
        ],
    )?;
    let paths = introduced.split_terminator('\0').filter(|path| {
        selected == ["."] || selected.iter().any(|p| Path::new(path).starts_with(p))
    });
    let dir = tempfile::tempdir().map_err(err)?;
    bytes(temp_git(root, &dir).args(["read-tree", current]))?;
    let unprotected = text(temp_git(root, &dir).args(["ls-files", "--others", "-z"]))?;
    maintenance::check_collisions(root, &unprotected, paths.clone())?;
    for path in paths {
        if root.join(rel(path)?).try_exists().map_err(err)? {
            return Err(format!(
                "Cannot overwrite {path}. It is ignored or changed during restore."
            ));
        }
    }
    if selected == ["."] {
        bytes(temp_git(root, &dir).args([
            "restore",
            "--source",
            &snapshot,
            "--staged",
            "--worktree",
            "--",
            ".",
        ]))?;
        if !moved {
            query(root, &["read-tree", "--reset", &staged])?;
        }
    } else {
        let current_stage = format!("{current}^");
        let tracked = |rev: &str, path: &str| {
            query(root, &["ls-tree", "-z", rev, "--", path]).map(|s| !s.is_empty())
        };
        let mut work_paths = vec![];
        let mut stage_paths = vec![];
        for &path in &selected {
            let work = tracked(current, path)? || tracked(&snapshot, path)?;
            let index = tracked(&current_stage, path)? || tracked(&staged, path)?;
            if !work && !index {
                return Err(format!("Unknown path: {path}"));
            }
            if work {
                work_paths.push(path);
            }
            if index && !moved {
                stage_paths.push(path);
            }
        }
        if !work_paths.is_empty() {
            bytes(
                temp_git(root, &dir)
                    .args([
                        "restore",
                        "--source",
                        &snapshot,
                        "--staged",
                        "--worktree",
                        "--",
                    ])
                    .args(work_paths),
            )?;
        }
        if !stage_paths.is_empty() {
            bytes(
                git(root)
                    .args([
                        "--literal-pathspecs",
                        "restore",
                        "--source",
                        &staged,
                        "--staged",
                        "--",
                    ])
                    .args(stage_paths),
            )?;
        }
    }
    restore_pending(root, metadata, &selected, snapshot.len())?;
    Ok(json!({"text":"Restored checkpoint","backup":backup["id"]}))
}
