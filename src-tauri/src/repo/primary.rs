use super::*;
use sha2::{Digest, Sha256};
use std::fs;
use tempfile::TempDir;

fn local(root: &Path) -> Command {
    let mut cmd = git(root);
    cmd.env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_NO_REPLACE_OBJECTS", "1")
        .arg("-c")
        .arg("core.fsmonitor=false");
    cmd
}

fn tip(main: &Path, reference: &str) -> Result<Value> {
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
    let tree = text(local(main).args(["ls-tree", "-r", "-z", "--name-only", sha]))?;
    let godot = tree.split('\0').find_map(|p| {
        if p == "project.godot" {
            Some(".")
        } else {
            p.strip_suffix("/project.godot")
        }
    });
    Ok(json!({"sha":sha,"date":fields.next(),"title":fields.next(),"godot":godot}))
}

pub(super) fn info(root: &Path, args: &Value, fetch: bool) -> Result<Value> {
    let main = main_checkout(root)?;
    let name = field(args, "branch")?;
    branch(&main, name)?;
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
    let current = tip(&main, &reference).map_err(|_| {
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
        bytes(&mut cmd).map_err(|_| {
            "Could not check for updates. Check your connection and Git access, or use the local version."
        })?;
    }
    let tracking = upstream.map(|(_, _, dest)| dest);
    let remote = tracking.and_then(|dest| tip(&main, dest).ok());
    if fetch && remote.is_none() {
        return Err("Could not read the downloaded version. Check your Git connection.".into());
    }
    Ok(json!({"local":current,"tracking":tracking,"remote":remote}))
}

#[allow(dead_code)]
pub(crate) fn prepare(root: &Path, options: &Value) -> Result<TempDir> {
    if options["approved"] != true {
        return Err("Review the launch before testing.".into());
    }
    let latest = info(root, options, false)?;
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
        if meta
            .split_whitespace()
            .last()
            .and_then(|n| n.parse::<u64>().ok())
            .is_some_and(|s| (110..=1024).contains(&s))
        {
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
            .env("GIT_ALLOW_PROTOCOL", "");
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
    bytes(&mut checkout).map_err(|_| {
        "Could not prepare this version. Check free space and download missing files."
    })?;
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
