use crate::agents::process::{executable, inspect};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::AtomicBool;

const DATA_ENV: &str = if cfg!(windows) {
    "APPDATA"
} else if cfg!(target_os = "macos") {
    "HOME"
} else {
    "XDG_DATA_HOME"
};

pub(super) fn temporary(service: &Value) -> bool {
    match service["name"].as_str() {
        Some("preview") => service["temporarySaves"] != false,
        Some("play") => service["temporarySaves"] == true,
        _ => false,
    }
}

pub(super) fn profile(cmd: &mut portable_pty::CommandBuilder) -> Result<tempfile::TempDir, String> {
    let dir = tempfile::Builder::new()
        .prefix("shed-godot-")
        .tempdir()
        .map_err(|e| format!("Could not create temporary saves: {e}"))?;
    if !dir.path().is_absolute() || dir.path().to_str().is_none() {
        return Err("Choose an absolute, UTF-8 system temporary folder for Godot.".into());
    }
    cmd.env(DATA_ENV, dir.path());
    Ok(dir)
}

fn read_version(app: &Path) -> Result<String, String> {
    inspect(Command::new(app), &["--version"], &AtomicBool::new(false))
        .filter(|(ok, _)| *ok)
        .map(|(_, text)| text)
        .ok_or_else(|| {
            "Could not check the Godot version. Select the Godot executable in Project actions."
                .into()
        })
}

fn template_version(raw: &str) -> Option<String> {
    let mut parts = raw.trim().split('.');
    let (major, minor) = version(raw)?;
    let mut folder = format!("{major}.{minor}");
    let mut status = parts.nth(2)?;
    if let Ok(patch) = status.parse::<u32>() {
        folder.push_str(&format!(".{patch}"));
        status = parts.next()?;
    }
    if status.is_empty() || status.len() > 30 || !status.bytes().all(|c| c.is_ascii_alphanumeric())
    {
        return None;
    }
    folder.push_str(&format!(".{status}"));
    if parts.next() == Some("mono") {
        folder.push_str(".mono");
    }
    Some(folder)
}

fn portable_data(dir: &Path, macos: bool) -> Option<PathBuf> {
    let data = if macos && dir.ends_with("Contents/MacOS") {
        dir.ancestors().nth(3)?
    } else {
        dir
    };
    let marker = |p: &Path| p.join("_sc_").is_file() || p.join("._sc_").is_file();
    (marker(data) || (dir != data && marker(dir))).then(|| data.join("editor_data"))
}

fn editor_data(app: &Path) -> Option<PathBuf> {
    let resolved = app.canonicalize().ok();
    let dir = resolved.as_deref().unwrap_or(app).parent()?;
    if let Some(data) = portable_data(dir, cfg!(target_os = "macos")) {
        return Some(data);
    }
    let data = std::env::var_os(DATA_ENV)
        .map(PathBuf::from)
        .filter(|p| p.is_absolute());
    if cfg!(windows) {
        Some(data?.join("Godot"))
    } else if cfg!(target_os = "macos") {
        Some(data?.join("Library/Application Support/Godot"))
    } else {
        Some(
            data.or_else(|| {
                std::env::var_os("HOME").map(|v| PathBuf::from(v).join(".local/share"))
            })?
            .join("godot"),
        )
    }
}

pub(super) fn check(args: &Value) -> Result<Value, String> {
    if args["approved"] != true {
        return Err("Review the selected engine first.".into());
    }
    let app = Path::new(args["engine"].as_str().unwrap_or(""));
    if !app.is_absolute() || !app.is_file() {
        return Err("Godot not found. Select an executable in Project actions.".into());
    }
    let raw = read_version(app)?;
    let folder = template_version(&raw)
        .ok_or("Could not read the engine version. Select Godot in Project actions.")?;
    let found = editor_data(app)
        .and_then(|p| fs::read_dir(p.join("export_templates").join(&folder)).ok())
        .is_some_and(|entries| {
            entries
                .flatten()
                .any(|e| e.file_name() != "version.txt" && e.path().is_file())
        });
    Ok(json!({"version":folder,"import":version(&raw)>=Some((4,1)),"templates":found}))
}

fn version(text: &str) -> Option<(u32, u32)> {
    let mut parts = text.trim().split('.');
    Some((parts.next()?.parse().ok()?, parts.next()?.parse().ok()?))
}

fn settings(root: &Path, path: &str) -> Result<(PathBuf, String), String> {
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let file = root
        .join(path)
        .join("project.godot")
        .canonicalize()
        .map_err(|_| "Could not find project.godot.")?;
    if !file.starts_with(root) || !file.is_file() {
        return Err("Select a Godot project inside this workspace.".into());
    }
    let text = fs::read_to_string(&file).map_err(|e| e.to_string())?;
    Ok((file.parent().unwrap().to_owned(), text))
}

fn required(text: &str) -> String {
    text.lines()
        .find(|line| line.trim_start().starts_with("config/features"))
        .and_then(|line| line.split('"').nth(1))
        .and_then(version)
        .map(|(major, minor)| format!("{major}.{minor}"))
        .unwrap_or_default()
}

fn application_setting<'a>(text: &'a str, key: &str) -> Option<&'a str> {
    let mut application = false;
    let mut quoted = false;
    for line in text.lines().map(str::trim) {
        let continued = quoted;
        let mut escaped = false;
        let mut end = line.len();
        for (i, c) in line.char_indices() {
            if escaped {
                escaped = false;
            } else if c == '\\' && quoted {
                escaped = true;
            } else if c == '"' {
                quoted = !quoted;
            } else if c == ';' && !quoted {
                end = i;
                break;
            }
        }
        if continued {
            continue;
        }
        let line = line[..end].trim_end();
        if line.starts_with('[') && line.ends_with(']') {
            application = line == "[application]";
        } else if application {
            if let Some((name, value)) = line.split_once('=') {
                if name.trim() == key {
                    return Some(value.trim().trim_matches('"'));
                }
            }
        }
    }
    None
}

fn start_scene(dir: &Path, text: &str) -> Value {
    let main = application_setting(text, "run/main_scene").unwrap_or("");
    let state = if main.is_empty() {
        if application_setting(text, "run/main_loop_type").is_some_and(|v| v != "SceneTree") {
            "custom"
        } else {
            "unset"
        }
    } else if let Some(path) = main.strip_prefix("res://") {
        if path.contains(['\\', ':']) || path.split('/').any(|p| matches!(p, ".." | "." | "")) {
            "unknown"
        } else if dir
            .join(path)
            .canonicalize()
            .is_ok_and(|p| p.starts_with(dir) && p.is_file())
        {
            "found"
        } else {
            "missing"
        }
    } else if main.starts_with("uid://") {
        "uid"
    } else {
        "unknown"
    };
    json!({"state":state,"value":main.chars().take(240).collect::<String>()})
}

fn pinned(root: &Path, required: &str) -> Option<PathBuf> {
    if required.is_empty() {
        return None;
    }
    let platform = match std::env::consts::OS {
        "windows" => "win64.exe",
        "linux" => "linux.x86_64",
        "macos" => "macos.universal.app/Contents/MacOS/Godot",
        _ => return None,
    };
    let path = root
        .join(".context/tools/engine")
        .join(format!("Godot_v{required}-stable_{platform}"));
    path.is_file().then_some(path)
}

pub(super) fn detect(root: &Path, path: &str) -> Result<Value, String> {
    let (dir, text) = settings(root, path)?;
    let required = required(&text);
    let cache = if application_setting(&text, "config/use_hidden_project_data_directory")
        == Some("false")
    {
        "godot"
    } else {
        ".godot"
    };
    let imported = dir.join(cache).join("imported").is_dir();
    let local = pinned(root, &required).or_else(|| {
        if required.is_empty() || !root.join(".git").is_file() {
            return None;
        }
        let main = crate::repo::main_checkout(root).ok()?;
        pinned(&main, &required)
    });
    Ok(
        json!({"required":required, "local":local.is_some(), "path":local.or_else(system).unwrap_or_default(),
            "scene":start_scene(&dir, &text),"imported":imported}),
    )
}

fn system() -> Option<PathBuf> {
    executable("godot").or_else(|| {
        let path = PathBuf::from("/Applications/Godot.app/Contents/MacOS/Godot");
        (cfg!(target_os = "macos") && path.is_file()).then_some(path)
    })
}

pub(super) fn select(root: &Path, path: &str, engine: Option<&str>) -> Result<PathBuf, String> {
    choose(root, path, engine, false)
}
fn choose(root: &Path, path: &str, engine: Option<&str>, import: bool) -> Result<PathBuf, String> {
    let required = required(&settings(root, path)?.1);
    let app = engine
        .filter(|p| !p.is_empty())
        .map(PathBuf::from)
        .or_else(system)
        .filter(|p| p.is_absolute() && p.is_file())
        .ok_or("Godot not found. Open Project actions and select a Godot executable.")?;
    if let Some(min) = version(&required).or(if import { Some((4, 1)) } else { None }) {
        let actual = read_version(&app)?;
        if import && version(&actual).is_none_or(|v| v < (4, 1)) {
            return Err("Automatic asset import needs Godot 4.1 or later. Select a newer engine or use a custom command.".into());
        }
        if let Some((major, minor)) = version(&actual) {
            if (major, minor) < min {
                return Err(format!("This project requires Godot {required}. Open Project actions and select Godot {required} instead of {major}.{minor}."));
            }
        }
    }
    Ok(app)
}

pub(super) fn preview(
    root: &Path,
    args: &Value,
    project: &str,
) -> Result<portable_pty::CommandBuilder, String> {
    use portable_pty::CommandBuilder;
    let app = choose(root, project, args["program"]["engine"].as_str(), true)?;
    let prepare = args["preview"]["prepare"].as_str().unwrap_or("");
    #[cfg(windows)]
    let mut cmd = {
        if args["preview"]["pin"] == true {
            let name = app
                .file_name()
                .and_then(|n| n.to_str())
                .ok_or("Missing engine filename")?;
            let console = name
                .strip_suffix("_win64.exe")
                .map(|prefix| format!("{prefix}_win64_console.exe"))
                .ok_or("Select a Windows Godot executable.")?;
            let target = root.join(".context/tools/engine");
            fs::create_dir_all(&target).map_err(|e| e.to_string())?;
            for file in [name, &console] {
                let src = app.with_file_name(file);
                if target.join(file).exists() || !src.is_file() {
                    return Err(format!(
                        "Cannot stage {file}. Check your selected Godot installation."
                    ));
                }
                fs::copy(src, target.join(file)).map_err(|e| e.to_string())?;
            }
        }
        let system = std::env::var_os("SystemRoot").ok_or("Missing Windows system path")?;
        let mut cmd = CommandBuilder::new(executable("pwsh").unwrap_or_else(|| {
            Path::new(&system).join("System32/WindowsPowerShell/v1.0/powershell.exe")
        }));
        let before = args["script"].as_str().unwrap_or(prepare);
        let script = format!(
            r#"$ErrorActionPreference='Stop'
Write-Host 'Preparing Godot project...'
{before}
if (!$? -or $LASTEXITCODE) {{ exit 1 }}
Write-Host 'Importing assets. Large projects may take a few minutes.'
& $env:SHED_GODOT --headless --path $env:SHED_PROJECT --import | Out-Default
if ($LASTEXITCODE) {{ exit $LASTEXITCODE }}
Write-Host 'Starting Godot...'
& $env:SHED_GODOT --path $env:SHED_PROJECT | Out-Default
exit $LASTEXITCODE"#
        );
        cmd.args(["-NoLogo", "-NoProfile", "-Command", &script]);
        cmd
    };
    #[cfg(unix)]
    let mut cmd = {
        let mut cmd = CommandBuilder::new("/bin/sh");
        let script = format!(
            r#"set -e
echo 'Preparing Godot project...'
{prepare}
echo 'Importing assets. Large projects may take a few minutes.'
"$SHED_GODOT" --headless --path "$SHED_PROJECT" --import
echo 'Starting Godot...'
exec "$SHED_GODOT" --path "$SHED_PROJECT""#
        );
        cmd.args(["-c", &script]);
        cmd
    };
    cmd.env("SHED_GODOT", app);
    cmd.env("SHED_PROJECT", project);
    Ok(cmd)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn project_checks_do_not_import_or_run_anything() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path();
        let game = root.join("game");
        fs::create_dir(&game).unwrap();
        let inspect = |settings: &str| {
            let config =
                format!("[application]\nconfig/features=PackedStringArray(\"4.8\")\n{settings}");
            fs::write(game.join("project.godot"), config).unwrap();
            detect(root, "game").unwrap()
        };
        let entry = "run/main_scene=\"res://Main scene.tscn\"";
        assert_eq!(inspect(entry)["scene"]["state"], "missing");
        assert!(!game.join(".godot").exists());
        fs::write(game.join("Main scene.tscn"), "").unwrap();
        let result = inspect(entry);
        assert_eq!(result["scene"]["state"], "found");
        let description = format!("config/description=\"Kitchen \\\"demo\\\"\n[menu]\nSet the tables.\"\n{entry} ; chosen scene");
        assert_eq!(inspect(&description)["scene"]["state"], "found");
        assert_eq!(result["imported"], false);
        assert_eq!(result["required"], "4.8");
        fs::create_dir_all(game.join(".godot/imported")).unwrap();
        let uid = inspect("run/main_scene = \"uid://abc\"");
        assert_eq!(uid["scene"]["state"], "uid");
        assert_eq!(uid["imported"], true);
        assert_eq!(
            inspect("[editor]\nrun/main_scene=\"uid://abc\"")["scene"]["state"],
            "unset"
        );
        assert_eq!(
            inspect("run/main_loop_type=\"MyLoop\"")["scene"]["state"],
            "custom"
        );
        assert_eq!(
            inspect("run/main_scene=\"res://../outside\"")["scene"]["state"],
            "unknown"
        );
        assert_eq!(
            inspect("config/use_hidden_project_data_directory=false")["imported"],
            false
        );
        fs::create_dir_all(game.join("godot/imported")).unwrap();
        assert_eq!(
            inspect("config/use_hidden_project_data_directory=false")["imported"],
            true
        );
    }

    #[test]
    fn temporary_profiles_are_per_launch() {
        assert!(temporary(&json!({"name":"preview"})));
        assert!(!temporary(
            &json!({"name":"preview","temporarySaves":false})
        ));
        assert!(!temporary(&json!({"name":"play"})));
        assert!(temporary(&json!({"name":"play","temporarySaves":true})));
        assert!(!temporary(&json!({"name":"editor","temporarySaves":true})));
        let mut cmd = portable_pty::CommandBuilder::new("godot");
        let a = profile(&mut cmd).unwrap();
        let path = a.path().to_owned();
        assert_eq!(cmd.get_env(DATA_ENV), Some(path.as_os_str()));
        let b = profile(&mut cmd).unwrap();
        assert_ne!(path, b.path());
        drop(a);
        assert!(!path.exists());
        assert!(b.path().exists());
    }
    #[test]
    fn template_folders_and_approval() {
        let fixture = tempfile::tempdir().unwrap();
        let path = fixture.path();
        let dir = path.join("Godot.app/Contents/MacOS");
        fs::write(path.join("_sc_"), "").unwrap();
        assert_eq!(portable_data(&dir, true), Some(path.join("editor_data")));
        assert_eq!(portable_data(&dir, false), None);
        assert_eq!(portable_data(path, false), Some(path.join("editor_data")));
        assert_eq!(
            template_version("4.8.stable.official.bf\n").as_deref(),
            Some("4.8.stable")
        );
        assert_eq!(
            template_version("4.6.3.stable.mono.official").as_deref(),
            Some("4.6.3.stable.mono")
        );
        assert!(template_version("4.8./tmp/").is_none());
        assert!(template_version("4.8...").is_none());
        assert!(check(&json!({})).unwrap_err().contains("Review"));
        assert!(check(&json!({"approved":true,"engine":"relative"})).is_err());
    }
    #[test]
    fn version_and_local_choice() {
        let root = tempfile::tempdir().unwrap();
        let base = root.path();
        fs::create_dir(base.join("game")).unwrap();
        fs::write(
            base.join("game/project.godot"),
            "config/features=PackedStringArray(\"4.8\", \"Forward Plus\")\n",
        )
        .unwrap();
        assert_eq!(required(&settings(base, "game").unwrap().1), "4.8");
        assert!(settings(base, ".").is_err());
        assert_eq!(version("4.10.1.stable.official"), Some((4, 10)));
        assert!(version("4.6.3.stable") < version("4.8"));
        assert!(!detect(base, "game").unwrap()["local"].as_bool().unwrap());
        #[cfg(windows)]
        {
            fs::create_dir_all(base.join(".context/tools/engine")).unwrap();
            let local = base
                .join(".context/tools/engine")
                .join("Godot_v4.8-stable_win64.exe");
            fs::write(&local, "").unwrap();
            assert_eq!(detect(base, "game").unwrap()["path"], json!(local));
            assert!(pinned(base, "4.7").is_none());
            crate::repo::run(base, "init", json!({})).unwrap();
            let sibling = base.join("sibling");
            let child = Command::new("git")
                .current_dir(base)
                .args(["worktree", "add", "--orphan", "-b", "test"])
                .arg(&sibling)
                .output()
                .unwrap();
            assert!(child.status.success(), "{:?}", child.stderr);
            fs::copy(
                base.join("game/project.godot"),
                sibling.join("project.godot"),
            )
            .unwrap();
            let found = detect(&sibling, ".").unwrap();
            assert_eq!(found["local"], true);
            let detected = Path::new(found["path"].as_str().unwrap());
            assert_eq!(
                detected.canonicalize().unwrap(),
                local.canonicalize().unwrap()
            );
        }
    }
}
