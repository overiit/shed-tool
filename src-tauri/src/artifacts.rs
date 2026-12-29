use serde_json::Value;
use std::{io::Write, path::PathBuf, sync::Mutex};
use tauri::{
    ipc::{InvokeBody, Request},
    AppHandle, State,
};
use tauri_plugin_dialog::DialogExt;
use tempfile::NamedTempFile;

#[derive(Default)]
pub struct Transfers(Mutex<Option<Transfer>>);
struct Transfer {
    id: String,
    dest: PathBuf,
    file: NamedTempFile,
    remaining: u64,
    first: bool,
}
impl Transfer {
    fn new(id: String, dest: PathBuf, bytes: u64) -> Result<Self, String> {
        if !dest
            .extension()
            .is_some_and(|s| s.eq_ignore_ascii_case("zip"))
            || !dest.is_absolute()
        {
            return Err("Choose a ZIP filename.".into());
        }
        if dest.try_exists().map_err(|e| e.to_string())? {
            return Err("This file already exists. Save under a new name.".into());
        }
        if !(4..=8 * 1024 * 1024 * 1024).contains(&bytes) {
            return Err("Choose a ZIP up to 8 GiB.".into());
        }
        let file = NamedTempFile::new_in(dest.parent().ok_or("Choose a folder.")?)
            .map_err(|e| e.to_string())?;
        Ok(Self {
            id,
            dest,
            file,
            remaining: bytes,
            first: true,
        })
    }
    fn write(&mut self, bytes: &[u8]) -> Result<(), String> {
        if bytes.is_empty()
            || bytes.len() > 8 * 1024 * 1024
            || bytes.len() as u64 > self.remaining
            || (self.first && !bytes.starts_with(b"PK\x03\x04"))
        {
            return Err("Invalid ZIP data.".into());
        }
        self.file.write_all(bytes).map_err(|e| e.to_string())?;
        self.remaining -= bytes.len() as u64;
        self.first = false;
        Ok(())
    }
    fn finish(self) -> Result<(), String> {
        if self.remaining != 0 {
            return Err("Incomplete download.".into());
        }
        self.file.as_file().sync_all().map_err(|e| e.to_string())?;
        self.file
            .persist_noclobber(self.dest)
            .map_err(|e| e.error.to_string())?;
        Ok(())
    }
}
impl Transfers {
    pub fn clear(&self) {
        if let Ok(mut slot) = self.0.lock() {
            slot.take();
        }
    }
    pub fn request(&self, app: &AppHandle, op: &str, args: Value) -> Result<Value, String> {
        let id = args["id"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 64)
            .ok_or("Missing transfer ID.")?;
        if op == "start" {
            let name = args["name"]
                .as_str()
                .filter(|name| {
                    name.len() <= 150
                        && !name.starts_with(['.', ' '])
                        && name.to_ascii_lowercase().ends_with(".zip")
                        && name
                            .bytes()
                            .all(|c| c.is_ascii_alphanumeric() || b"-_ .()+".contains(&c))
                })
                .ok_or("Choose a ZIP file.")?;
            let bytes = args["bytes"].as_u64().ok_or("Missing build size.")?;
            let Some(chosen) = app
                .dialog()
                .file()
                .set_file_name(name)
                .add_filter("ZIP archive", &["zip"])
                .blocking_save_file()
            else {
                return Ok(Value::Bool(false));
            };
            let dest = chosen.into_path().map_err(|e| e.to_string())?;
            let mut slot = self.0.lock().map_err(|_| "Download unavailable.")?;
            if slot.is_some() {
                return Err("A build download is already running.".into());
            }
            *slot = Some(Transfer::new(id.to_owned(), dest, bytes)?);
            return Ok(Value::Bool(true));
        }
        let transfer = self
            .0
            .lock()
            .map_err(|_| "Download unavailable.")?
            .take_if(|job| job.id == id)
            .ok_or("Download no longer active.")?;
        match op {
            "finish" => transfer.finish()?,
            "cancel" => (),
            _ => return Err("Unknown transfer operation.".into()),
        }
        Ok(Value::Null)
    }
}
#[tauri::command(async)]
pub fn write_build(request: Request<'_>, state: State<'_, Transfers>) -> Result<(), String> {
    let id = request
        .headers()
        .get("x-shed-transfer")
        .and_then(|v| v.to_str().ok())
        .ok_or("Missing transfer ID.")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected binary build data.".into());
    };
    state
        .0
        .lock()
        .map_err(|_| "Download unavailable.")?
        .as_mut()
        .filter(|job| job.id == id)
        .ok_or("Download no longer active.")?
        .write(bytes)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_complete_new_zips_are_published() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("build.zip");
        let make = || Transfer::new("one".into(), path.clone(), 5).unwrap();
        assert!(Transfer::new("one".into(), path.with_extension("exe"), 5).is_err());
        assert!(Transfer::new("one".into(), path.clone(), u64::MAX).is_err());
        let mut job = make();
        assert!(job.write(b"plain").is_err());
        job.write(b"PK\x03\x04").unwrap();
        assert!(job.write(b"extra").is_err());
        assert!(job.finish().is_err());
        let jobs = Transfers(Mutex::new(Some(make())));
        jobs.clear();
        assert_eq!(dir.path().read_dir().unwrap().count(), 0);
        let mut first = make();
        let mut late = make();
        first.write(b"PK\x03\x041").unwrap();
        late.write(b"PK\x03\x042").unwrap();
        first.finish().unwrap();
        assert!(late.finish().is_err());
        assert_eq!(std::fs::read(path).unwrap(), b"PK\x03\x041");
        assert_eq!(dir.path().read_dir().unwrap().count(), 1);
    }
}
