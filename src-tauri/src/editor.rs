use regex::RegexBuilder;
use serde_json::{json, Value};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};

static WRITES: Mutex<()> = Mutex::new(());
const LIMIT: usize = 2 * 1024 * 1024;
type Result<T> = std::result::Result<T, String>;

fn resolve(root: &Path, path: &str, create: bool) -> Result<PathBuf> {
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
            Ok(_) => {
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

fn read(path: &Path) -> Result<String> {
    let meta = path.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() > LIMIT as u64 {
        return Err("Choose a text file up to 2 MiB.".into());
    }
    let mut body = String::new();
    fs::File::open(path)
        .map_err(|e| e.to_string())?
        .take((LIMIT + 1) as u64)
        .read_to_string(&mut body)
        .map_err(|_| "Not readable UTF-8 text.")?;
    if body.contains('\0') || body.len() > LIMIT {
        return Err("This file is binary or exceeds 2 MiB.".into());
    }
    Ok(body)
}

fn search(root: &Path, args: &Value) -> Result<Value> {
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
    let files = crate::repo::run(root, "files", json!({}))?;
    let prefix = args["folder"].as_str().unwrap_or("");
    let mut hits = vec![];
    let mut skipped = 0;
    let mut scanned = 0;
    let mut limited = false;
    'files: for path in files
        .as_array()
        .ok_or("Missing index")?
        .iter()
        .filter_map(Value::as_str)
        .filter(|p| p.starts_with(prefix))
    {
        let Ok(text) = resolve(root, path, false).and_then(|p| read(&p)) else {
            skipped += 1;
            continue;
        };
        scanned += 1;
        for (i, line) in text.lines().enumerate() {
            if let Some(hit) = re.find(line) {
                if hits.len() >= 500 {
                    limited = true;
                    break 'files;
                }
                let start = line[..hit.start()]
                    .char_indices()
                    .rev()
                    .nth(59)
                    .map_or(0, |(i, _)| i);
                let snippet: String = line[start..].chars().take(240).collect();
                hits.push(json!({"path":path,"line":i+1,"text":snippet,"column":line[..hit.start()].encode_utf16().count(),"size":hit.as_str().encode_utf16().count()}));
            }
        }
    }
    Ok(json!({"hits":hits,"limited":limited,"scanned":scanned,"skipped":skipped}))
}
pub fn run(root: &Path, op: &str, args: Value) -> Result<Value> {
    if op == "searchText" {
        return search(root, &args);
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
}
