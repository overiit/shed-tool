use super::*;
use std::{collections::HashSet, fs};

use std::sync::{LazyLock, Mutex};

static SCANS: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Default::default);

pub(super) fn cancel(id: &str) -> Result<Value> {
    SCANS.lock().map_err(|_| "Scan unavailable")?.remove(id);
    Ok(Value::Null)
}

fn linked(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    meta.is_symlink()
}

fn generated(path: &str) -> bool {
    [
        ".godot/imported",
        ".godot/shader_cache",
        "node_modules/.cache",
        ".vite",
        ".next/cache",
        "__pycache__",
        ".pytest_cache",
    ]
    .iter()
    .any(|key| path == *key || path.strip_suffix(key).is_some_and(|s| s.ends_with('/')))
}

fn safe_cache(root: &Path, path: &str) -> Result<PathBuf> {
    let path = rel(path)?;
    if !generated(path) {
        return Err("Unknown cache folder".into());
    }
    let mut target = root.to_owned();
    for component in path.split('/') {
        target.push(component);
        let meta = target.symlink_metadata().map_err(err)?;
        if linked(&meta) || !meta.is_dir() || target.join(".git").exists() {
            return Err("Cannot recycle a link or nested repository".into());
        }
    }
    query(root, &["check-ignore", "-q", "--", path]).map_err(|_| "Cache is not ignored by Git")?;
    if !query(
        root,
        &[
            "ls-files",
            "--cached",
            "--others",
            "--exclude-standard",
            "-z",
            "--",
            path,
        ],
    )?
    .is_empty()
    {
        return Err("Cache contains tracked or non-ignored files".into());
    }
    Ok(target)
}

#[derive(Default, serde::Serialize)]
struct Usage {
    total: u64,
    dependencies: u64,
    builds: u64,
    skipped: u64,
    caches: Vec<Value>,
    #[serde(skip)]
    protected: HashSet<String>,
    #[serde(skip)]
    scan: Option<String>,
}

fn measure(root: &Path, dir: &Path, usage: &mut Usage, inside_cache: bool) -> Result<u64> {
    if let Some(id) = &usage.scan {
        if !SCANS.lock().map_err(|_| "Scan unavailable")?.contains(id) {
            return Err("Scan cancelled".into());
        }
    }
    let mut total = 0;
    for entry in fs::read_dir(dir).map_err(err)? {
        let entry = entry.map_err(err)?;
        let name = entry.file_name();
        if name == ".git" {
            if inside_cache {
                return Err("Nested repository in cache".into());
            }
            continue;
        }
        let path = entry.path();
        let kind = entry.file_type().map_err(err)?;
        if kind.is_symlink() || (kind.is_dir() && linked(&entry.metadata().map_err(err)?)) {
            if inside_cache {
                return Err("Linked files inside cache".into());
            }
            usage.skipped += 1;
            continue;
        }
        if kind.is_dir() {
            let relative = path
                .strip_prefix(root)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/");
            let cache =
                !inside_cache && generated(&relative) && !usage.protected.contains(&relative);
            let size = match measure(root, &path, usage, inside_cache || cache) {
                Ok(n) => n,
                Err(ref e) if !inside_cache && e != "Scan cancelled" => {
                    usage.skipped += 1;
                    continue;
                }
                Err(e) => return Err(e),
            };
            if cache {
                usage.caches.push(json!({"path":relative,"size":size}));
            }
            total += size;
        } else if kind.is_file() {
            let size = entry.metadata().map_err(err)?.len();
            if !inside_cache {
                let mut parts = dir.strip_prefix(root).unwrap().iter();
                if let Some(part) = parts.find(|s| {
                    [
                        "node_modules",
                        "vendor",
                        ".venv",
                        "target",
                        "dist",
                        "build",
                        "out",
                        "bin",
                    ]
                    .iter()
                    .any(|name| *s == *name)
                }) {
                    if part == "node_modules" || part == "vendor" || part == ".venv" {
                        usage.dependencies += size;
                    } else {
                        usage.builds += size;
                    }
                }
            }
            total += size;
        }
    }
    Ok(total)
}

pub(super) fn usage(root: &Path, id: Option<&str>) -> Result<Value> {
    if let Some(id) = id {
        SCANS
            .lock()
            .map_err(|_| "Scan unavailable")?
            .insert(id.to_owned());
    }
    let result = scan(root, id);
    if let Some(id) = id {
        cancel(id)?;
    }
    result
}

fn scan(root: &Path, id: Option<&str>) -> Result<Value> {
    let mut usage = Usage {
        scan: id.map(str::to_owned),
        ..Default::default()
    };
    let protected = query(
        root,
        &[
            "ls-files",
            "--cached",
            "--others",
            "--exclude-standard",
            "-z",
        ],
    )?;
    for line in protected.split_terminator('\0') {
        for (i, _) in line.match_indices('/') {
            if generated(&line[..i]) {
                usage.protected.insert(line[..i].into());
            }
        }
    }
    usage.total = measure(root, root, &mut usage, false)?;
    if !usage.caches.is_empty() {
        let mut input = tempfile::tempfile().map_err(err)?;
        for cache in &usage.caches {
            input
                .write_all(field(cache, "path")?.as_bytes())
                .map_err(err)?;
            input.write_all(&[0]).map_err(err)?;
        }
        input.rewind().map_err(err)?;
        let ignored = utf8(
            capture(
                git(root)
                    .args(["check-ignore", "--stdin", "-z"])
                    .stdin(input),
                &[0, 1],
            )?
            .1,
        )?;
        let paths = ignored.split_terminator('\0').collect::<HashSet<_>>();
        usage
            .caches
            .retain(|c| paths.contains(c["path"].as_str().unwrap_or("")));
        usage
            .caches
            .sort_by_key(|c| std::cmp::Reverse(c["size"].as_u64()));
    }
    Ok(json!(usage))
}

pub(super) fn recycle(root: &Path, args: &Value) -> Result<Value> {
    if args["confirmed"] != true {
        return Err("Confirm cache cleanup first".into());
    }
    maintenance::with_agent(root, || {
        let path = field(args, "path")?;
        let target = safe_cache(root, path)?;
        let size = measure(root, &target, &mut Usage::default(), true)?;
        if args["size"] != size {
            return Err("Cache changed. Scan again first.".into());
        }
        trash2::delete(safe_cache(root, path)?).map_err(|e| e.to_string())?;
        Ok(json!({"size":size}))
    })
}
