#[path = "editor_search.rs"]
mod editor_search;
use serde_json::Value;
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};

static WRITES: Mutex<()> = Mutex::new(());
pub(crate) const LIMIT: usize = 2 * 1024 * 1024;
type Result<T> = std::result::Result<T, String>;

pub(crate) fn resolve(root: &Path, path: &str, create: bool) -> Result<PathBuf> {
    let mut target = root.to_owned();
    for part in path.split('/') {
        if part.is_empty()
            || part.ends_with(['.', ' '])
            || part.contains(['\\', ':', '\0'])
            || part.eq_ignore_ascii_case(".git")
            || part.eq_ignore_ascii_case("git~1")
        {
            return Err("Choose a path inside this workspace.".into());
        }
        target.push(part);
        match target.symlink_metadata() {
            Ok(meta) if meta.is_symlink() => return Err("Links cannot be edited.".into()),
            Ok(meta) => {
                #[cfg(windows)]
                if std::os::windows::fs::MetadataExt::file_attributes(&meta) & 0x400 != 0 {
                    return Err("Use a path without reparse points.".into());
                }
                if !meta.is_dir() && !meta.is_file() {
                    return Err("Choose a regular file or directory.".into());
                }
                if target.canonicalize().map_err(|e| e.to_string())? != target {
                    return Err("Use the original file path.".into());
                }
            }
            Err(e) if create && e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(target)
}

fn read_utf8(path: &Path) -> std::io::Result<Option<String>> {
    let file = fs::File::open(path)?;
    let mut body = Vec::new();
    file.take((LIMIT + 1) as u64).read_to_end(&mut body)?;
    if body.len() > LIMIT {
        return Err(std::io::Error::other("File exceeds 2 MiB."));
    }
    Ok(if body.contains(&0) {
        None
    } else {
        String::from_utf8(body).ok()
    })
}
fn read(path: &Path) -> Result<String> {
    let meta = path.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() > LIMIT as u64 {
        return Err("Choose a text file up to 2 MiB.".into());
    }
    read_utf8(path)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "This file is binary or not UTF-8.".to_owned())
}

pub fn run(root: &Path, op: &str, args: Value) -> Result<Value> {
    if matches!(op, "searchText" | "searchStamp") {
        return editor_search::search(root, &args, op == "searchStamp");
    }
    let path = args["path"].as_str().ok_or("Select a file.")?;
    let create = op == "createText";
    let target = resolve(root, path, create)?;
    if op == "readText" {
        return Ok(Value::String(read(&target)?));
    }
    let _lock = WRITES.lock().map_err(|_| "Editor unavailable.")?;
    let text = args["text"]
        .as_str()
        .filter(|s| s.len() <= LIMIT && !s.contains('\0'))
        .ok_or("Enter UTF-8 text up to 2 MiB.")?;
    let dir = target.parent().ok_or("Missing folder")?;
    if create {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        resolve(root, path, true)?;
    }
    let mut temp = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    temp.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
    temp.as_file().sync_all().map_err(|e| e.to_string())?;
    if create {
        temp.persist_noclobber(&target).map_err(|e| e.to_string())?;
    } else {
        let expected = args["original"].as_str().ok_or("Missing original text.")?;
        let permissions = target.metadata().map_err(|e| e.to_string())?.permissions();
        if permissions.readonly() {
            return Err("This file is read-only.".into());
        }
        temp.as_file()
            .set_permissions(permissions)
            .map_err(|e| e.to_string())?;
        if read(&resolve(root, path, false)?)? != expected {
            return Err(
                "File changed on disk. Your draft is intact. Reload to discard it or save a copy."
                    .into(),
            );
        }
        temp.persist(&target).map_err(|e| e.to_string())?;
    }
    Ok(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn editor_safe_save_and_search() {
        let dir = tempfile::tempdir().unwrap();
        let root = &dir.path().canonicalize().unwrap();
        crate::repo::run(root, "init", json!({})).unwrap();
        let path = "game/kitchen.gd";
        let initial = "extends Node\r\nvar counter = 2\r\n";
        let create = json!({"path":path,"text":initial});
        run(root, "createText", create.clone()).unwrap();
        assert!(run(root, "createText", create).is_err());
        assert_eq!(
            run(root, "readText", json!({"path":path})).unwrap(),
            initial
        );
        fs::write(root.join("image.bin"), [1, 0, 1]).unwrap();
        fs::write(root.join(".gitignore"), "secret\n").unwrap();
        fs::write(root.join("secret"), initial).unwrap();
        let found = run(root, "searchText", json!({"query":"COUNTER"})).unwrap();
        assert_eq!(found["hits"].as_array().unwrap().len(), 1);
        assert_eq!(found["hits"][0]["line"], 2);
        assert_eq!(found["hits"][0]["column"], 4);
        assert!(run(root, "searchText", json!({"query":"[","regex":true})).is_err());
        let save = json!({"path":path,"original":initial,"text":"var changed = true"});
        run(root, "saveText", save.clone()).unwrap();
        assert!(run(root, "saveText", save).is_err());
        for path in [
            "../bad",
            "/tmp/bad",
            ".git/config",
            "git~1/config",
            "a\\b",
            "path:stream",
        ] {
            assert!(run(root, "createText", json!({"path":path,"text":""})).is_err());
        }
        assert!(run(root, "readText", json!({"path":"image.bin"})).is_err());
    }

    #[test]
    fn search_cache_and_invalidation() {
        let dir = tempfile::tempdir().unwrap();
        let root = &dir.path().canonicalize().unwrap();
        fs::create_dir(root.join("scripts")).unwrap();
        let paths = (0..60)
            .map(|i| format!("scripts/item-{i}.gd"))
            .collect::<Vec<_>>();
        for path in &paths {
            fs::write(root.join(path), "var item = 1\n").unwrap();
        }
        let mut args = json!({"query":"item","paths":paths});
        let first = run(root, "searchText", args.clone()).unwrap();
        assert_eq!(first["hits"].as_array().unwrap().len(), 60);
        assert_eq!(first["reused"], 0);
        args["stamp"] = first["stamp"].clone();
        assert_eq!(
            run(root, "searchStamp", args.clone()).unwrap()["unchanged"],
            true
        );
        args["query"] = json!("ITEM");
        assert_eq!(run(root, "searchText", args.clone()).unwrap()["reused"], 60);
        args["query"] = json!("item");
        fs::write(root.join(&paths[0]), "var lamp = 12\n").unwrap();
        fs::remove_file(root.join(&paths[1])).unwrap();
        let changed = run(root, "searchStamp", args.clone()).unwrap();
        assert_eq!(changed["hits"].as_array().unwrap().len(), 58);
        assert_eq!(changed["reused"], 58);
        args["paths"] = json!(["../escape", ".git/config", "scripts/item-2.gd"]);
        let safe = run(root, "searchText", args).unwrap();
        assert_eq!(safe["hits"].as_array().unwrap().len(), 1);
    }
    #[test]
    #[cfg(windows)]
    fn temporarily_locked_text_is_retried() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = tempfile::tempdir().unwrap();
        let root = &dir.path().canonicalize().unwrap();
        let file = root.join("locked.gd");
        fs::write(&file, b"var lemon = 3").unwrap();
        fs::write(root.join("binary"), [1, 0, 1]).unwrap();
        let lock = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(file)
            .unwrap();
        let mut args = json!({"query":"lemon","paths":["locked.gd","binary"]});
        let first = run(root, "searchText", args.clone()).unwrap();
        assert_eq!(first["scanned"], 0);
        args["stamp"] = first["stamp"].clone();
        drop(lock);
        let second = run(root, "searchStamp", args).unwrap();
        assert_eq!(second["hits"].as_array().unwrap().len(), 1);
        assert_eq!(second["reused"], 1);
    }
    #[test]
    #[ignore]
    fn benchmark_search() {
        let dir = tempfile::tempdir().unwrap();
        let root = &dir.path().canonicalize().unwrap();
        let assets = 2000;
        let mut paths = Vec::new();
        for folder in 0..100 {
            let parent = format!("game/group{folder}");
            fs::create_dir_all(root.join(&parent)).unwrap();
            for id in 0..40 {
                let path = format!("{parent}/item{id}.gd");
                if id % 2 == 0 {
                    fs::write(root.join(&path), "var counter = 5\n".repeat(256)).unwrap();
                } else {
                    fs::write(root.join(&path), [0; 8192]).unwrap();
                }
                paths.push(path);
            }
        }
        let mut args = json!({"query":"missing","paths":paths});
        let start = std::time::Instant::now();
        let first = run(root, "searchText", args.clone()).unwrap();
        assert_eq!(first["scanned"], assets);
        let cold = start.elapsed();
        args["stamp"] = first["stamp"].clone();
        let start = std::time::Instant::now();
        assert_eq!(
            run(root, "searchStamp", args.clone()).unwrap()["unchanged"],
            true
        );
        let check = start.elapsed();
        let start = std::time::Instant::now();
        args["query"] = json!("counter");
        let rerun = run(root, "searchText", args).unwrap();
        assert_eq!(rerun["hits"].as_array().unwrap().len(), 500);
        eprintln!(
            "4k files: cold {cold:?}, stamp {check:?}, hot {:?}",
            start.elapsed()
        );
    }
}
