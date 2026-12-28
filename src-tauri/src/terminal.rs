use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{Read, Write},
    path::Path,
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Emitter};

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    killer: Option<Box<dyn ChildKiller + Send + Sync>>,
}
impl Drop for Session {
    fn drop(&mut self) {
        if let Some(mut killer) = self.killer.take() {
            let _ = killer.kill();
        }
    }
}
#[derive(Default)]
pub struct Terminals(Arc<Mutex<HashMap<String, Session>>>);
fn program(root: &Path, args: &Value) -> Result<CommandBuilder, String> {
    let service = &args["program"];
    let Some(name) = service["name"].as_str() else {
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
    if name == "play" || name == "editor" {
        let engine = service["engine"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or("godot");
        let mut cmd = CommandBuilder::new(engine);
        if name == "editor" {
            cmd.arg("--editor");
        }
        cmd.arg("--path");
        cmd.arg(params.first().ok_or("Missing project path")?);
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
        cmd.env("SHED_PROJECT", root.file_name().unwrap_or_default());
    } else {
        cmd.args(params);
    }
    Ok(cmd)
}
impl Terminals {
    pub fn close_all(&self) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).clear();
    }

    pub fn handle(
        &self,
        app: AppHandle,
        root: &Path,
        op: &str,
        args: Value,
    ) -> Result<Value, String> {
        let id = args["id"].as_str().ok_or("Missing terminal ID")?.to_owned();
        let mut sessions = self.0.lock().map_err(|e| e.to_string())?;
        let size = PtySize {
            rows: args["rows"].as_u64().unwrap_or(22).clamp(2, 500) as u16,
            cols: args["cols"].as_u64().unwrap_or(100).clamp(2, 1000) as u16,
            pixel_height: 0,
            pixel_width: 0,
        };
        if op == "close" {
            let old = sessions.remove(&id);
            drop(sessions);
            drop(old);
            return Ok(Value::Null);
        }
        if op == "start" {
            let pair = native_pty_system()
                .openpty(size)
                .map_err(|e| e.to_string())?;
            let mut cmd = program(root, &args)?;
            if args["program"]["name"] != "auth" {
                cmd.cwd(root);
            }
            cmd.env("TERM", "xterm-256color");
            cmd.env("COLORTERM", "truecolor");
            cmd.env_remove("NO_COLOR");
            let mut child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
            drop(pair.slave);
            let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
            let writer = Arc::new(Mutex::new(
                pair.master.take_writer().map_err(|e| e.to_string())?,
            ));
            let token = Arc::downgrade(&writer);
            sessions.insert(
                id.clone(),
                Session {
                    master: pair.master,
                    writer,
                    killer: Some(child.clone_killer()),
                },
            );
            drop(sessions);
            let registry = Arc::downgrade(&self.0);
            let sink = app.clone();
            let channel = id.clone();
            let (done, drained) = std::sync::mpsc::channel();
            std::thread::spawn(move || {
                let mut buf = [0; 8192];
                while let Ok(n) = reader.read(&mut buf) {
                    if n == 0 {
                        break;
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
                let _ = app.emit("pty", json!({"id":id,"closed":true,"exit":exit}));
            });
        } else {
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
