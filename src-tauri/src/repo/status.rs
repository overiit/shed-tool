use super::*;

fn porcelain(root: &Path) -> Result<String> {
    query(
        root,
        &[
            "status",
            "--branch",
            "--porcelain=v2",
            "--untracked-files=all",
            "-z",
        ],
    )
}

pub(super) fn parse_changes(raw: &str) -> Result<Vec<Value>> {
    let mut files = vec![];
    let mut records = raw.split_terminator('\0');
    while let Some(record) = records.next() {
        let fields = match record.as_bytes().first() {
            Some(b'#') => continue,
            Some(b'?') => {
                files.push(json!({"path":&record[2..],"oldPath":null,"index":"?","work":"?","conflict":false}));
                continue;
            }
            Some(b'1') => 9,
            Some(b'2') => 10,
            Some(b'u') => 11,
            _ => return Err("Unrecognized Git status entry".into()),
        };
        let parts: Vec<_> = record.splitn(fields, ' ').collect();
        if parts.len() != fields || parts[1].len() != 2 {
            return Err("Invalid Git status entry".into());
        }
        let old = if fields == 10 { records.next() } else { None };
        files.push(json!({"path":parts[fields-1],"index":&parts[1][..1],"work":&parts[1][1..],"conflict":fields==11,"oldPath":old}));
    }
    Ok(files)
}

pub(super) fn changes(root: &Path) -> Result<Vec<Value>> {
    parse_changes(&porcelain(root)?)
}

pub(super) fn operation(root: &Path) -> Result<Option<&'static str>> {
    let dir = PathBuf::from(query(root, &["rev-parse", "--absolute-git-dir"])?);
    for (marker, sub) in [
        ("rebase-merge", "rebase"),
        ("rebase-apply/applying", "am"),
        ("rebase-apply", "rebase"),
        ("MERGE_HEAD", "merge"),
        ("CHERRY_PICK_HEAD", "cherry-pick"),
        ("REVERT_HEAD", "revert"),
    ] {
        if dir.join(marker).exists() {
            return Ok(Some(sub));
        }
    }
    Ok(None)
}

pub(super) fn remote(root: &Path, branch: &str) -> Result<String> {
    let remotes = query(root, &["remote"])?;
    let mut known = remotes.lines();
    if known.clone().count() < 2 {
        return Ok(known.next().unwrap_or("").into());
    }
    for key in [
        format!("branch.{branch}.pushRemote"),
        "remote.pushDefault".into(),
        format!("branch.{branch}.remote"),
    ] {
        if let Ok(value) = query(root, &["config", "--get", &key]) {
            if known.clone().any(|name| name == value) {
                return Ok(value);
            }
        }
    }
    Ok(if known.any(|name| name == "origin") {
        "origin"
    } else {
        ""
    }
    .into())
}

pub(super) fn trees(root: &Path) -> Result<Vec<Value>> {
    let raw = query(root, &["worktree", "list", "--porcelain", "-z"])?;
    let mut result = vec![];
    for row in raw.split("\0\0").filter(|row| !row.is_empty()) {
        let find = |prefix: &str| row.split('\0').find_map(|s| s.strip_prefix(prefix));
        result.push(json!({"path":find("worktree ").unwrap_or(""),"branch":find("branch refs/heads/").unwrap_or(""),"head":find("HEAD ").unwrap_or(""),"bare":find("bare").is_some(),"locked":find("locked").is_some(),"prunable":find("prunable").is_some()}));
    }
    Ok(result)
}

pub(super) fn branches(root: &Path) -> Result<Vec<Value>> {
    let raw = query(
        root,
        &[
            "for-each-ref",
            "--format=%(refname)%00%(objectname)%00%(symref)",
            "refs/heads",
            "refs/remotes",
        ],
    )?;
    let mut origin = None;
    let mut rows: Vec<_> = raw
        .lines()
        .filter_map(|s| {
            let mut fields = s.split('\0');
            let full = fields.next()?;
            let id = fields.next()?;
            let target = fields.next()?;
            if full == "refs/remotes/origin/HEAD" {
                origin = target.strip_prefix("refs/remotes/origin/");
            }
            if !target.is_empty() {
                return None;
            }
            let name = full
                .strip_prefix("refs/heads/")
                .or_else(|| full.strip_prefix("refs/remotes/"))?;
            Some(json!({"name":name,"head":id,"remote":full.starts_with("refs/remotes/")}))
        })
        .collect();
    for candidate in origin.into_iter().chain(["main", "master"]) {
        if let Some(row) = rows
            .iter_mut()
            .find(|row| row["remote"] == false && row["name"] == candidate)
        {
            row["primary"] = json!(true);
            break;
        }
    }
    Ok(rows)
}

fn stashes(root: &Path) -> Result<Vec<Value>> {
    let raw = query(root, &["stash", "list", "--format=%gd%x00%gs"])?;
    Ok(raw
        .lines()
        .filter_map(|s| {
            let (id, message) = s.split_once('\0')?;
            Some(json!({"id":id,"message":message}))
        })
        .collect())
}

pub(super) fn history(root: &Path, args: &Value) -> Result<Value> {
    let limit = args["limit"].as_u64().unwrap_or(100).clamp(1, 1000);
    let mut cmd = git(root);
    cmd.arg("--literal-pathspecs");
    cmd.args([
        "log",
        "--topo-order",
        "--decorate=short",
        "--format=%H%x00%P%x00%an%x00%ae%x00%at%x00%D%x00%s",
        "-z",
        "-n",
        &limit.to_string(),
    ]);
    if args["all"] == true {
        cmd.args(["--branches", "--remotes"]);
    }
    if let Some(rev) = args["rev"].as_str() {
        cmd.arg(revision(root, rev)?);
    } else if revision(root, "HEAD").is_ok() {
        cmd.arg("HEAD");
    } else if args["all"] != true {
        return Ok(json!([]));
    }
    cmd.arg("--");
    if let Some(path) = args["path"].as_str() {
        cmd.arg(rel(path)?);
    }
    let raw = String::from_utf8_lossy(&bytes(&mut cmd)?).into_owned();
    let rows = raw.split_terminator('\0').collect::<Vec<_>>();
    Ok(Value::Array(rows.as_chunks::<7>().0.iter().map(|p|{
        json!({"id":p[0],"parents":p[1].split_whitespace().collect::<Vec<_>>(),"author":p[2],"email":p[3],"time":p[4].parse::<i64>().unwrap_or_default(),"refs":p[5],"message":p[6]})
    }).collect()))
}

pub(super) fn info(root: &Path) -> Result<Value> {
    let raw = porcelain(root)?;
    let attr = |prefix: &str| {
        raw.split('\0')
            .find_map(|s| s.strip_prefix(prefix))
            .unwrap_or("")
    };
    let name = attr("# branch.head ");
    let head = attr("# branch.oid ");
    let mut ab = attr("# branch.ab ").split_whitespace().map(|n| {
        n.trim_start_matches(['+', '-'])
            .parse::<usize>()
            .unwrap_or_default()
    });
    let upstream = if attr("# branch.ab ").is_empty()
        || !query(root, &["rev-parse", "--symbolic-full-name", "@{upstream}"])
            .is_ok_and(|s| s.starts_with("refs/remotes/"))
    {
        ""
    } else {
        attr("# branch.upstream ")
    };
    let remote = remote(root, name)?;
    let default_branch = query(
        root,
        &[
            "symbolic-ref",
            "--short",
            &format!("refs/remotes/{remote}/HEAD"),
        ],
    )
    .ok()
    .and_then(|name| name.strip_prefix(&format!("{remote}/")).map(str::to_owned));
    let changes = parse_changes(&raw)?;
    let (worktrees, branches, stashes, operation, checkpoints) = std::thread::scope(|ctx| {
        let trees = ctx.spawn(|| trees(root));
        let refs = ctx.spawn(|| branches(root));
        let stash = ctx.spawn(|| stashes(root));
        let op = ctx.spawn(|| operation(root));
        let checkpoints = checkpoint::list(root);
        (
            trees.join().unwrap(),
            refs.join().unwrap(),
            stash.join().unwrap(),
            op.join().unwrap(),
            checkpoints,
        )
    });
    Ok(
        json!({"root":root,"branch":if name=="(detached)"{""}else{name},"head":if head=="(initial)"{""}else{head},
        "upstream":upstream,"ahead":ab.next().unwrap_or_default(),"behind":ab.next().unwrap_or_default(),
        "remote":remote,"defaultBranch":default_branch,"changes":changes,"operation":operation?,"worktrees":worktrees?,"branches":branches?,
        "stashes":stashes?,"checkpoints":checkpoints?}),
    )
}
