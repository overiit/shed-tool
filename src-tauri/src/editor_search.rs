use super::{read_utf8, resolve, Result, LIMIT};
use regex::RegexBuilder;
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    hash::{DefaultHasher, Hash, Hasher},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, LazyLock, Mutex,
    },
    time::SystemTime,
};

#[derive(PartialEq, Eq, Hash, Clone, Copy)]
struct Version {
    modified: SystemTime,
    created: Option<SystemTime>,
    size: u64,
}
struct Candidate {
    path: String,
    version: Version,
    binary: bool,
    text: Option<Arc<str>>,
}
fn candidates(root: &Path, paths: &[Value], prefix: &str) -> Vec<Candidate> {
    let mut groups = BTreeMap::<&str, HashSet<&str>>::new();
    for path in paths
        .iter()
        .filter_map(Value::as_str)
        .filter(|p| p.starts_with(prefix))
    {
        let (dir, name) = path.rsplit_once('/').unwrap_or(("", path));
        if name.eq_ignore_ascii_case(".git") || name.contains(['\\', ':']) {
            continue;
        }
        groups.entry(dir).or_default().insert(name);
    }
    let mut rows = Vec::new();
    for (dir, names) in groups {
        let parent = if dir.is_empty() {
            root.to_owned()
        } else if let Ok(p) = resolve(root, dir, false) {
            p
        } else {
            continue;
        };
        let Ok(entries) = parent.read_dir() else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let Some(name) = name.to_str() else { continue };
            if !names.contains(name) {
                continue;
            }
            let Ok(info) = entry.metadata() else { continue };
            if !info.is_file() || info.is_symlink() || info.len() > LIMIT as u64 {
                continue;
            }
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if info.file_attributes() & 0x400 != 0 {
                    continue;
                }
            }
            let Ok(modified) = info.modified() else {
                continue;
            };
            let version = Version {
                modified,
                created: info.created().ok(),
                size: info.len(),
            };
            let path = if dir.is_empty() {
                name.to_owned()
            } else {
                format!("{dir}/{name}")
            };
            rows.push(Candidate {
                path,
                version,
                binary: false,
                text: None,
            });
        }
    }
    rows.sort_unstable_by(|a, b| a.path.cmp(&b.path));
    rows
}
type Cache = HashMap<String, (Version, Option<Arc<str>>)>;
#[derive(Default)]
struct Index {
    generation: AtomicU64,
    files: Mutex<Cache>,
}
static INDEXES: LazyLock<Mutex<HashMap<PathBuf, Arc<Index>>>> = LazyLock::new(Default::default);
fn workspace(root: &Path) -> Result<Arc<Index>> {
    let mut indexes = INDEXES.lock().map_err(|_| "Search unavailable")?;
    if let Some(value) = indexes.get(root) {
        return Ok(value.clone());
    }
    if indexes.len() >= 3 {
        if let Some(key) = indexes.keys().next().cloned() {
            indexes.remove(&key);
        }
    }
    let index = Arc::new(Index::default());
    indexes.insert(root.to_owned(), index.clone());
    Ok(index)
}
fn load_batch(root: &Path, rows: &mut [Candidate]) {
    let missing = rows
        .iter()
        .filter(|r| !r.binary && r.text.is_none())
        .count();
    if missing == 0 {
        return;
    }
    let threads = if missing < 32 {
        1
    } else {
        std::thread::available_parallelism()
            .map_or(2, usize::from)
            .min(8)
    };
    let width = rows.len().div_ceil(threads);
    let load = |entries: &mut [Candidate]| {
        for row in entries {
            if row.text.is_some() || row.binary {
                continue;
            }
            match read_utf8(&root.join(&row.path)) {
                Ok(Some(text)) => row.text = Some(Arc::from(text)),
                Ok(None) => row.binary = true,
                Err(_) => {}
            }
        }
    };
    if threads == 1 {
        load(rows)
    } else {
        std::thread::scope(|s| {
            for group in rows.chunks_mut(width) {
                s.spawn(move || load(group));
            }
        });
    }
}
pub(super) fn search(root: &Path, args: &Value, check: bool) -> Result<Value> {
    let query = args["query"]
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= 1024)
        .ok_or("Search for 1 to 1024 bytes.")?;
    let pattern = if args["regex"] == true {
        query.to_owned()
    } else {
        regex::escape(query)
    };
    let re = RegexBuilder::new(&pattern)
        .case_insensitive(args["sensitive"] != true)
        .size_limit(1024 * 1024)
        .build()
        .map_err(|e| e.to_string())?;
    let files;
    let paths = if let Some(paths) = args["paths"].as_array() {
        paths
    } else {
        files = crate::repo::run(root, "files", json!({}))?;
        files.as_array().ok_or("Missing index")?
    };
    let index = workspace(root)?;
    let ticket = index.generation.fetch_add(1, Ordering::Relaxed) + 1;
    let prefix = args["folder"].as_str().unwrap_or("");
    let mut rows = candidates(root, paths, prefix);
    let mut version = DefaultHasher::new();
    root.hash(&mut version);
    query.hash(&mut version);
    (args["regex"] == true, args["sensitive"] == true, prefix).hash(&mut version);
    for row in &rows {
        row.path.hash(&mut version);
        row.version.hash(&mut version);
    }
    let stamp = format!("{:x}", version.finish());
    if check && args["stamp"] == stamp {
        return Ok(json!({"unchanged":true}));
    }
    let mut cache = index.files.lock().map_err(|_| "Search unavailable")?;
    if prefix.is_empty() {
        let names = rows.iter().map(|r| r.path.as_str()).collect::<HashSet<_>>();
        cache.retain(|name, _| names.contains(name.as_str()));
    }
    let mut bytes = cache
        .values()
        .filter_map(|(_, s)| s.as_ref())
        .map(|s| s.len())
        .sum::<usize>();
    let mut hits = vec![];
    let mut skipped = paths
        .iter()
        .filter(|p| p.as_str().is_some_and(|s| s.starts_with(prefix)))
        .count()
        .saturating_sub(rows.len());
    let mut scanned = 0;
    let mut reused = 0;
    let mut limited = false;
    let mut retry = false;
    let mut start = 0;
    'files: while start < rows.len() {
        if index.generation.load(Ordering::Relaxed) != ticket {
            return Err("Search superseded".into());
        }
        let mut end = start;
        let mut budget: usize = 8 * 1024 * 1024;
        while end < rows.len() && end - start < 512 && budget > 0 {
            let row = &mut rows[end];
            match cache.get(&row.path) {
                Some((v, value)) if *v == row.version => {
                    row.text = value.clone();
                    row.binary = value.is_none();
                    reused += 1;
                }
                _ => {
                    budget = budget.saturating_sub(row.version.size as usize);
                }
            }
            end += 1;
        }
        let batch = &mut rows[start..end];
        load_batch(root, batch);
        for row in batch {
            if row.text.is_none() && !row.binary {
                retry = true;
            } else {
                let size = row.text.as_ref().map_or(0, |s| s.len());
                if cache
                    .get(&row.path)
                    .is_none_or(|(version, _)| *version != row.version)
                {
                    if let Some((_, Some(old))) = cache.remove(&row.path) {
                        bytes -= old.len();
                    }
                    if bytes + size <= 48 * 1024 * 1024 && cache.len() < 100_000 {
                        cache.insert(row.path.clone(), (row.version, row.text.clone()));
                        bytes += size;
                    }
                }
            }
            let Some(text) = row.text.take() else {
                skipped += 1;
                continue;
            };
            scanned += 1;
            if args["regex"] != true && !re.is_match(&text) {
                continue;
            }
            for (i, line) in text.lines().enumerate() {
                if let Some(hit) = re.find(line) {
                    if hits.len() >= 500 {
                        limited = true;
                        break 'files;
                    }
                    let left = line[..hit.start()]
                        .char_indices()
                        .rev()
                        .nth(59)
                        .map_or(0, |(i, _)| i);
                    let snippet: String = line[left..].chars().take(240).collect();
                    hits.push(json!({"path":row.path,"line":i+1,"text":snippet,"column":line[..hit.start()].encode_utf16().count(),"size":hit.as_str().encode_utf16().count(),"offset":line[left..hit.start()].encode_utf16().count()}));
                }
            }
        }
        start = end;
    }
    Ok(
        json!({"hits":hits,"limited":limited,"scanned":scanned,"skipped":skipped,"stamp":(!retry).then_some(stamp),"reused":reused}),
    )
}
