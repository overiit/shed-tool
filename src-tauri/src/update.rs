use semver::Version;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::process::Command;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

use std::sync::atomic::{AtomicBool, Ordering};
static CANCEL: AtomicBool = AtomicBool::new(false);

#[cfg(windows)]
fn preflight() -> Result<()> {
    use std::os::windows::fs::OpenOptionsExt;
    let bin =
        std::path::PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or("Missing LocalAppData")?)
            .join("Shed/bin");
    for name in ["shed-sync.exe", "shed-runner.exe", "shed.exe"] {
        if let Err(e) = std::fs::OpenOptions::new()
            .write(true)
            .share_mode(0)
            .open(bin.join(name))
        {
            if e.kind() != std::io::ErrorKind::NotFound {
                return Err(format!("Close {name} before updating. {e}").into());
            }
        }
    }
    Ok(())
}

const REPO: &str = "overiit/shed-tool";
const LIMIT: u64 = 512 * 1024 * 1024;
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

fn package(version: &Version) -> String {
    if cfg!(windows) {
        format!("Shed-v{version}-Setup-x64.exe")
    } else {
        let os = std::env::consts::OS;
        let arch = if cfg!(target_arch = "aarch64") {
            "arm64"
        } else {
            "x64"
        };
        format!("shed-v{version}-{os}-{arch}.tar.gz")
    }
}

fn release(data: &Value, current: &Version) -> Result<Value> {
    let tag = data["tag_name"].as_str().ok_or("Missing release tag")?;
    if data["draft"] != false || data["prerelease"] != false {
        return Err("Expected stable release".into());
    }
    let version = if tag.starts_with("build-") {
        Version::new(0, 1, 0)
    } else {
        Version::parse(tag.strip_prefix('v').ok_or("Invalid version")?)?
    };
    if !version.pre.is_empty() || !version.build.is_empty() {
        return Err("Invalid stable version".into());
    }
    if &version <= current {
        return Ok(json!({"available":false,"version":version.to_string()}));
    }
    let name = package(&version);
    let asset = data["assets"]
        .as_array()
        .and_then(|a| a.iter().find(|f| f["name"] == name))
        .ok_or("No installer published for this platform")?;
    let size = asset["size"]
        .as_u64()
        .filter(|n| (1..=LIMIT).contains(n))
        .ok_or("Invalid package size")?;
    let hash = asset["digest"]
        .as_str()
        .and_then(|s| s.strip_prefix("sha256:"))
        .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or("Missing GitHub SHA-256 digest")?;
    Ok(json!({"available":true,"version":version.to_string(),"size":size,"hash":hash,"name":name}))
}

fn verify(mut reader: impl Read, info: &Value) -> Result<()> {
    let mut buffer = [0; 65536];
    let size = info["size"].as_u64().ok_or("Missing size")?;
    let mut count = 0;

    let mut hash = Sha256::new();
    loop {
        if CANCEL.load(Ordering::Relaxed) {
            return Err("Download cancelled".into());
        }
        let n = reader.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        count += n as u64;
        if count > size {
            return Err("Unexpected package size".into());
        }
        hash.update(&buffer[..n]);
    }
    if count != size || hex::encode(hash.finalize()) != info["hash"] {
        return Err("Package verification failed".into());
    }
    Ok(())
}

#[cfg(unix)]
fn install(path: &std::path::Path, dir: &std::path::Path) -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(std::fs::File::open(path)?));
    let mut names = vec![
        "shed",
        "shed-agent",
        "shed-sync",
        "shed-runner",
        "shed-desktop",
    ];
    for entry in archive.entries()? {
        let mut entry = entry?;
        let path = entry.path()?;
        let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        let Some(index) = names.iter().position(|&n| n == name) else {
            continue;
        };
        if !entry.header().entry_type().is_file() || entry.size() > LIMIT {
            return Err("Invalid executable".into());
        }
        let target = dir.join(names.remove(index));
        let mut file = std::fs::File::create_new(target)?;
        std::io::copy(&mut entry, &mut file)?;
        file.set_permissions(std::fs::Permissions::from_mode(0o755))?;
    }
    if !names.is_empty() {
        return Err("Missing application components".into());
    }
    if !Command::new(dir.join("shed"))
        .current_dir(dir)
        .args(["install", "--no-path"])
        .status()?
        .success()
    {
        return Err("Could not install to ~/.local/bin".into());
    }
    let home = std::path::PathBuf::from(std::env::var_os("HOME").ok_or("Missing home directory")?);
    Command::new(home.join(".local/bin/shed-desktop"))
        .current_dir(home)
        .spawn()?;
    Ok(())
}

struct Staged {
    dir: tempfile::TempDir,
    info: Value,
}
static STAGED: std::sync::Mutex<Option<Staged>> = std::sync::Mutex::new(None);

#[cfg(windows)]
pub fn cleanup(app: &AppHandle) {
    let Ok(root) = app.path().app_cache_dir() else {
        return;
    };
    let Ok(dirs) = std::fs::read_dir(root.join("updates")) else {
        return;
    };
    for d in dirs.flatten() {
        if !d
            .file_name()
            .to_string_lossy()
            .starts_with("shed-download-")
            || !d.file_type().is_ok_and(|t| t.is_dir())
        {
            continue;
        }
        if let Ok(files) = std::fs::read_dir(d.path()) {
            for file in files.flatten() {
                let name = file.file_name();
                let name = name.to_string_lossy();
                if name.starts_with("Shed-v")
                    && name.ends_with("-Setup-x64.exe")
                    && file
                        .metadata()
                        .and_then(|m| m.modified())
                        .is_ok_and(|date| date.elapsed().is_ok_and(|age| age.as_secs() > 86400))
                {
                    let _ = std::fs::remove_file(file.path());
                }
            }
        }
        let _ = std::fs::remove_dir(d.path());
    }
}

pub fn run(app: &AppHandle, op: &str, args: Value) -> Result<Value> {
    if op == "cancel" {
        CANCEL.store(true, Ordering::Relaxed);
        return Ok(Value::Null);
    }
    if op == "download" {
        CANCEL.store(false, Ordering::Relaxed);
    }
    #[cfg(windows)]
    if matches!(op, "install" | "download") {
        preflight()?
    }
    if op == "install" {
        let Staged { dir, info } = STAGED
            .lock()
            .map_err(|_| "Update busy")?
            .take()
            .ok_or("Download the update again")?;
        if info["version"] != args["version"] {
            return Err("Release changed".into());
        }
        let path = dir
            .path()
            .join(info["name"].as_str().ok_or("Missing package")?);
        verify(std::fs::File::open(&path)?, &info)?;
        #[cfg(windows)]
        {
            Command::new(&path)
                .current_dir(dir.path())
                .arg("/UPDATE")
                .spawn()?;
            let _ = dir.keep();
        }
        #[cfg(unix)]
        install(&path, dir.path())?;
        app.exit(0);
        return Ok(Value::Null);
    }
    tauri::async_runtime::block_on(async {
        let mut pending = std::pin::pin!(fetch(app, op, args));
        loop {
            if op == "download" && CANCEL.load(Ordering::Relaxed) {
                return Err("Download cancelled".into());
            }
            if let Ok(result) =
                tokio::time::timeout(Duration::from_millis(150), pending.as_mut()).await
            {
                return result;
            }
        }
    })
}

async fn fetch(app: &AppHandle, op: &str, args: Value) -> Result<Value> {
    let client = reqwest::Client::builder()
        .user_agent("Shed updater")
        .https_only(true)
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(30))
        .build()?;
    let data = client
        .get(format!(
            "https://api.github.com/repos/{REPO}/releases/latest"
        ))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let info = release(&data, &app.package_info().version)?;
    if op == "check" {
        return Ok(info);
    }
    if op != "download" || info["available"] != true || info["version"] != args["version"] {
        return Err("Release changed. Check for updates again.".into());
    }
    let name = info["name"].as_str().ok_or("Unknown package")?;
    let version = info["version"].as_str().ok_or("Missing version")?;
    let cache = app.path().app_cache_dir()?.join("updates");
    std::fs::create_dir_all(&cache)?;
    let dir = tempfile::Builder::new()
        .prefix("shed-download-")
        .tempdir_in(cache)?;
    let path = dir.path().join(name);
    let mut response = client
        .get(format!(
            "https://github.com/{REPO}/releases/download/v{version}/{name}"
        ))
        .send()
        .await?
        .error_for_status()?;
    let mut out = std::io::BufWriter::new(std::fs::File::create_new(&path)?);
    let mut count = 0;
    let size = info["size"].as_u64().ok_or("Missing package size")?;
    let mut previous = 0;
    while let Some(chunk) = response.chunk().await? {
        if CANCEL.load(Ordering::Relaxed) {
            return Err("Download cancelled".into());
        }
        count += chunk.len() as u64;
        if count > size {
            return Err("Unexpected package size".into());
        }
        out.write_all(&chunk)?;
        let pct = count * 100 / size;
        if pct != previous {
            let _ = app.emit("update-progress", pct);
            previous = pct;
        }
    }
    out.flush()?;
    drop(out);
    verify(std::fs::File::open(&path)?, &info)?;
    *STAGED.lock().map_err(|_| "Update busy")? = Some(Staged { dir, info });
    Ok(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn verify_release_and_bytes() {
        let new = Version::new(0, 2, 12);
        let mut data = json!({"tag_name":"v0.2.12","draft":false,"prerelease":false,"assets":[{"name":package(&new),"size":3,"digest":format!("sha256:{}",hex::encode(Sha256::digest(b"abc")))}]});
        let old = Version::new(0, 2, 9);
        let info = release(&data, &old).unwrap();
        assert_eq!(release(&data, &new).unwrap()["available"], false);
        for input in ["abc", "x", "abcx", "abd"] {
            assert_eq!(verify(input.as_bytes(), &info).is_ok(), input == "abc");
        }
        data["assets"][0]["digest"] = Value::Null;
        assert!(release(&data, &old).is_err());
        data["tag_name"] = json!("build-4-12345");
        assert_eq!(release(&data, &old).unwrap()["available"], false);
    }
}
