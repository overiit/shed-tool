use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};

#[derive(Default)]
pub struct Host(Mutex<Option<Service>>);

struct Service {
    port: u16,
    child: Child,
    handle: String,
    secret: String,
}

impl Drop for Service {
    fn drop(&mut self) {
        drop(self.child.stdin.take());
        let limit = Instant::now() + Duration::from_secs(3);
        while Instant::now() < limit {
            if matches!(self.child.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(Duration::from_millis(40));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Service {
    fn launch(port: u16) -> Result<Self, String> {
        let folder = std::env::var_os("SHED_SERVERS")
            .map(std::path::PathBuf::from)
            .or_else(|| std::env::home_dir().map(|p| p.join(".shed").join("servers")))
            .ok_or("Missing user directory")?
            .join("private")
            .join(port.to_string());
        let binary = std::env::current_exe()
            .map_err(|_| "Cannot locate Shed")?
            .with_file_name(format!("shed-sync{}", std::env::consts::EXE_SUFFIX));
        if !binary.is_file() {
            return Err("Install the complete Shed package to start a private server.".into());
        }
        let mut cmd = Command::new(binary);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        for (name, _) in std::env::vars_os() {
            if name
                .to_string_lossy()
                .to_ascii_uppercase()
                .starts_with("SHED_")
            {
                cmd.env_remove(name);
            }
        }
        let child = cmd
            .arg("--managed")
            .env("SHED_HOST", "127.0.0.1")
            .env("SHED_PORT", port.to_string())
            .env("SHED_DATA", &folder)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "Cannot start shed-sync. Check your installation.")?;
        let mut host = Self {
            port,
            child,
            handle: String::new(),
            secret: String::new(),
        };
        let stdout = host
            .child
            .stdout
            .take()
            .ok_or("Cannot read startup status")?;
        let (send, recv) = mpsc::channel();
        std::thread::spawn(move || {
            let mut lines = BufReader::new(stdout).lines();
            let _ = send.send(lines.next().and_then(Result::ok));
            for _ in lines {}
        });
        host.child
            .stdin
            .as_mut()
            .ok_or("Missing host pipe")?
            .write_all(b"start\n")
            .map_err(|_| "The sync server exited during startup.")?;
        match recv.recv_timeout(Duration::from_secs(12)) {
            Ok(Some(line)) if line == format!("ready {port}") => {}
            Ok(Some(line)) if line == "busy" => {
                return Err(format!(
                    "Port {port} is already in use. Stop that service or choose a different port."
                ));
            }
            _ => {
                return Err("Could not start private sync. Check folder permissions, the owner key and that shed-sync matches this desktop.".into());
            }
        }
        let secret = std::fs::read_to_string(folder.join("owner.key"))
            .map_err(|_| "Cannot read private host credentials.")?;
        if secret.len() != 64 || !secret.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("Invalid private host credential.".into());
        }
        host.handle = format!(
            "local-host:{}",
            hex::encode(Sha256::digest(secret.as_bytes()))
        );
        host.secret = secret;
        Ok(host)
    }
}
impl Host {
    pub fn stop(&self) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).take();
    }
    pub fn request(&self, op: &str, args: Value) -> Result<Value, String> {
        let mut guard = self.0.lock().map_err(|_| "Private host unavailable")?;
        if let Some(host) = guard.as_mut() {
            if host
                .child
                .try_wait()
                .map_err(|_| "Cannot check private host status")?
                .is_some()
            {
                guard.take();
            }
        }
        match op {
            "start" => {
                let port = args["port"]
                    .as_u64()
                    .and_then(|n| u16::try_from(n).ok())
                    .filter(|n| *n >= 1024)
                    .ok_or("Choose a port from 1024 to 65535.")?;
                if let Some(active) = guard.as_ref() {
                    if active.port != port {
                        return Err("Stop the current host before starting another.".into());
                    }
                } else {
                    *guard = Some(Service::launch(port)?);
                }
            }
            "stop" => {
                guard.take();
            }
            "status" => {}
            "authorize" => {
                let active = guard
                    .as_ref()
                    .ok_or("Start your private server in Host sync.")?;
                if args["key"] != active.handle
                    || args["origin"] != format!("http://127.0.0.1:{}", active.port)
                {
                    return Err("This connection belongs to another private server.".into());
                }
                return Ok(Value::String(active.secret.clone()));
            }
            _ => return Err("Unknown private host request.".into()),
        }
        Ok(match &*guard {
            None => Value::Null,
            Some(active) => {
                json!({"url":format!("http://127.0.0.1:{}",active.port),"key":active.handle})
            }
        })
    }
}
