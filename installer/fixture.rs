#![windows_subsystem = "windows"]
use std::{env, fs, thread, time::Duration};

fn main() {
    let path = env::current_exe().unwrap();
    let agent = path.ends_with("shed-agent.exe");
    let marker = path.parent().unwrap().join(if agent {
        "agent-state"
    } else {
        "fixture-state"
    });
    if env::args().nth(1).as_deref() == Some("hold") {
        fs::write(marker, "waiting").unwrap();
        thread::sleep(Duration::from_secs(if agent { 5 } else { 3 }));
    } else {
        fs::write(marker, "started").unwrap();
    }
}
