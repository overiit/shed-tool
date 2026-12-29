use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    io::{Read, Write},
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::{AppHandle, Emitter};
mod engine;
mod services;

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    killer: Option<Box<dyn ChildKiller + Send + Sync>>,
    pid: Option<u32>,
    stopped: Arc<AtomicBool>,
    origins: Arc<Mutex<Vec<String>>>,
}
impl Drop for Session {
    fn drop(&mut self) {
        if let Some(mut killer) = self.killer.take() {
            #[cfg(unix)]
            if let Some(group) = self
                .master
                .process_group_leader()
                .and_then(|id| u32::try_from(id).ok())
            {
                if Some(group) != self.pid {
                    crate::agents::process::stop_tree(group);
                }
            }
            if let Some(pid) = self.pid {
                crate::agents::process::stop_tree(pid);
            }
            let _ = killer.kill();
        }
    }
}
#[derive(Default)]
pub struct Terminals {
    sessions: Arc<Mutex<HashMap<String, Session>>>,
    pending: Mutex<HashSet<String>>,
    previews: Arc<()>,
}

fn cleanup(preview: tempfile::TempDir) -> Option<String> {
    for delay in [0, 100, 250, 600, 1000] {
        std::thread::sleep(std::time::Duration::from_millis(delay));
        if std::fs::remove_dir_all(preview.path()).is_ok() || !preview.path().exists() {
            let _ = preview.keep();
            return None;
        }
    }
    Some(format!(
        "Close any remaining preview programs and remove the temporary folder: {}",
        preview.keep().display()
    ))
}
fn program(root: &Path, args: &Value) -> Result<CommandBuilder, String> {
    let service = &args["program"];
    let Some(name) = service["name"].as_str() else {
        #[cfg(windows)]
        if args["command"].is_string() {
            let system = std::env::var_os("SystemRoot").ok_or("Missing Windows system path")?;
            if let Some(script) = args["script"].as_str() {
                let mut cmd = CommandBuilder::new(
                    crate::agents::process::executable("pwsh").unwrap_or_else(|| {
                        Path::new(&system).join("System32/WindowsPowerShell/v1.0/powershell.exe")
                    }),
                );
                cmd.args(["-NoLogo", "-NoProfile", "-Command", script]);
                return Ok(cmd);
            }
            let mut cmd = CommandBuilder::new(Path::new(&system).join("System32").join("cmd.exe"));
            cmd.arg("/d");
            return Ok(cmd);
        }
        #[cfg(unix)]
        if let Some(command) = args["command"].as_str() {
            let mut cmd =
                CommandBuilder::new(std::env::var_os("SHELL").unwrap_or_else(|| "/bin/sh".into()));
            cmd.args(["-c", command]);
            return Ok(cmd);
        }
        return Ok(CommandBuilder::new_default_prog());
    };
    let params: Vec<String> =
        serde_json::from_value(service["args"].clone()).map_err(|e| e.to_string())?;
    if name == "auth" {
        let [provider, profile, op] = params.as_slice() else {
            return Err("Missing sign-in options.".into());
        };
        let login = crate::agents::accounts::auth(provider, profile, op)?;
        let mut cmd = CommandBuilder::new(login.get_program());
        cmd.args(login.get_args());
        for (key, value) in login.get_envs() {
            if let Some(value) = value {
                cmd.env(key, value);
            } else {
                cmd.env_remove(key);
            }
        }
        cmd.cwd(login.get_current_dir().ok_or("Missing sign-in directory")?);
        return Ok(cmd);
    }
    if name == "preview" && args["preview"]["approved"] == true {
        return engine::preview(root, args, params.first().ok_or("Missing project path")?);
    }
    if name == "play" || name == "editor" {
        let project = params.first().ok_or("Missing project path")?;
        let engine = engine::select(root, project, service["engine"].as_str())?;
        let mut cmd = CommandBuilder::new(engine);
        if name == "editor" {
            cmd.arg("--editor");
        }
        cmd.arg("--path");
        cmd.arg(project);
        return Ok(cmd);
    }
    if !matches!(name, "runner" | "sync") {
        return Err("Unknown service".into());
    }
    let path = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .with_file_name(format!("shed-{name}{}", std::env::consts::EXE_SUFFIX));
    if !path.is_file() {
        return Err(format!(
            "Install the complete Shed package. Missing {}",
            path.display()
        ));
    }
    let mut cmd = CommandBuilder::new(path);
    if name == "sync" {
        let port = params
            .first()
            .and_then(|s| s.parse::<u16>().ok())
            .filter(|p| *p > 0)
            .ok_or("Invalid port")?;
        let data = std::env::var_os("SHED_SERVERS")
            .map(std::path::PathBuf::from)
            .or_else(|| std::env::home_dir().map(|p| p.join(".shed").join("servers")))
            .ok_or("Missing user directory")?
            .join(port.to_string());
        cmd.env("SHED_DATA", data);
        cmd.env("SHED_PORT", port.to_string());
        cmd.env("SHED_HOST", "127.0.0.1");
    } else if params.len() >= 2 && params[params.len() - 2] == "--pair" {
        cmd.args(&params[..params.len() - 2]);
        cmd.env("SHED_PAIR_CODE", params.last().unwrap());
        cmd.arg("--pair-env");
    } else {
        cmd.args(params);
    }
    Ok(cmd)
}
impl Terminals {
    pub fn close_all(&self) {
        self.pending
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
        let old = std::mem::take(&mut *self.sessions.lock().unwrap_or_else(|e| e.into_inner()));
        drop(old);
        for _ in 0..100 {
            if Arc::strong_count(&self.previews) == 1 {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
    }

    pub fn handle(
        &self,
        app: AppHandle,
        root: &Path,
        op: &str,
        args: Value,
    ) -> Result<Value, String> {
        if op == "checkEngine" {
            return engine::check(&args);
        }
        if op == "engine" {
            return engine::detect(root, args["path"].as_str().unwrap_or("."));
        }
        let id = args["id"].as_str().ok_or("Missing terminal ID")?.to_owned();
        if op == "openService" {
            let origin = args["origin"]
                .as_str()
                .ok_or("Missing local server address.")?;
            let observed = self
                .sessions
                .lock()
                .map_err(|e| e.to_string())?
                .get(&id)
                .ok_or("This terminal has closed.")?
                .origins
                .clone();
            let current = observed
                .lock()
                .map_err(|e| e.to_string())?
                .iter()
                .any(|url| url == origin);
            services::open(origin, current.then_some(origin), |address| {
                let sessions = self.sessions.lock().map_err(|e| e.to_string())?;
                if !sessions
                    .get(&id)
                    .is_some_and(|s| Arc::ptr_eq(&s.origins, &observed))
                    || !observed
                        .lock()
                        .map_err(|e| e.to_string())?
                        .iter()
                        .any(|url| url == address)
                {
                    return Err("The terminal or address changed. Check the latest output.".into());
                }
                drop(sessions);
                open::that_detached(address).map_err(|_| "Could not open your browser.".to_string())
            })?;
            return Ok(Value::Null);
        }
        let size = PtySize {
            rows: args["rows"].as_u64().unwrap_or(22).clamp(2, 500) as u16,
            cols: args["cols"].as_u64().unwrap_or(100).clamp(2, 1000) as u16,
            pixel_height: 0,
            pixel_width: 0,
        };
        if op == "reservePreview" {
            if !self.pending.lock().map_err(|e| e.to_string())?.insert(id) {
                return Err("Preview already preparing.".into());
            }
            return Ok(Value::Null);
        }
        if matches!(op, "close" | "stop") {
            self.pending.lock().map_err(|e| e.to_string())?.remove(&id);
            let old = self.sessions.lock().map_err(|e| e.to_string())?.remove(&id);
            if let Some(session) = old.as_ref().filter(|_| op == "stop") {
                session.stopped.store(true, Ordering::Release);
            }
            drop(old);
            return Ok(Value::Null);
        }
        if op == "start" {
            let preparing = || {
                self.pending
                    .lock()
                    .map(|pending| pending.contains(&id))
                    .unwrap_or(false)
            };
            let previewing = !args["preview"].is_null();
            let temporary = engine::temporary(&args["program"]);
            let active = (previewing || temporary).then(|| self.previews.clone());
            let preview = if previewing {
                if !preparing() {
                    return Err("Preview cancelled.".into());
                }
                Some(crate::repo::primary::prepare(root, &args["preview"])?)
            } else {
                None
            };
            let files = preview.as_ref().map(|t| t.path().join("files"));
            if preview.is_some() && !preparing() {
                return Err("Preview cancelled.".into());
            }
            let root = files.as_deref().unwrap_or(root);
            let mut cmd = program(root, &args)?;
            let profile = temporary.then(|| engine::profile(&mut cmd)).transpose()?;
            let mut sessions = self.sessions.lock().map_err(|e| e.to_string())?;
            if preview.is_some() && !self.pending.lock().map_err(|e| e.to_string())?.remove(&id) {
                return Err("Preview cancelled.".into());
            }
            if sessions.contains_key(&id) {
                return Err("Terminal already running".into());
            }
            let pair = native_pty_system()
                .openpty(size)
                .map_err(|e| e.to_string())?;
            if args["program"]["name"] != "auth" {
                cmd.cwd(root);
            }
            cmd.env("TERM", "xterm-256color");
            cmd.env("COLORTERM", "truecolor");
            cmd.env_remove("NO_COLOR");
            let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
            let writer = Arc::new(Mutex::new(
                pair.master.take_writer().map_err(|e| e.to_string())?,
            ));
            let mut child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
            drop(pair.slave);
            let token = Arc::downgrade(&writer);
            let origins = Arc::new(Mutex::new(Vec::new()));
            let mut detector = args["program"].is_null().then(services::Detector::default);
            let stopped = Arc::new(AtomicBool::new(false));
            sessions.insert(
                id.clone(),
                Session {
                    master: pair.master,
                    writer,
                    killer: Some(child.clone_killer()),
                    pid: child.process_id(),
                    stopped: stopped.clone(),
                    origins: origins.clone(),
                },
            );
            drop(sessions);
            let registry = Arc::downgrade(&self.sessions);
            let sink = app.clone();
            let channel = id.clone();
            let (done, drained) = std::sync::mpsc::channel();
            std::thread::spawn(move || {
                let mut buf = [0; 8192];
                while let Ok(n) = reader.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                    if let Some(d) = detector.as_mut() {
                        if d.feed(&buf[..n]).is_some() {
                            if let Ok(mut previous) = origins.lock() {
                                if *previous != d.origins {
                                    previous.clone_from(&d.origins);
                                    drop(previous);
                                    let _ =
                                        sink.emit("pty", json!({"id":channel,"origins":d.origins}));
                                }
                            }
                        }
                    }
                    if sink
                        .emit("pty", json!({"id":channel,"data":&buf[..n]}))
                        .is_err()
                    {
                        break;
                    }
                }
                let _ = done.send(());
            });
            std::thread::spawn(move || {
                let exit = child.wait().ok().map(|s| s.exit_code());
                if let Some(map) = registry.upgrade() {
                    let removed = map.lock().ok().and_then(|mut items| {
                        if items
                            .get(&id)
                            .is_some_and(|s| token.ptr_eq(&Arc::downgrade(&s.writer)))
                        {
                            items.remove(&id)
                        } else {
                            None
                        }
                    });
                    if let Some(mut session) = removed {
                        if exit.is_some() {
                            session.killer.take();
                        }
                        drop(session);
                    }
                }
                let _ = drained.recv_timeout(std::time::Duration::from_secs(2));
                let warnings: Vec<_> = [preview, profile]
                    .into_iter()
                    .flatten()
                    .filter_map(cleanup)
                    .collect();
                let warning = (!warnings.is_empty()).then(|| warnings.join("\n"));
                drop(active);
                let _ = app.emit(
                    "pty",
                    json!({"id":id,"closed":true,"exit":exit,"warning":warning, "stopped":stopped.load(Ordering::Acquire)}),
                );
            });
            #[cfg(windows)]
            if let Some(command) = args["command"]
                .as_str()
                .filter(|_| args["script"].is_null())
            {
                return Ok(json!({"initial": format!("{} & exit\r",command.trim_end())}));
            }
            return Ok(json!({}));
        } else {
            let mut sessions = self.sessions.lock().map_err(|e| e.to_string())?;
            let session = sessions.get_mut(&id).ok_or("Terminal closed")?;
            match op {
                "input" => {
                    let writer = session.writer.clone();
                    drop(sessions);
                    writer
                        .lock()
                        .map_err(|e| e.to_string())?
                        .write_all(args["data"].as_str().ok_or("Input required")?.as_bytes())
                        .map_err(|e| e.to_string())?;
                }
                "resize" => session.master.resize(size).map_err(|e| e.to_string())?,
                _ => return Err("Unknown terminal request".into()),
            }
        }
        Ok(Value::Null)
    }
}

#[cfg(all(test, windows))]
#[test]
fn preview_cleanup_retries_after_windows_lock() {
    use std::os::windows::fs::OpenOptionsExt;
    let temp = tempfile::tempdir().unwrap();
    let folder = temp.path().to_path_buf();
    let lock = std::fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .share_mode(0)
        .open(folder.join("locked"))
        .unwrap();
    let unlock = std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(150));
        drop(lock);
    });
    assert!(cleanup(temp).is_none());
    unlock.join().unwrap();
    assert!(!folder.exists());
}
