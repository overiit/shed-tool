use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::io::{self, Read, Seek, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};

#[path = "repo/checkpoint.rs"]
mod checkpoint;
#[path = "repo/download.rs"]
pub(crate) mod download;
#[path = "repo/checks.rs"]
mod checks;
#[path = "repo/github.rs"]
mod github;
#[path = "repo/inspect.rs"]
mod inspect;
#[path = "repo/maintenance.rs"]
mod maintenance;
#[path = "repo/runner.rs"]
mod runner;
#[path = "repo/shared.rs"]
mod shared;
#[path = "repo/status.rs"]
mod status;
#[path = "repo/storage.rs"]
mod storage;
pub use maintenance::with_agent;
#[path = "repo/tools.rs"]
mod tools;
#[cfg(test)]
#[path = "repo/tests.rs"]
mod tests;

type Result<T> = std::result::Result<T, String>;
const LIMIT: usize = 64 * 1024 * 1024;

fn safe_address(url: String) -> Value {
    let url = if let Some(https) = url.strip_prefix("https://") {
        let (authority, path) = https.split_once('/').unwrap_or_default();
        format!(
            "https://{}/{path}",
            authority.rsplit('@').next().unwrap_or_default()
        )
    } else {
        url
    };
    let safe = regex::Regex::new(
        r"^((https://|ssh://git@)[a-zA-Z0-9.-]+(:[0-9]+)?/|git@[a-zA-Z0-9.-]+:)[a-zA-Z0-9_./-]+$",
    )
    .unwrap();
    if safe.is_match(&url) {
        json!(url)
    } else {
        Value::Null
    }
}

fn err(e: io::Error) -> String {
    e.to_string()
}

fn command(program: &str, root: &Path) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    for (name, _) in std::env::vars_os() {
        if matches!(
            name.to_str(),
            Some(
                "GIT_DIR"
                    | "GIT_WORK_TREE"
                    | "GIT_INDEX_FILE"
                    | "GIT_COMMON_DIR"
                    | "GIT_OBJECT_DIRECTORY"
                    | "GIT_PREFIX"
            )
        ) {
            cmd.env_remove(name);
        }
    }
    cmd.current_dir(root)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GH_PROMPT_DISABLED", "1")
        .env("GIT_EDITOR", "true")
        .env("GIT_ALLOW_PROTOCOL", "file:http:https:git:ssh")
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    cmd
}

fn git(root: &Path) -> Command {
    let mut cmd = command("git", root);
    cmd.args([
        "--no-pager",
        "--no-optional-locks",
        "-c",
        "core.quotepath=false",
        "-c",
        "color.ui=false",
    ]);
    cmd
}

fn read(mut pipe: impl Read) -> Result<Vec<u8>> {
    let mut bytes = vec![];
    pipe.by_ref()
        .take((LIMIT + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(err)?;
    if bytes.len() > LIMIT {
        io::copy(&mut pipe, &mut io::sink()).map_err(err)?;
        return Err("Output exceeds 64 MiB. Narrow the request or open externally.".into());
    }
    Ok(bytes)
}

fn capture(cmd: &mut Command, accepted: &[i32]) -> Result<(i32, Vec<u8>)> {
    let mut child = cmd.spawn().map_err(|e| {
        format!(
            "Could not start {}: {e}",
            cmd.get_program().to_string_lossy()
        )
    })?;
    let errors = child.stderr.take().unwrap();
    let reader = std::thread::spawn(move || read(errors));
    let output = read(child.stdout.take().unwrap());
    let code = child.wait().map_err(err)?.code().unwrap_or(-1);
    let stderr = reader.join().map_err(|_| "Could not read error output")??;
    let mut bytes = output?;
    if !accepted.contains(&code) {
        bytes.extend(stderr);
        let detail = String::from_utf8_lossy(&bytes).trim().to_string();
        return Err(if detail.is_empty() {
            format!("Command failed with exit code {code}")
        } else {
            detail
        });
    }
    Ok((code, bytes))
}

fn bytes(cmd: &mut Command) -> Result<Vec<u8>> {
    capture(cmd, &[0]).map(|(_, data)| data)
}

fn utf8(data: Vec<u8>) -> Result<String> {
    String::from_utf8(data).map_err(|_| "Git returned a non-UTF-8 path or value".into())
}

fn text(cmd: &mut Command) -> Result<String> {
    Ok(utf8(bytes(cmd)?)?
        .trim_end_matches(['\n', '\r'])
        .to_string())
}

fn query(root: &Path, args: &[&str]) -> Result<String> {
    let mut cmd = git(root);
    if matches!(
        args.first(),
        Some(&("ls-files" | "ls-tree" | "checkout" | "rm" | "add"))
    ) {
        cmd.arg("--literal-pathspecs");
    }
    text(cmd.args(args))
}

fn field<'a>(args: &'a Value, key: &str) -> Result<&'a str> {
    args[key]
        .as_str()
        .filter(|v| !v.trim().is_empty() && !v.contains('\0'))
        .ok_or_else(|| format!("Missing or invalid {key}"))
}

fn rel(path: &str) -> Result<&str> {
    if path.is_empty()
        || path.contains(['\\', ':', '\0'])
        || path.split('/').any(|p| {
            p.is_empty()
                || p == "."
                || p == ".."
                || p.trim_end_matches(['.', ' ']).eq_ignore_ascii_case(".git")
        })
        || Path::new(path)
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return Err(format!("Expected a repository-relative path: {path}"));
    }
    Ok(path)
}

fn paths(args: &Value) -> Result<Vec<&str>> {
    let selected = args["paths"]
        .as_array()
        .filter(|a| !a.is_empty())
        .ok_or("Select files first")?;
    selected
        .iter()
        .map(|p| rel(p.as_str().ok_or("Invalid selection")?))
        .collect()
}

fn branch(root: &Path, name: &str) -> Result<()> {
    if name.starts_with('-') || name == "HEAD" || name.contains("@{") {
        return Err("Invalid branch name".into());
    }
    query(root, &["check-ref-format", "--branch", name]).map(|_| ())
}

fn revision(root: &Path, rev: &str) -> Result<String> {
    query(
        root,
        &[
            "rev-parse",
            "--verify",
            "--end-of-options",
            &format!("{rev}^{{commit}}"),
        ],
    )
}

pub(crate) fn main_checkout(root: &Path) -> Result<PathBuf> {
    let first = PathBuf::from(query(
        root,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )?);
    Ok(first.parent().ok_or("Missing main checkout")?.to_owned())
}

fn creation_base(root: &Path, args: &Value) -> Result<Option<String>> {
    if args["trackingHead"].is_string() {
        return revision(root, &format!("refs/remotes/{}", field(args, "base")?)).map(Some);
    }
    if let Some(from) = args["base"].as_str().filter(|s| !s.is_empty()) {
        if revision(root, "HEAD").is_err()
            && (from == "HEAD" || from == query(root, &["symbolic-ref", "--short", "HEAD"])?)
        {
            return Ok(None);
        }
        return revision(root, from).map(Some);
    }
    let trees = status::trees(root)?;
    if trees.first().is_some_and(|tree| tree["bare"] == true) {
        return Err("Choose a base branch for this bare repository".into());
    }
    if let Some(branch) = status::branches(root)?
        .iter()
        .find(|row| row["primary"] == true)
    {
        return Ok(Some(field(branch, "head")?.to_owned()));
    }
    let primary = trees
        .into_iter()
        .find(|tree| tree["bare"] != true && tree["prunable"] != true)
        .ok_or("Primary workspace unavailable")?;
    let head = field(&primary, "head")?;
    Ok((!head.bytes().all(|b| b == b'0')).then(|| head.to_owned()))
}

fn create_named(root: &Path, op: &str, mut args: Value) -> Result<Value> {
    let stem = field(&args, "name")?.to_owned();
    branch(root, &stem)?;
    let unique = args["unique"] == true
        && args["existing"] != true
        && args["expected"].is_null()
        && args["trackingHead"].is_null();
    let mut name = stem.clone();
    for attempt in 0..=3 {
        if unique {
            let refs = status::branches(root)?;
            let mut used = std::collections::HashSet::new();
            for row in &refs {
                let mut key = field(row, "name")?;
                if row["remote"] == true {
                    if let Some((_, short)) = key.split_once('/') {
                        key = short;
                    }
                }
                used.insert(key.to_lowercase());
                for (i, _) in key.match_indices('/') {
                    used.insert(key[..i].to_lowercase());
                }
            }
            name = stem.clone();
            for n in 2.. {
                if !used.contains(&name.to_lowercase()) {
                    break;
                }
                name = format!("{stem}-{n}");
            }
            args["name"] = json!(name);
        }
        let result = if op == "worktree" {
            workspace(root, &args)
        } else {
            let base = creation_base(root, &args)?.ok_or(
                "Commit the first change in the primary workspace before creating a branch",
            )?;
            query(root, &["branch", &name, &base])
                .map(|_| json!({"branch":name,"text":format!("Created branch {name}")}))
        };
        match result {
            Err(error)
                if unique
                    && attempt < 3
                    && error.lines().last()
                        == Some(
                            format!("fatal: a branch named '{name}' already exists").as_str(),
                        )
                    && error.lines().count() <= if op == "worktree" { 2 } else { 1 }
                    && revision(root, &format!("refs/heads/{name}")).is_ok() =>
            {
                continue
            }
            other => return other,
        }
    }
    Err("Branch names changed during creation. Try again.".into())
}

fn workspace(root: &Path, args: &Value) -> Result<Value> {
    let name = field(args, "name")?;
    branch(root, name)?;
    let existing = args["existing"] == true;
    let main = main_checkout(root)?;
    let parent = main
        .parent()
        .ok_or("Cannot add a sibling workspace at filesystem root")?;
    let stem = format!(
        "{}-{}",
        main.file_name().unwrap().to_string_lossy(),
        name.replace('/', "-")
    );
    let mut dest = parent.join(&stem);
    for n in 2.. {
        if !dest.try_exists().map_err(err)? {
            break;
        }
        dest = parent.join(format!("{stem}-{n}"));
    }
    let mut cmd = git(root);
    cmd.args(["worktree", "add"]);
    if existing {
        let head = revision(root, &format!("refs/heads/{name}"))?;
        if args["expected"].as_str().is_some_and(|id| id != head) {
            return Err("The branch changed. Check the version again.".into());
        }
        cmd.arg("--").arg(&dest).arg(name);
    } else if let Some(base) = creation_base(root, args)? {
        let from = args["base"].as_str().unwrap_or_default();
        if let Some(expected) = args["expected"].as_str() {
            let remote = status::remote(root, name)?;
            if expected != base
                || remote.is_empty()
                || from != format!("{remote}/{name}")
                || shared::remote_head(root, &remote, name)
                    .ok()
                    .flatten()
                    .as_deref()
                    != Some(expected)
            {
                return Err("The branch changed or is offline. Check the version again.".into());
            }
        }
        let remote_ref = format!("refs/remotes/{from}");
        let tracking = from
            .split_once('/')
            .is_some_and(|(_, branch)| branch == name)
            && revision(root, &remote_ref).as_ref() == Ok(&base);
        if args["trackingHead"]
            .as_str()
            .is_some_and(|id| !tracking || id != base)
        {
            return Err("The remote branch changed. Refresh and try again.".into());
        }
        cmd.args(["-b", name]);
        if tracking {
            cmd.arg("--track");
        }
        cmd.arg("--")
            .arg(&dest)
            .arg(if tracking { remote_ref } else { base });
    } else if args["expected"].is_string() {
        return Err("The branch changed. Check the version again.".into());
    } else {
        cmd.args(["--orphan", "-b", name, "--"]).arg(&dest);
    }
    bytes(&mut cmd)?;
    Ok(json!({"path":query(&dest,&["rev-parse","--show-toplevel"])?,"branch":name}))
}

fn local_lfs(root: &Path, pointer: &[u8]) -> Result<Option<Vec<u8>>> {
    if pointer.len() > 1024 || !pointer.starts_with(b"version https://git-lfs.github.com/spec/v1") {
        return Ok(None);
    }
    let text = std::str::from_utf8(pointer).map_err(|_| "Invalid LFS pointer")?;
    let oid = text
        .lines()
        .find_map(|l| l.strip_prefix("oid sha256:"))
        .filter(|id| id.len() == 64 && id.bytes().all(|c| c.is_ascii_hexdigit()))
        .ok_or("Malformed LFS object id")?;
    let size = text
        .lines()
        .find_map(|l| l.strip_prefix("size "))
        .and_then(|n| n.parse::<u64>().ok())
        .ok_or("Missing LFS object size")?;
    if size > LIMIT as u64 {
        return Err("Open LFS files over 64 MiB externally".into());
    }
    let env = query(root, &["lfs", "env"])?;
    let directory = env
        .lines()
        .find_map(|l| l.strip_prefix("LocalMediaDir="))
        .ok_or("Cannot find local Git LFS storage")?;
    let path = Path::new(directory)
        .join(&oid[..2])
        .join(&oid[2..4])
        .join(oid);
    if !path.try_exists().map_err(err)? {
        return Ok(None);
    }
    let actual = path.canonicalize().map_err(err)?;
    if !actual.starts_with(Path::new(directory).canonicalize().map_err(err)?) {
        return Err("Object outside Git LFS cache".into());
    }
    let object = std::fs::File::open(actual).map_err(err)?;
    if object.metadata().map_err(err)?.len() != size {
        return Err("Unexpected LFS object size".into());
    }
    Ok(Some(read(object)?))
}

fn file(root: &Path, args: &Value) -> Result<Value> {
    let path = rel(field(args, "path")?)?;
    let data = if let Some(rev) = args["rev"].as_str() {
        let source = match rev {
            ":index" => ":0".into(),
            ":ours" => ":2".into(),
            ":theirs" => ":3".into(),
            _ => revision(root, rev)?,
        };
        bytes(git(root).args(["cat-file", "blob", &format!("{source}:{path}")]))?
    } else {
        let real = root.join(path).canonicalize().map_err(err)?;
        if !real.starts_with(root.canonicalize().map_err(err)?)
            || !real.is_file()
            || real
                .components()
                .any(|c| c.as_os_str().eq_ignore_ascii_case(".git"))
        {
            return Err("Expected a file inside this workspace".into());
        }
        let input = std::fs::File::open(real).map_err(err)?;
        if input.metadata().map_err(err)?.len() > LIMIT as u64 {
            return Err("Open files over 64 MiB externally".into());
        }
        read(input)?
    };
    let data = if args["lfs"] == true {
        local_lfs(root, &data)?.unwrap_or(data)
    } else {
        data
    };
    Ok(json!({"size":data.len(),"data":STANDARD.encode(data)}))
}

fn diff(root: &Path, args: &Value) -> Result<Value> {
    let path = rel(field(args, "path")?)?;
    let mut cmd = git(root);
    cmd.arg("--literal-pathspecs");
    let switches = ["--no-ext-diff", "--no-textconv", "--no-color"];
    if let Some(rev) = args["rev"].as_str() {
        cmd.args(["show", "--format=", "--first-parent"])
            .args(switches)
            .arg(revision(root, rev)?);
    } else {
        cmd.arg("diff").args(switches);
        let tracked = !query(root, &["ls-files", "-z", "--", path])?.is_empty();
        if args["staged"] == true {
            cmd.arg("--cached");
        } else if !tracked && root.join(path).is_file() {
            if query(
                root,
                &[
                    "ls-files",
                    "--others",
                    "--exclude-standard",
                    "-z",
                    "--",
                    path,
                ],
            )?
            .is_empty()
            {
                return Err("File is outside the visible working tree".into());
            }
            cmd.args(["--no-index", "--", "/dev/null"]);
        } else if args["staged"].is_null() {
            if let Some(base) = args["base"].as_str() {
                cmd.arg(revision(root, base)?);
            } else if let Ok(head) = revision(root, "HEAD") {
                cmd.arg(head);
            } else if tracked {
                cmd.arg("--cached");
            }
        }
    }
    if cmd.get_args().any(|a| a == "--no-index") {
        cmd.arg(path);
    } else {
        cmd.args(["--", path]);
    }
    let (_, bytes) = capture(&mut cmd, &[0, 1])?;
    let text = String::from_utf8_lossy(&bytes);
    let binary = text.lines().any(|l| l.starts_with("Binary files "));
    Ok(json!({"text":text,"binary":binary}))
}

fn changed_paths(root: &Path, args: &Value) -> Result<Value> {
    let rev = revision(root, field(args, "rev")?)?;
    let names = if args["working"] == true && field(args, "rev")?.starts_with("refs/worktree/shed/")
    {
        checkpoint::changes(root, &rev)?
    } else if args["working"] == true {
        let mut files = query(
            root,
            &["diff", "--name-only", "--no-renames", "-z", &rev, "--"],
        )?;
        files.push_str(&query(
            root,
            &[
                "diff",
                "--cached",
                "--name-only",
                "--no-renames",
                "-z",
                &rev,
                "--",
            ],
        )?);
        files.push_str(&query(
            root,
            &["ls-files", "--others", "--exclude-standard", "-z"],
        )?);
        files
    } else {
        query(
            root,
            &[
                "show",
                "--format=",
                "--first-parent",
                "--name-only",
                "--no-renames",
                "-z",
                &rev,
                "--",
            ],
        )?
    };
    Ok(json!(names
        .split_terminator('\0')
        .filter(|s| !s.is_empty())
        .collect::<std::collections::BTreeSet<_>>()))
}

fn pipe(cmd: &mut Command, content: &str) -> Result<String> {
    pipe_bytes(cmd, content.as_bytes())
}

fn pipe_bytes(cmd: &mut Command, content: &[u8]) -> Result<String> {
    let mut file = tempfile::tempfile().map_err(err)?;
    file.write_all(content).map_err(err)?;
    file.rewind().map_err(err)?;
    text(cmd.stdin(file))
}

fn with_paths(root: &Path, args: &[&str], paths: &[&str]) -> Result<String> {
    let mut input = paths.join("\0");
    input.push('\0');
    pipe(
        git(root)
            .arg("--literal-pathspecs")
            .args(args)
            .args(["--pathspec-from-file=-", "--pathspec-file-nul"]),
        &input,
    )
}

fn commit(root: &Path, args: &Value) -> Result<String> {
    let message = field(args, "message")?;
    let mut selected = paths(args)?;
    let changes = status::changes(root)?;
    let by_name: std::collections::HashMap<_, _> = changes
        .iter()
        .filter_map(|c| Some((c["path"].as_str()?, c)))
        .collect();
    let mut add = vec![];
    let mut old = vec![];
    for path in &selected {
        let change = by_name
            .get(path)
            .ok_or_else(|| format!("{path} is no longer modified. Refresh before committing."))?;
        if change["work"] == "?" {
            add.push(*path);
        }
        if let Some(src) = change["oldPath"].as_str() {
            old.push(rel(src)?);
        }
    }
    if !add.is_empty() {
        with_paths(root, &["add", "--intent-to-add"], &add)?;
    }
    selected.extend(old);
    with_paths(root, &["commit", "--only", "-m", message], &selected)
}

fn update_main(root: &Path, args: &Value) -> Result<Value> {
    let name = field(args, "branch")?;
    let remote = field(args, "remote")?;
    let skip = Ok(Value::Null);
    if main_checkout(root)?.canonicalize().map_err(err)? != root.canonicalize().map_err(err)?
        || query(root, &["branch", "--show-current"])? != name
        || status::remote(root, name)? != remote
        || status::operation(root)?.is_some()
    {
        return skip;
    }
    let base = query(
        root,
        &["symbolic-ref", &format!("refs/remotes/{remote}/HEAD")],
    )
    .ok();
    let upstream = format!("refs/remotes/{remote}/{name}");
    if !base
        .as_deref()
        .map_or(matches!(name, "main" | "master"), |b| b == upstream)
        || query(root, &["rev-parse", "--symbolic-full-name", "@{upstream}"]).as_deref()
            != Ok(upstream.as_str())
    {
        return skip;
    }
    let current = revision(root, "HEAD")?;
    let target = revision(root, &upstream)?;
    if current == target
        || query(root, &["merge-base", "--is-ancestor", &current, &target]).is_err()
        || !status::changes(root)?.is_empty()
    {
        return skip;
    }
    maintenance::protect_files(root, "pull", &target)?;
    if query(root, &["branch", "--show-current"])? != name || revision(root, "HEAD")? != current {
        return skip;
    }
    query(
        root,
        &["merge", "--ff-only", "--no-overwrite-ignore", &target],
    )?;
    Ok(json!({"head":target}))
}

fn restore_commit(root: &Path, args: &Value) -> Result<Value> {
    let head = revision(root, "HEAD")?;
    let target = revision(root, field(args, "rev")?)?;
    if head != field(args, "head")?
        || query(root, &["branch", "--show-current"])? != field(args, "branch")?
    {
        return Err("The branch changed. Refresh and retry.".into());
    }
    if status::operation(root)?.is_some() || !status::changes(root)?.is_empty() {
        return Err(
            "Commit or stash your changes and finish pending Git operations before restoring."
                .into(),
        );
    }
    query(root, &["merge-base", "--is-ancestor", &target, &head])
        .map_err(|_| "This commit is not in this branch's history.")?;
    if query(root, &["diff", "--name-only", &head, &target, "--"])?.is_empty() {
        return Err("This workspace already matches that version.".into());
    }
    maintenance::protect_files(root, "restoreCommit", &target)?;
    query(root, &["update-index", "--refresh"])?;
    query(root, &["read-tree", "-m", "-u", &head, &target])?;
    query(
        root,
        &["commit", "-m", &format!("Restore {}", &target[..8])],
    )
    .map_err(|e| format!("Restored files are staged but could not be committed. {e}"))?;
    Ok(json!({"head":revision(root, "HEAD")?}))
}

fn merge_preview(root: &Path, rev: &str) -> Result<Value> {
    let target = revision(root, rev)?;
    let (code, raw) = capture(
        git(root).args([
            "merge-tree",
            "--write-tree",
            "--name-only",
            "-z",
            "HEAD",
            &target,
        ]),
        &[0, 1],
    )?;
    let contents = utf8(raw)?;
    let mut fields = contents.split('\0');
    let tree = fields.next().ok_or("Missing merge preview")?;
    let conflicts: Vec<_> = if code == 1 {
        fields.take_while(|s| !s.is_empty()).collect()
    } else {
        vec![]
    };
    let names = query(root, &["diff", "--name-only", "-z", "HEAD", tree, "--"])?;
    let summary = query(root, &["diff", "--stat", "HEAD", tree, "--"])?;
    Ok(
        json!({"text":summary,"conflicts":conflicts,"paths":names.split_terminator('\0').collect::<Vec<_>>()}),
    )
}

fn resolve(root: &Path, args: &Value) -> Result<String> {
    let path = rel(field(args, "path")?)?;
    if query(root, &["ls-files", "-u", "-z", "--", path])?.is_empty() {
        return Err("This file is not conflicted".into());
    }
    match field(args, "side")? {
        "manual" => {}
        side @ ("ours" | "theirs") => {
            let stage = if side == "ours" { ":2" } else { ":3" };
            if query(root, &["rev-parse", "--verify", &format!("{stage}:{path}")]).is_err() {
                return query(root, &["rm", "--", path]);
            }
            query(root, &["checkout", &format!("--{side}"), "--", path])?;
        }
        _ => return Err("Use ours, theirs or manual".into()),
    }
    query(root, &["add", "--", path])
}

fn pull_request(root: &Path, op: &str, args: &Value) -> Result<Value> {
    let gh = crate::agents::process::executable("gh").ok_or("GitHub CLI is not installed. Continue on GitHub, or install GitHub CLI and run gh auth login.")?;
    let mut cmd = command(gh.to_str().ok_or("Invalid GitHub CLI path")?, root);
    if let Some(remote) = args["remote"].as_str() {
        if let Some(slug) = github::project(root, remote)?.as_str() {
            cmd.env("GH_REPO", format!("github.com/{slug}"));
        }
    }
    cmd.arg("pr");
    match op {
        "prList" => {
            cmd.args([
                "list",
                "--json",
                "number,title,url,headRefName,baseRefName,state,isDraft,isCrossRepository,headRefOid,mergeable,mergeStateStatus",
            ]);
            if args["overview"] == true {
                cmd.args(["--state", "all", "--limit", "100"]);
            }
            if let Some(head) = args["branch"].as_str() {
                cmd.arg("--head").arg(head);
            }
            return serde_json::from_slice(&bytes(&mut cmd)?).map_err(|e| e.to_string());
        }
        "createPr" => {
            cmd.args([
                "create",
                "--title",
                field(args, "title")?,
                "--body",
                args["body"].as_str().unwrap_or(""),
            ]);
            if let Some(head) = args["branch"].as_str() {
                branch(root, head)?;
                let owner = args["headOwner"].as_str().unwrap_or("");
                if !owner
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'-')
                {
                    return Err("Invalid GitHub owner".into());
                }
                let source = if owner.is_empty() {
                    head.to_owned()
                } else {
                    format!("{owner}:{head}")
                };
                cmd.args(["--head", &source]);
            }
            if let Some(base) = args["base"].as_str() {
                branch(root, base)?;
                cmd.args(["--base", base]);
            }
        }
        _ => {
            let id = args["id"]
                .as_u64()
                .or_else(|| args["id"].as_str()?.parse().ok())
                .filter(|n| *n > 0)
                .ok_or("Supply a pull request number")?;
            cmd.args(["merge", &id.to_string(), "--merge"]);
        }
    }
    Ok(json!({"text":text(&mut cmd)?}))
}

pub fn run(root: &Path, op: &str, args: Value) -> Result<Value> {
    if op == "cancelUsage" {
        return storage::cancel(field(&args, "id")?);
    }
    match op {
        "init" => {
            std::fs::create_dir_all(root).map_err(err)?;
            query(root, &["init", "-b", "main"])?;
        }
        "clone" => {
            download::start(root, field(&args, "url")?, "local", |_, _| {})?;
        }
        "cancelClone" => return Ok(download::cancel(field(&args, "id")?)),
        "cloneFolder" => {
            let name = field(&args, "name")?;
            return Ok(json!(std::env::home_dir()
                .and_then(|dir| download::suggest(&dir, name))
                .and_then(|dir| dir
                    .to_str()
                    .map(|p| p.replace(std::path::MAIN_SEPARATOR, "/")))));
        }
        "remoteUrl" => return inspect::addresses(root),
        "cloneSpace" => return download::available(root),
        _ => {}
    }
    let top = PathBuf::from(query(root, &["rev-parse", "--show-toplevel"])?);
    if top.canonicalize().map_err(err)? != root.canonicalize().map_err(err)? && op != "open" {
        return Err("Choose the repository root".into());
    }
    let root = top.as_path();
    let value = match op {
        "sharedTools" => return tools::shared(root, &args),
        "checkState" => return checks::state(root),
        "init" | "clone" | "status" | "open" => return status::info(root),
        "history" => return status::history(root, &args),
        "tracked" => {
            return Ok(json!(query(
                root,
                &["ls-tree", "-r", "--name-only", "-z", "HEAD"]
            )?
            .split_terminator('\0')
            .collect::<Vec<_>>()))
        }
        "files" => {
            return Ok(json!(query(
                root,
                &[
                    "ls-files",
                    "--cached",
                    "--others",
                    "--exclude-standard",
                    "--deduplicate",
                    "-z"
                ]
            )?
            .split_terminator('\0')
            .collect::<Vec<_>>()))
        }
        "file" => return file(root, &args),
        "changedPaths" => return changed_paths(root, &args),
        "diff" => return diff(root, &args),
        "branch" | "worktree" => return create_named(root, op, args),
        "sharedRevision" | "advanceShared" => return shared::run(root, op, &args),
        "runnerSnapshot" | "runnerApply" => return runner::run(root, op, &args),
        "workspaceUsage" => return storage::usage(root, args["id"].as_str()),
        "recycleCache" => return storage::recycle(root, &args),
        "suspendWorkspace" | "resumeWorkspace" | "checkWorkspace" | "removeWorkspace"
        | "pruneWorkspace" | "switchBranch" | "deleteBranch" => maintenance::run(root, op, &args)?,
        "commitTurn" => {
            return maintenance::with_agent(root, || {
                if query(root, &["branch", "--show-current"])? != field(&args, "branch")?
                    || args["head"] != revision(root, "HEAD").unwrap_or_default()
                    || status::operation(root)?.is_some()
                    || status::changes(root)?.iter().any(|c| c["conflict"] == true)
                {
                    return Err(
                        "The branch changed or has conflicts. Review the files first.".into(),
                    );
                }
                commit(root, &args)?;
                Ok(json!({"head":revision(root,"HEAD")?}))
            })
        }
        "restoreCommit" => return maintenance::with_agent(root, || restore_commit(root, &args)),
        "commit" => {
            let text = commit(root, &args)?;
            return Ok(json!({"text":text,"head":revision(root,"HEAD")?}));
        }
        "updateMain" => return maintenance::with_agent(root, || update_main(root, &args)),
        "autoFetch" => {
            let remote = field(&args, "remote")?;
            if !query(root, &["remote"])?.lines().any(|r| r == remote) {
                return Err("Unknown remote".into());
            }
            let mut cmd = git(root);
            cmd.env("GCM_INTERACTIVE", "never");
            if std::env::var_os("GIT_SSH_COMMAND").is_none()
                && std::env::var_os("GIT_SSH").is_none()
                && query(root, &["config", "--get", "core.sshCommand"]).is_err()
            {
                cmd.env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes");
            }
            text(cmd.args([
                "fetch",
                "--quiet",
                "--no-tags",
                "--no-recurse-submodules",
                "--no-write-fetch-head",
                "--",
                remote,
                &format!("+refs/heads/*:refs/remotes/{remote}/*"),
            ]))?
        }
        "fetch" => query(root, &["fetch", "--prune"])?,
        "pull" => {
            query(root, &["fetch"])?;
            let rev = revision(root, "@{upstream}")?;
            maintenance::protect_files(root, op, &rev)?;
            query(root, &["merge", "--ff-only", "--no-overwrite-ignore", &rev])?
        }
        "push" => {
            let name = query(root, &["symbolic-ref", "--short", "HEAD"])?;
            branch(root, &name)?;
            let remote = status::remote(root, &name)?;
            if remote.is_empty() {
                return Err("No push remote configured".into());
            }
            query(
                root,
                &[
                    "push",
                    "--set-upstream",
                    "--",
                    &remote,
                    &format!("refs/heads/{name}:refs/heads/{name}"),
                ],
            )?
        }
        "mergePreview" => return merge_preview(root, field(&args, "rev")?),
        "merge" | "rebase" | "cherryPick" => {
            let rev = revision(root, field(&args, "rev")?)?;
            maintenance::protect_files(root, op, &rev)?;
            match op {
                "merge" => query(root, &["merge", "--no-overwrite-ignore", &rev])?,
                "cherryPick" => query(root, &["cherry-pick", &rev])?,
                _ => query(root, &["rebase", &rev])?,
            }
        }
        "resolve" => resolve(root, &args)?,
        "abort" | "continue" => {
            let mode = status::operation(root)?.ok_or("No interrupted operation")?;
            query(root, &[mode, &format!("--{op}")])?
        }
        "stash" => query(
            root,
            &[
                "stash",
                "push",
                "-u",
                "-m",
                args["message"].as_str().unwrap_or("Shed"),
            ],
        )?,
        "stashApply" => {
            let rev = revision(root, field(&args, "id")?)?;
            maintenance::protect_files(root, op, &rev)?;
            query(root, &["stash", "apply", &rev])?
        }
        "lfsPull" => query(root, &["lfs", "pull"])?,
        "lfsTrack" => {
            let pattern = rel(field(&args, "pattern")?)?;
            if pattern.starts_with('-') || pattern.contains(['\r', '\n']) {
                return Err("Invalid LFS pattern".into());
            }
            query(root, &["lfs", "track", pattern])?
        }
        "github" => return github::project(root, field(&args, "remote")?),
        "prDraft" => return github::draft(root, &args),
        "prList" | "createPr" | "mergePr" => return pull_request(root, op, &args),
        "checkpoint" => {
            return checkpoint::create(
                root,
                args["message"].as_str().unwrap_or("Before agent changes"),
            )
        }
        "restore" => return checkpoint::restore(root, &args),
        _ => return Err(format!("Unknown repository action: {op}")),
    };
    Ok(json!({"text":value}))
}
