use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};
use tauri::{AppHandle, Manager};
#[path = "blend.rs"]
mod blend;
#[path = "editor.rs"]
mod editor;

fn inside(root: &Path, path: &str) -> Result<PathBuf, String> {
    let target = root.join(path).canonicalize().map_err(|e| e.to_string())?;
    if !target.starts_with(root)
        || target
            .strip_prefix(root)
            .unwrap()
            .components()
            .any(|c| c.as_os_str().eq_ignore_ascii_case(".git"))
    {
        return Err("Outside workspace".into());
    }
    Ok(target)
}
fn read(root: &Path, file: &str) -> Option<String> {
    let path = inside(root, file).ok()?;
    if path.metadata().ok()?.len() > 2_000_000 {
        return None;
    }
    fs::read_to_string(path).ok()
}
pub fn related(root: &Path, files: &[String], path: &str) -> Value {
    let mut uses = vec![];
    let mut used_by = vec![];
    let source = path.to_ascii_lowercase().ends_with(".blend");
    let target = if source {
        String::new()
    } else {
        read(root, path).unwrap_or_default()
    };
    let preview = source
        .then(|| blend::project(root, path, false).ok())
        .flatten();
    let incomplete = source
        && preview
            .as_ref()
            .is_none_or(|p| p.damaged || p.partial || p.references.len() >= 128);
    let references = preview.map(|v| v.references).unwrap_or_default();
    let key = |s: &str| {
        if cfg!(windows) {
            s.to_lowercase()
        } else {
            s.to_owned()
        }
    };
    let folder = Path::new(path).parent().unwrap_or(Path::new(""));
    let links: std::collections::HashSet<_> = references
        .iter()
        .filter_map(|name| {
            let mut parts = folder.to_owned();
            for part in Path::new(name).components() {
                match part {
                    std::path::Component::Normal(item) => parts.push(item),
                    std::path::Component::ParentDir if parts.pop() => {}
                    std::path::Component::CurDir => {}
                    _ => return None,
                }
            }
            Some(key(&parts.to_string_lossy().replace('\\', "/")))
        })
        .collect();
    let mut manifests = vec![];
    let uid = read(root, &format!("{path}.uid"))
        .map(|s| s.trim().to_owned())
        .filter(|s| s.starts_with("uid://"));
    let mut scanned = 0;
    let mut budget = 128_000_000usize;
    for source in files {
        let p = Path::new(source);
        let f = p
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_lowercase();
        if (f.starts_with("license")
            || f.starts_with("licence")
            || f.starts_with("copying")
            || f.starts_with("credits")
            || f.starts_with("attribution")
            || f.ends_with(".license"))
            && p.parent()
                .is_some_and(|parent| Path::new(path).starts_with(parent))
        {
            manifests.push(source)
        }
        if source == path {
            continue;
        }
        if target.contains(source) || (!links.is_empty() && links.contains(&key(source))) {
            uses.push(source)
        }
        if matches!(
            p.extension().and_then(|e| e.to_str()),
            Some(
                "tscn"
                    | "tres"
                    | "gd"
                    | "cs"
                    | "rs"
                    | "ts"
                    | "tsx"
                    | "js"
                    | "scene"
                    | "prefab"
                    | "json"
                    | "gltf"
                    | "html"
                    | "css"
                    | "material"
                    | "godot"
                    | "shader"
                    | "obj"
                    | "mtl"
                    | "gdshader"
            )
        ) {
            if budget == 0 {
                continue;
            }
            if let Some(text) = read(root, source) {
                budget = budget.saturating_sub(text.len());
                scanned += 1;
                if text.contains(path)
                    || uid.as_ref().is_some_and(|id| text.contains(id))
                    || (Path::new(path).parent() == p.parent()
                        && text.contains(
                            &*Path::new(path)
                                .file_name()
                                .unwrap_or_default()
                                .to_string_lossy(),
                        ))
                {
                    used_by.push(source)
                }
            }
        }
    }
    json!({"uses":uses,"usedBy":used_by,"licenses":manifests,"scanned":scanned,"limited":budget==0,"incomplete":incomplete || uses.len() < references.len()})
}
fn version(root: &Path, path: &str) -> Option<String> {
    let info = inside(root, path).ok()?.metadata().ok()?;
    if !info.is_file() {
        return None;
    }
    let stamp = info
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_nanos();
    Some(format!("{stamp:x}-{:x}", info.len()))
}

pub fn run(app: &AppHandle, root: &Path, op: &str, args: Value) -> Result<Value, String> {
    if op == "blend" {
        return blend::preview(root, &args);
    }
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    if matches!(
        op,
        "readText" | "saveText" | "createText" | "searchText" | "searchStamp"
    ) {
        return editor::run(&root, op, args);
    }
    if op == "versions" {
        let paths = args["paths"]
            .as_array()
            .filter(|p| p.len() <= 256)
            .ok_or("Expected up to 256 preview paths")?;
        return Ok(json!(paths
            .iter()
            .map(|p| p.as_str().and_then(|path| version(&root, path)))
            .collect::<Vec<_>>()));
    }
    let path = args["path"].as_str().unwrap_or("");
    if op == "index" || op == "related" {
        let list = crate::repo::run(&root, "files", json!({}))?;
        let files: Vec<String> = serde_json::from_value(list).map_err(|e| e.to_string())?;
        if op == "related" {
            return Ok(related(&root, &files, path));
        }
        let scope = app.asset_protocol_scope();
        let mut readable = vec![];
        for file in files {
            if let Ok(actual) = inside(&root, &file) {
                if actual.is_file() && scope.allow_file(&actual).is_ok() {
                    readable.push(file)
                }
            }
        }
        return Ok(json!(readable));
    }
    if op == "authorize" {
        let paths = args["paths"]
            .as_array()
            .ok_or("Missing saved attachments")?;
        let scope = app.asset_protocol_scope();
        let mut bytes = 0;
        for path in paths.iter().filter_map(Value::as_str) {
            if let Ok(actual) = inside(&root, path) {
                if actual.is_file() {
                    if args["snapshot"] == true {
                        let size = actual.metadata().map_err(|e| e.to_string())?.len();
                        if size > 128 * 1024 * 1024 || bytes + size > 256 * 1024 * 1024 {
                            return Err("Folder exceeds attachment limits. Commit your changes or attach individual files.".into());
                        }
                        bytes += size;
                    }
                    scope.allow_file(actual).map_err(|e| e.to_string())?;
                }
            }
        }
        return Ok(Value::Null);
    }
    if op == "web" {
        let url = tauri::Url::parse(path).map_err(|e| e.to_string())?;
        if url.scheme() != "https"
            || url.host_str().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return Err("Only public HTTPS links can be opened".into());
        }
        open::that_detached(url.as_str()).map_err(|e| e.to_string())?;
        return Ok(Value::Null);
    }
    let target = inside(&root, path)?;
    match op {
        "media" => {
            app.asset_protocol_scope()
                .allow_file(&target)
                .map_err(|e| e.to_string())?;
            return Ok(json!(target
                .strip_prefix(root)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/")));
        }
        "folder" => open::that_detached(if target.is_file() {
            target.parent().unwrap()
        } else {
            &target
        })
        .map_err(|e| e.to_string())?,
        "view" => {
            let ext = target
                .extension()
                .unwrap_or_default()
                .to_string_lossy()
                .to_lowercase();
            if ![
                "jpg", "jpeg", "png", "webp", "bmp", "wav", "mp3", "ogg", "mov", "mp4", "webm",
                "glb", "flac", "gif", "obj",
            ]
            .contains(&ext.as_str())
            {
                return Err("Use Show in folder for this file type.".into());
            }
            open::that_detached(target).map_err(|e| e.to_string())?
        }
        "editor" | "godot" | "play" => {
            let mut cmd = if op == "editor" {
                Command::new(if cfg!(windows) { "code.cmd" } else { "code" })
            } else {
                Command::new("godot")
            };
            if op != "editor" {
                if op == "godot" {
                    cmd.arg("--editor");
                }
                cmd.arg("--path");
            }
            #[cfg(windows)]
            let target = {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x08000000);
                let name = target.to_string_lossy();
                match name.strip_prefix(r"\\?\") {
                    Some(p) if p.as_bytes().get(1) == Some(&b':') => PathBuf::from(p),
                    _ => target,
                }
            };
            cmd.arg(&target)
                .current_dir(&target)
                .spawn()
                .map_err(|e| format!("Install the application on PATH. {e}"))?;
        }
        _ => return Err("Unknown file operation".into()),
    }
    Ok(Value::Null)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn finds_project_references() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        fs::write(root.join("test.tscn"), "res://models/apple.glb").unwrap();
        let data = related(
            &root,
            &["test.tscn".into(), "LICENSE".into()],
            "models/apple.glb",
        );
        assert_eq!(data["usedBy"][0], "test.tscn");
        assert_eq!(data["licenses"][0], "LICENSE");
        assert!(inside(&root, "..").is_err());
    }
}
