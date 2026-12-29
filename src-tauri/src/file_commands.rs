use crate::{editor, repo};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{collections::BTreeMap, fs, path::Path};

#[derive(Deserialize)]
struct Edit {
    path: String,
    #[serde(flatten)]
    change: Change,
}

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
enum Change {
    Create {
        create: String,
    },
    Replace {
        old: String,
        new: String,
        #[serde(default = "one")]
        count: usize,
    },
}

fn one() -> usize {
    1
}

struct Draft {
    original: Option<String>,
    text: String,
}

fn batch(root: &Path, args: Value) -> Result<Value, String> {
    if std::env::var("SHED_READ_ONLY").as_deref() == Ok("1") {
        return Err("This session is read-only.".into());
    }
    let edits: Vec<Edit> = serde_json::from_value(args["edits"].clone())
        .map_err(|_| "Expected an array of {path,old,new,count?} or {path,create}.")?;
    if !(1..=256).contains(&edits.len()) {
        return Err("Supply 1 to 256 edits.".into());
    }
    let mut drafts = BTreeMap::<String, Draft>::new();
    let mut budget = 32 * 1024 * 1024usize;
    for Edit { path, change } in edits {
        let target = editor::resolve(root, &path, true)?;
        if !drafts.contains_key(&path) {
            let key = std::path::PathBuf::from(path.to_lowercase());
            for previous in drafts.keys() {
                let other = std::path::PathBuf::from(previous.to_lowercase());
                if key.starts_with(&other) || other.starts_with(&key) {
                    return Err(format!("Conflicting paths: {previous} and {path}"));
                }
            }
            let original = if matches!(change, Change::Create { .. }) {
                if target.try_exists().map_err(|e| e.to_string())? {
                    return Err(format!("{path} already exists."));
                }
                for dir in target.ancestors().skip(1).take_while(|p| *p != root) {
                    if dir.is_file() {
                        return Err(format!("Invalid parent for {path}"));
                    }
                }
                None
            } else {
                if target
                    .metadata()
                    .map_err(|e| format!("{path}: {e}"))?
                    .permissions()
                    .readonly()
                {
                    return Err(format!("{path} is read-only."));
                }
                let Value::String(text) = editor::run(root, "readText", json!({"path":path}))?
                else {
                    unreachable!()
                };
                Some(text)
            };
            drafts.insert(
                path.clone(),
                Draft {
                    text: original.clone().unwrap_or_default(),
                    original,
                },
            );
        } else if matches!(change, Change::Create { .. }) {
            return Err(format!("Duplicate create for {path}"));
        }
        let draft = drafts.get_mut(&path).unwrap();
        let text = &mut draft.text;
        let next = match change {
            Change::Create { create } => create,
            Change::Replace { old, new, count } => {
                let expected = count;
                if old.is_empty() || expected == 0 || old == new {
                    return Err(format!("{path}: supply nonempty old text, a different replacement and a positive count."));
                }
                let found = text.matches(&old).count();
                if found != expected {
                    return Err(format!(
                        "{path}: expected {expected} matches, found {found}. Read the file again."
                    ));
                }
                if new.len().saturating_mul(found) > editor::LIMIT {
                    return Err(format!("{path} exceeds 2 MiB."));
                }
                text.replace(&old, &new)
            }
        };
        if next.len() > editor::LIMIT || next.contains('\0') {
            return Err(format!("{path}: expected text up to 2 MiB."));
        }
        budget = budget
            .checked_sub(text.len() + next.len())
            .ok_or("Split this batch into smaller requests.")?;
        *text = next;
    }
    let dry = args["dryRun"] == true;
    if !dry {
        save(root, &drafts)?;
    }
    Ok(json!({"dryRun":dry,"files":drafts.keys().collect::<Vec<_>>()}))
}

fn save(root: &Path, drafts: &BTreeMap<String, Draft>) -> Result<(), String> {
    let mut saved: Vec<(&String, &Draft)> = vec![];
    for (path, draft) in drafts {
        let op = if draft.original.is_some() {
            "saveText"
        } else {
            "createText"
        };
        if let Err(e) = editor::run(
            root,
            op,
            json!({"path":path,"original":draft.original,"text":draft.text}),
        ) {
            let mut error = format!("{path}: {e}");
            for (name, prior) in saved.into_iter().rev() {
                let result = if let Some(old) = &prior.original {
                    editor::run(
                        root,
                        "saveText",
                        json!({"path":name,"original":prior.text,"text":old}),
                    )
                    .map(|_| ())
                } else {
                    remove_created(root, name, &prior.text)
                };
                if result.is_err() {
                    error.push_str(&format!(" Review {name}: rollback failed."));
                }
            }
            return Err(error);
        }
        saved.push((path, draft));
    }
    Ok(())
}

fn remove_created(root: &Path, path: &str, text: &str) -> Result<(), String> {
    if editor::run(root, "readText", json!({"path":path}))? != text {
        return Err("File changed.".into());
    }
    fs::remove_file(editor::resolve(root, path, false)?).map_err(|e| e.to_string())
}

pub fn run(root: &Path, op: &str, mut args: Value) -> Result<Value, String> {
    match op {
        "read" => editor::run(root, "readText", args),
        "edit" => batch(root, args),
        "files" | "search" => {
            if let Some(folder) = args["folder"].as_str() {
                let folder = folder.strip_suffix('/').unwrap_or(folder);
                if !editor::resolve(root, folder, false)?.is_dir() {
                    return Err("Choose a workspace folder.".into());
                }
                args["folder"] = json!(format!("{folder}/"));
            }
            if op == "search" {
                args.as_object_mut()
                    .ok_or("Expected options.")?
                    .remove("paths");
                return editor::run(root, "searchText", args);
            }
            let files = repo::run(root, "files", json!({}))?;
            let prefix = args["folder"].as_str().unwrap_or("");
            let mut paths: Vec<_> = files
                .as_array()
                .ok_or("Missing index")?
                .iter()
                .filter_map(Value::as_str)
                .filter(|p| {
                    p.starts_with(prefix)
                        && editor::resolve(root, p, false).is_ok_and(|f| f.is_file())
                })
                .collect();
            paths.sort_unstable();
            Ok(json!(paths))
        }
        _ => Err("Unknown file command.".into()),
    }
}

#[test]
fn late_conflict_rolls_back_without_overwriting_newer_work() {
    let tmp = tempfile::tempdir().unwrap();
    let root = &tmp.path().canonicalize().unwrap();
    fs::write(root.join("a"), "before").unwrap();
    fs::write(root.join("c"), "external").unwrap();
    let change = || Draft {
        original: Some("before".into()),
        text: "after".into(),
    };
    let drafts = BTreeMap::from([
        ("a".into(), change()),
        (
            "b".into(),
            Draft {
                original: None,
                text: "new".into(),
            },
        ),
        ("c".into(), change()),
    ]);
    assert!(save(root, &drafts).unwrap_err().contains("changed on disk"));
    assert_eq!(fs::read_to_string(root.join("a")).unwrap(), "before");
    assert!(!root.join("b").exists());
    assert_eq!(fs::read_to_string(root.join("c")).unwrap(), "external");
}
