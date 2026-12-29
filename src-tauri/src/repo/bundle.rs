use super::*;
use flate2::bufread::ZlibDecoder;
use sha2::{Digest, Sha256};
use std::fs;

const PACKED: usize = 16 * 1024 * 1024;
const EXPANDED: usize = 48 * 1024 * 1024;
const OBJECTS: usize = 4096;
const INVALID: &str = "The project copy is invalid or damaged. Ask the owner to publish it again.";
const LARGE: &str = "This history exceeds the copy limits (16 MiB packed, 48 MiB expanded or 4096 Git objects). Use a Git remote instead.";
const TARGET: &str =
    "Choose a new folder name in an existing local directory. Existing folders are never replaced.";
const SOURCE: &str = "Open the primary checkout on main or master with at least one commit and a complete Git history.";

fn isolated(root: &Path) -> Command {
    let mut cmd = git(root);
    for (name, _) in std::env::vars_os() {
        if name
            .to_string_lossy()
            .to_ascii_uppercase()
            .starts_with("GIT_")
        {
            cmd.env_remove(name);
        }
    }
    let null = if cfg!(windows) { "NUL" } else { "/dev/null" };
    cmd.arg("-c")
        .arg(format!(
            "safe.directory={}",
            root.to_string_lossy().replace('\\', "/")
        ))
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", null)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_ALLOW_PROTOCOL", "")
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_ATTR_NOSYSTEM", "1")
        .env("GIT_NO_REPLACE_OBJECTS", "1")
        .args([
            "-c",
            &format!("core.hooksPath={null}"),
            "-c",
            "core.fsmonitor=false",
            "-c",
            "gc.auto=0",
            "-c",
            "maintenance.auto=false",
            "-c",
            "core.protectHFS=true",
            "-c",
            "core.protectNTFS=true",
            "-c",
            "core.autocrlf=false",
            "-c",
            "core.symlinks=false",
        ]);
    cmd
}

fn limited(cmd: &mut Command, limit: usize) -> Result<Vec<u8>> {
    let mut child = cmd.stderr(Stdio::null()).spawn().map_err(err)?;
    let mut data = Vec::new();
    let result = child
        .stdout
        .take()
        .unwrap()
        .take(limit as u64 + 1)
        .read_to_end(&mut data);
    if result.is_err() || data.len() > limit {
        let _ = child.kill();
    }
    let status = child.wait().map_err(err)?;
    result.map_err(err)?;
    if data.len() > limit {
        return Err(LARGE.into());
    }
    if !status.success() {
        return Err(INVALID.into());
    }
    Ok(data)
}

fn header(branch: &str, head: &str) -> Result<String> {
    if !matches!(branch, "main" | "master")
        || head.len() != 40
        || !head.bytes().all(|c| c.is_ascii_hexdigit())
    {
        return Err(SOURCE.into());
    }
    Ok(format!("# v2 git bundle\n{head} refs/heads/{branch}\n\n"))
}

fn blocked(root: &Path, head: &str, kind: &str, id: &str, reason: &str) -> String {
    if id.len() != 40 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return reason.into();
    }
    let mut label = format!("{kind} {}", &id[..10]);
    if kind == "blob" {
        if let Ok(rows) = limited(
            isolated(root).args(["rev-list", "--objects", head, "--"]),
            1024 * 1024,
        ) {
            let names = String::from_utf8_lossy(&rows);
            if let Some(name) = names
                .lines()
                .find_map(|line| line.strip_prefix(id)?.strip_prefix(' ')?.rsplit('/').next())
            {
                if name.len() <= 32
                    && name
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
                    && !["sk-", "ghp_", "akia", "shed_", "token"]
                        .iter()
                        .any(|p| name.to_ascii_lowercase().contains(p))
                {
                    label = format!("{name}, {label}");
                }
            }
        }
    }
    format!(
        "Cannot publish: {reason} ({label}). Check the full history locally. No files were sent."
    )
}

fn scan_tree(mut data: &[u8], owner: Option<(&Path, &str)>) -> Result<()> {
    while !data.is_empty() {
        let end = data.iter().position(|b| *b == 0).ok_or(INVALID)?;
        let line = std::str::from_utf8(&data[..end]).map_err(|_| INVALID)?;
        let (mode, base) = line.split_once(' ').ok_or(INVALID)?;
        if data.len() < end + 21 {
            return Err(INVALID.into());
        }
        if !matches!(mode, "40000" | "100644" | "100755") {
            return Err(
                "This project contains symbolic links or submodules. Use a Git remote.".into(),
            );
        }
        let name = base.to_lowercase();
        if name.is_empty()
            || name.ends_with(['.', ' '])
            || name.contains(['\\', '/', ':'])
            || name.chars().any(|c| c.is_control())
            || matches!(name.as_str(), ".git" | ".gitmodules" | ".lfsconfig")
            || name.starts_with("git~")
        {
            return Err(
                "Unsupported project file name or Git configuration. Use a Git remote instead."
                    .into(),
            );
        }
        if let Some((root, head)) = owner {
            if matches!(
                name.as_str(),
                ".ssh"
                    | ".aws"
                    | ".npmrc"
                    | ".pypirc"
                    | ".netrc"
                    | ".gitconfig"
                    | ".git-credentials"
                    | ".env"
                    | ".envrc"
                    | "auth.json"
                    | "credentials"
                    | "credentials.json"
                    | "id_rsa"
                    | "id_ed25519"
                    | "secrets.json"
                    | "secrets.toml"
                    | "secrets.yaml"
                    | "secrets.yml"
            ) || (name.starts_with(".env.") && name != ".env.example")
                || [".pem", ".key", ".pfx", ".p12", ".keystore", ".jks", ".kdbx"]
                    .iter()
                    .any(|ext| name.ends_with(ext))
            {
                return Err(blocked(
                    root,
                    head,
                    if mode == "40000" { "tree" } else { "blob" },
                    &hex::encode(&data[end + 1..end + 21]),
                    "private file",
                ));
            }
        }
        data = data.get(end + 21..).ok_or(INVALID)?;
    }
    Ok(())
}

fn inspect(pack: &[u8], owner: Option<(&Path, &str)>) -> Result<(usize, usize)> {
    if pack.len() < 32 || &pack[..8] != b"PACK\0\0\0\x02" {
        return Err(INVALID.into());
    }
    let count = u32::from_be_bytes(pack[8..12].try_into().unwrap()) as usize;
    if !(1..=OBJECTS).contains(&count) {
        return Err(LARGE.into());
    }
    let secret = regex::bytes::Regex::new(concat!(
        r"(?i)(-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|https?://[^/\s@]{1,256}@|",
        r"gh[pousr]_[a-z0-9]{30,}|github_pat_[a-z0-9_]{40,}|",
        r"sk-[a-z0-9_-]{30,}|AKIA[A-Z0-9]{16}|shed_[a-z0-9_-]{40,}|",
        r"-----END [A-Z0-9 ]*PRIVATE KEY-----)",
    ))
    .unwrap();
    let path = regex::bytes::Regex::new(
        r"(?i)(?:^|[^a-z0-9_])[a-z]:[\\/][^\\/\s]|/(users|home)/[a-z0-9._-]+/",
    )
    .unwrap();
    let assignment=regex::bytes::Regex::new(r#"(?i)(?:api[_-]?key|secret[_-]?key|(?:access[_-]?)?token|secret|password)["']?\s*[=:]\s*([^\s,;]{8,})"#).unwrap();
    let mut data = &pack[12..];
    let mut total = 0;
    let mut commits = 0;
    for _ in 0..count {
        let mut byte = *data.first().ok_or(INVALID)?;
        let kind = (byte >> 4) & 7;
        if !(1..=3).contains(&kind) {
            return Err(INVALID.into());
        }
        let mut size = (byte & 15) as usize;
        let mut shift = 4;
        data = &data[1..];
        while byte & 128 != 0 {
            if shift > 25 {
                return Err(LARGE.into());
            }
            byte = *data.first().ok_or(INVALID)?;
            data = &data[1..];
            size |= ((byte & 127) as usize) << shift;
            shift += 7;
        }
        if size > EXPANDED - total {
            return Err(LARGE.into());
        }
        total += size;
        let mut stream = ZlibDecoder::new(data);
        let mut object = Vec::new();
        stream
            .by_ref()
            .take(size as u64 + 1)
            .read_to_end(&mut object)
            .map_err(|_| INVALID)?;
        if object.len() != size || stream.total_in() == 0 {
            return Err(INVALID.into());
        }
        data = data.get(stream.total_in() as usize..).ok_or(INVALID)?;
        if kind == 1 {
            commits += 1;
        }
        if kind == 2 {
            scan_tree(&object, owner)?;
        } else if object.starts_with(b"version https://git-lfs.")
            || object.starts_with(b"version https://hawser.")
        {
            return Err(
                "Git LFS content needs a Git remote with LFS or a trusted copy from the owner."
                    .into(),
            );
        } else if let Some((root, head)) = owner {
            let kind = if kind == 1 { "commit" } else { "blob" };
            let reject = |reason| {
                let id = pipe_bytes(
                    isolated(root).args(["hash-object", "--no-filters", "-t", kind, "--stdin"]),
                    &object,
                )
                .unwrap_or_default();
                blocked(root, head, kind, &id, reason)
            };
            if secret.is_match(&object) {
                return Err(reject("possible token or private key"));
            }
            if !object.contains(&0) && std::str::from_utf8(&object).is_ok() {
                if path.is_match(&object) {
                    return Err(reject("private local path"));
                }
                if assignment.captures_iter(&object).any(|fields| {
                    ![
                        b"req.body.".as_slice(),
                        b"process.env.",
                        b"import.meta.env.",
                        b"params.",
                        b"request.body.",
                    ]
                    .iter()
                    .any(|prefix| fields[1].starts_with(prefix))
                }) {
                    return Err(reject("possible private credential"));
                }
            }
        }
    }
    if data.len() != 20 || commits == 0 {
        return Err(INVALID.into());
    }
    Ok((count, commits))
}

fn ids(root: &Path, head: &str) -> Result<Vec<u8>> {
    let list = limited(
        isolated(root).args(["rev-list", "--objects", "--no-object-names", head, "--"]),
        OBJECTS * 41,
    )?;
    let (rows, rest) = list.as_chunks::<41>();
    if !rest.is_empty()
        || !rows
            .iter()
            .all(|row| row[40] == b'\n' && row[..40].iter().all(|b| b.is_ascii_hexdigit()))
    {
        return Err(INVALID.into());
    }
    Ok(list)
}

fn checkout_count(root: &Path, head: &str) -> Result<usize> {
    let files = limited(
        isolated(root).args(["ls-tree", "-r", "-l", "-z", head, "--"]),
        1024 * 1024,
    )?;
    let mut total = 0;
    let mut count = 0;
    let mut paths = std::collections::HashSet::new();
    let mut attributes = false;
    for row in files.split(|b| *b == 0).filter(|line| !line.is_empty()) {
        let (info, path) = std::str::from_utf8(row)
            .map_err(|_| INVALID)?
            .split_once('\t')
            .ok_or(INVALID)?;
        let size = info
            .split_ascii_whitespace()
            .last()
            .ok_or(INVALID)?
            .parse::<usize>()
            .map_err(|_| INVALID)?;
        if !paths.insert(path.to_lowercase()) {
            return Err("Case-sensitive file names conflict. Use a Git remote.".into());
        }
        attributes |= path
            .rsplit('/')
            .next()
            .is_some_and(|p| p.eq_ignore_ascii_case(".gitattributes"));
        count += 1;
        if size > EXPANDED - total
            || count > OBJECTS
            || path.len() > 1024
            || path.split('/').count() > 64
        {
            return Err(LARGE.into());
        }
        total += size;
    }
    if attributes {
        let (status, _) = capture(
            isolated(root).args([
                "grep",
                "-q",
                "-a",
                "-i",
                "-E",
                "--no-textconv",
                "-e",
                "(filter|working-tree-encoding)[[:space:]]*=",
                head,
                "--",
                ":(icase,glob)**/.gitattributes",
            ]),
            &[0, 1],
        )
        .map_err(|_| INVALID)?;
        if status == 0 {
            return Err("File filters and custom encodings need a Git remote. Download a trusted checkout instead.".into());
        }
    }
    Ok(count)
}

pub(super) fn prepare(root: &Path, op: &str, args: &Value) -> Result<Value> {
    let info = text(isolated(root).args([
        "rev-parse",
        "--is-shallow-repository",
        "--git-dir",
        "--git-common-dir",
        "--abbrev-ref",
        "HEAD",
    ]))
    .map_err(|_| SOURCE)?;
    let mut lines = info.lines();
    if lines.next() != Some("false")
        || lines.next() != Some(".git")
        || lines.next() != Some(".git")
        || root.join(".git/info/grafts").exists()
    {
        return Err(SOURCE.into());
    }
    let branch = lines.next().ok_or(SOURCE)?;
    let head = text(isolated(root).args(["rev-parse", "--verify", "HEAD^{commit}"]))
        .map_err(|_| SOURCE)?;
    let mut data = header(branch, &head)?.into_bytes();
    let list = ids(root, &head)?;
    let sizes = pipe_bytes(
        isolated(root).args(["cat-file", "--batch-check=%(objectsize)"]),
        &list,
    )
    .map_err(|_| SOURCE)?;
    let mut total = 0;
    for row in sizes.lines() {
        let size = row.parse::<usize>().map_err(|_| SOURCE)?;
        if size > EXPANDED - total {
            return Err(LARGE.into());
        }
        total += size;
    }
    let mut input = tempfile::tempfile().map_err(err)?;
    input.write_all(&list).map_err(err)?;
    input.rewind().map_err(err)?;
    let pack = limited(
        isolated(root)
            .args([
                "pack-objects",
                "--stdout",
                "--no-reuse-delta",
                "--no-reuse-object",
                "--window=0",
                "--depth=0",
                "--threads=1",
                "--compression=1",
            ])
            .stdin(input),
        PACKED - data.len(),
    )?;
    let (objects, commits) = inspect(&pack, Some((root, &head)))?;
    if objects != list.len() / 41 {
        return Err(INVALID.into());
    }
    let files = checkout_count(root, &head)?;
    data.extend(pack);
    let sha = hex::encode(Sha256::digest(&data));
    let mut preview = json!({"branch":branch,"head":head,"sha":sha,"size":data.len(),"commits":commits,"files":files});
    if op == "bundleExport" {
        if args["sha"] != sha {
            return Err("The branch changed. Review the project copy again.".into());
        }
        preview["data"] = json!(STANDARD.encode(data));
    }
    Ok(preview)
}

pub(super) fn install(target: &Path, args: &Value) -> Result<Value> {
    if !target.is_absolute() || target.symlink_metadata().is_ok() || target.file_name().is_none() {
        return Err(TARGET.into());
    }
    let parent = target.parent().filter(|p| p.is_dir()).ok_or(TARGET)?;
    let protected = |path: &Path| {
        path.components().any(|part| {
            part == Component::ParentDir || part.as_os_str().eq_ignore_ascii_case(".git")
        })
    };
    if protected(target) || protected(&parent.canonicalize().map_err(|_| TARGET)?) {
        return Err(TARGET.into());
    }
    #[cfg(windows)]
    if !matches!(target.components().next(),Some(Component::Prefix(p)) if matches!(p.kind(),std::path::Prefix::Disk(_)))
    {
        return Err(TARGET.into());
    }
    let branch = field(args, "branch")?;
    let head = field(args, "head")?;
    let prefix = header(branch, head)?;
    let input = field(args, "data")?;
    if input.len() > PACKED.div_ceil(3) * 4 {
        return Err(LARGE.into());
    }
    let bytes = STANDARD.decode(input).map_err(|_| INVALID)?;
    if bytes.len() > PACKED || hex::encode(Sha256::digest(&bytes)) != field(args, "sha")? {
        return Err(INVALID.into());
    }
    let pack = bytes.strip_prefix(prefix.as_bytes()).ok_or(INVALID)?;
    let (count, _) = inspect(pack, None)?;
    let temp = tempfile::Builder::new()
        .prefix(".shed-import-")
        .tempdir_in(parent)
        .map_err(err)?;
    let root = temp.path();
    text(isolated(root).args([
        "init",
        "--quiet",
        "--template=",
        "--object-format=sha1",
        "-b",
        branch,
    ]))
    .map_err(|_| TARGET)?;
    pipe_bytes(
        isolated(root).args(["index-pack", "--stdin", "--strict"]),
        pack,
    )
    .map_err(|_| INVALID)?;
    text(isolated(root).args(["update-ref", &format!("refs/heads/{branch}"), head]))
        .map_err(|_| INVALID)?;
    text(isolated(root).args(["fsck", "--strict", "--no-reflogs", "--no-dangling"]))
        .map_err(|_| INVALID)?;
    if ids(root, head)?.len() != count * 41 {
        return Err(INVALID.into());
    }
    checkout_count(root, head)?;
    text(isolated(root).args(["reset", "--hard", "--quiet", "HEAD"]))
        .map_err(|_| "Cannot check out these files. Choose a shorter path or use a Git remote.")?;
    if target.symlink_metadata().is_ok() {
        return Err(TARGET.into());
    }
    #[cfg(unix)]
    fs::create_dir(target).map_err(|_| TARGET)?;
    if fs::rename(root, target).is_err() {
        #[cfg(unix)]
        let _ = fs::remove_dir(target);
        return Err("Cannot finish saving this checkout. Check folder permissions or file locks and try a new name.".into());
    }
    let _ = temp.keep();
    Ok(json!({"head":head,"branch":branch}))
}

#[test]
fn bundle_limits_are_checked_before_import() {
    let mut pack = b"PACK\0\0\0\x02\0\0\0\x01".to_vec();
    pack.extend([0xff; 20]);
    assert!(inspect(&pack, None).is_err());
    pack[12] = 0x70;
    assert!(inspect(&pack, None).is_err());
    pack[12] = 0x90;
    assert_eq!(inspect(&pack, None).unwrap_err(), LARGE);
    for row in [
        "120000 link",
        "160000 project",
        "40000 .GiT",
        "100644 file:key",
    ] {
        let mut tree = row.as_bytes().to_vec();
        tree.extend([0; 21]);
        assert!(scan_tree(&tree, None).is_err());
    }
}
