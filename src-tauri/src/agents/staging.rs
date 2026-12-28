use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;
use serde_json::Value;
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime};
use tempfile::NamedTempFile;

const CHUNK: usize = 256 * 1024;
const MAX_FILE: u64 = 128 * 1024 * 1024;
const MAX_BYTES: u64 = 4 * MAX_FILE;
const MAX_FILES: usize = 256;

static CACHE: LazyLock<Mutex<Cache>> = LazyLock::new(Mutex::default);

#[derive(Default)]
struct Cache(HashMap<String, Upload>);

struct Upload {
    owner: PathBuf,
    file: NamedTempFile,
    size: u64,
    written: u64,
    touched: Instant,
    modified: Option<SystemTime>,
}

impl Upload {
    fn ready(&self) -> bool {
        self.size == self.written
            && self.file.path().symlink_metadata().is_ok_and(|m| {
                m.is_file() && m.len() == self.size && m.modified().ok() == self.modified
            })
    }
}

#[derive(Deserialize)]
struct Chunk {
    id: String,
    size: u64,
    offset: u64,
    data: String,
}

impl Cache {
    fn acquire(&mut self, root: &Path, id: &str) -> Option<&Upload> {
        let file = self.0.get_mut(id)?;
        if file.owner != root || !file.ready() {
            return None;
        }
        file.touched = Instant::now();
        Some(file)
    }

    fn remove(&mut self, root: &Path, id: &str) {
        if self.0.get(id).is_some_and(|u| u.owner == root) {
            self.0.remove(id);
        }
    }

    fn append(&mut self, root: &Path, chunk: Chunk) -> Result<(), String> {
        let Chunk {
            id,
            size,
            offset,
            data,
        } = chunk;
        if id.len() != 36 || !id.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-') {
            return Err("Invalid upload reference".into());
        }
        if size > MAX_FILE {
            return Err(
                "Uploads are limited to 128 MiB. Reference a workspace file instead.".into(),
            );
        }
        if data.len() > CHUNK.div_ceil(3) * 4 {
            return Err("Upload chunk is too large".into());
        }
        let bytes = STANDARD.decode(data).map_err(|_| "Invalid upload chunk")?;
        if bytes.len() > CHUNK
            || offset > size
            || bytes.len() as u64 > size - offset
            || (size > 0 && bytes.is_empty())
        {
            return Err("Invalid upload range".into());
        }
        if offset == 0 {
            self.0.retain(|_, u| {
                u.written == u.size || u.touched.elapsed() < Duration::from_secs(180)
            });
            if self.0.contains_key(&id) {
                return Err("Upload already exists".into());
            }
            while self.0.len() >= MAX_FILES
                || self.0.values().map(|u| u.size).sum::<u64>() + size > MAX_BYTES
            {
                let oldest = self
                    .0
                    .iter()
                    .filter(|(_, u)| u.size == u.written)
                    .min_by_key(|(_, u)| u.touched)
                    .map(|(key, _)| key.clone())
                    .ok_or("Too many active uploads. Try again when another upload finishes.")?;
                self.0.remove(&oldest);
            }
            let file = tempfile::Builder::new()
                .prefix("shed-upload-")
                .tempfile()
                .map_err(|e| e.to_string())?;
            self.0.insert(
                id.clone(),
                Upload {
                    owner: root.to_owned(),
                    file,
                    size,
                    written: 0,
                    touched: Instant::now(),
                    modified: None,
                },
            );
        }
        let upload = self
            .0
            .get_mut(&id)
            .filter(|u| u.owner == root && u.size == size && u.written == offset)
            .ok_or("Upload no longer available or arrived out of order")?;
        upload.file.write_all(&bytes).map_err(|e| e.to_string())?;
        upload.touched = Instant::now();
        upload.written += bytes.len() as u64;
        if upload.size == upload.written {
            upload.modified = upload
                .file
                .as_file()
                .metadata()
                .map_err(|e| e.to_string())?
                .modified()
                .ok();
        }
        Ok(())
    }
}

pub(super) fn run(root: &Path, op: &str, args: Value) -> Result<Value, String> {
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let mut cache = CACHE.lock().map_err(|_| "Upload cache unavailable")?;
    if super::STOPPING.load(std::sync::atomic::Ordering::Acquire) {
        return Err("Shed is closing".into());
    }
    let id = args["id"].as_str().ok_or("Missing upload reference")?;
    match op {
        "stage" => cache.append(
            &root,
            serde_json::from_value(args).map_err(|e| e.to_string())?,
        )?,
        "staged" => return Ok(Value::Bool(cache.acquire(&root, id).is_some())),
        "unstage" => cache.remove(&root, id),
        _ => return Err("Unknown upload action".into()),
    }
    Ok(Value::Null)
}

pub(super) fn link(root: &Path, id: &str, dest: &Path) -> Result<(), String> {
    let mut cache = CACHE.lock().map_err(|_| "Upload cache unavailable")?;
    let upload = cache
        .acquire(root, id)
        .ok_or("The staged attachment is unavailable. Send it again.")?;
    std::fs::hard_link(upload.file.path(), dest)
        .map_err(|e| format!("Could not link attachment: {e}"))
}

pub(super) fn clear() {
    CACHE.lock().unwrap_or_else(|e| e.into_inner()).0.clear()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn upload_cleanup_and_limits() {
        let root = tempfile::tempdir().unwrap();
        let mut cache = Cache::default();
        let id = "00000000-0000-0000-0000-000000000055";
        let part = |size, data: String| Chunk {
            id: id.into(),
            size,
            offset: 0,
            data,
        };
        assert!(cache
            .append(root.path(), part(MAX_FILE + 1, "AA==".into()))
            .is_err());
        assert!(cache
            .append(
                root.path(),
                part(MAX_FILE, STANDARD.encode(vec![0; CHUNK + 1]))
            )
            .is_err());
        assert!(cache.0.is_empty());
        cache
            .append(root.path(), part(MAX_FILE, STANDARD.encode(vec![0; CHUNK])))
            .unwrap();
        let path = cache.0[id].file.path().to_owned();
        assert_eq!(path.metadata().unwrap().len(), CHUNK as u64);
        cache.remove(root.path(), id);
        assert!(!path.exists());
        for i in 0..=MAX_FILES {
            let mut chunk = part(0, String::new());
            chunk.id = format!("{i:036x}");
            cache.append(root.path(), chunk).unwrap();
        }
        assert_eq!(cache.0.len(), MAX_FILES);
        assert!(!cache.0.contains_key(&format!("{:036x}", 0)));
    }
}
