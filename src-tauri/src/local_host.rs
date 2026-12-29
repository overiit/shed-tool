use serde_json::{json, Value};

use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc, Mutex,
};
use std::time::{Duration, Instant};

#[derive(Default)]
pub struct Host {
    service: Mutex<Option<Service>>,
    exiting: AtomicBool,
}

struct Service {
    port: u16,
    child: Child,
    handle: String,
    secret: String,
    _lock: std::fs::File,
}

impl Drop for Service {
    fn drop(&mut self) {
        drop(self.child.stdin.take());
        let limit = Instant::now() + Duration::from_secs(3);
        while !self.handle.is_empty() && Instant::now() < limit {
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
    fn launch(port: u16, exiting: &AtomicBool) -> Result<Self, String> {
        let folder = std::env::var_os("SHED_SERVERS")
            .map(std::path::PathBuf::from)
            .or_else(|| std::env::home_dir().map(|p| p.join(".shed").join("servers")))
            .ok_or("Missing user directory")?
            .join("private")
            .join(port.to_string());
        let mut builder = std::fs::DirBuilder::new();
        builder.recursive(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder
            .create(&folder)
            .map_err(|_| "Cannot create the private server folder.")?;
        let lock = std::fs::File::options()
            .create(true)
            .read(true)
            .write(true)
            .truncate(false)
            .open(folder.join("host.lock"))
            .map_err(|_| "Cannot lock the private server folder.")?;
        lock.try_lock().map_err(|_| {
            "This private server is already open. Stop it in the other Shed window first."
        })?;
        let mut token = [0; 32];
        getrandom::fill(&mut token).map_err(|_| "Cannot start a private session.")?;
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
            secret: hex::encode(token),
            _lock: lock,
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
            .write_all(format!("start {}\n", host.secret).as_bytes())
            .map_err(|_| "The sync server exited during startup.")?;
        let deadline = Instant::now() + Duration::from_secs(12);
        let result = loop {
            if exiting.load(Ordering::Acquire) {
                return Err("Private server launch canceled.".into());
            }
            match recv.recv_timeout(Duration::from_millis(100)) {
                Err(mpsc::RecvTimeoutError::Timeout) if Instant::now() < deadline => continue,
                result => break result,
            }
        };
        match result {
            Ok(Some(line)) if line.starts_with(&format!("ready {port} ")) => {
                let hash = line.split(' ').next_back().unwrap_or_default();
                if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
                    return Err("Invalid private host response.".into());
                }
                host.handle = format!("local-host:{hash}");
            }
            Ok(Some(line)) if line == "credential" => {
                return Err("Restore owner.key and its matching database together in the private server folder.".into());
            }
            Ok(Some(line)) if line == "permissions" => {
                return Err("Use a private folder with a regular owner.key file, without links or shared access.".into());
            }
            Ok(Some(line)) if line == "busy" => {
                return Err(format!(
                    "Port {port} is already in use. Stop that service or choose a different port."
                ));
            }
            _ => {
                return Err("Could not start private sync. Check folder permissions, the owner key and that shed-sync matches this desktop.".into());
            }
        }

        Ok(host)
    }
}
impl Host {
    pub fn stop(&self) {
        self.exiting.store(true, Ordering::Release);
        let service = self
            .service
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take();
        drop(service);
    }
    pub fn request(&self, op: &str, args: Value) -> Result<Value, String> {
        let deadline = Instant::now() + Duration::from_millis(100);
        let mut guard = loop {
            match self.service.try_lock() {
                Ok(guard) => break guard,
                Err(std::sync::TryLockError::WouldBlock) if Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(2))
                }
                _ => return Err("Private server busy. Try again shortly.".into()),
            }
        };
        if self.exiting.load(Ordering::Acquire) {
            return Err("Shed is closing.".into());
        }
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
                    *guard = Some(Service::launch(port, &self.exiting)?);
                }
            }
            "stop" => {
                let host = guard.take();
                drop(guard);
                drop(host);
                return Ok(Value::Null);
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
