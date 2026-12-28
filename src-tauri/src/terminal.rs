use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{Read, Write},
    path::Path,
    sync::Mutex,
};
use tauri::{AppHandle, Emitter};

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}
impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.killer.kill();
    }
}
#[derive(Default)]
pub struct Terminals(Mutex<HashMap<String, Session>>);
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
            sessions.remove(&id);
            return Ok(Value::Null);
        }
        if op == "start" {
            let pair = native_pty_system()
                .openpty(size)
                .map_err(|e| e.to_string())?;
            let mut cmd = CommandBuilder::new_default_prog();
            cmd.cwd(root);
            cmd.env("TERM", "xterm-256color");
            let mut child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
            drop(pair.slave);
            let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
            let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
            sessions.insert(
                id.clone(),
                Session {
                    master: pair.master,
                    writer,
                    killer: child.clone_killer(),
                },
            );
            std::thread::spawn(move || {
                let mut buf = [0; 8192];
                while let Ok(n) = reader.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                    if app.emit("pty", json!({"id":id,"data":&buf[..n]})).is_err() {
                        break;
                    }
                }
                let _ = child.wait();
                let _ = app.emit("pty", json!({"id":id,"closed":true}));
            });
        } else {
            let session = sessions.get_mut(&id).ok_or("Terminal closed")?;
            match op {
                "input" => session
                    .writer
                    .write_all(args["data"].as_str().ok_or("Input required")?.as_bytes())
                    .map_err(|e| e.to_string())?,
                "resize" => session.master.resize(size).map_err(|e| e.to_string())?,
                _ => return Err("Unknown terminal request".into()),
            }
        }
        Ok(Value::Null)
    }
}
