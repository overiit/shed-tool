#![windows_subsystem = "windows"]
use std::env;
use std::fs::{self, OpenOptions};
use std::io::{self, ErrorKind};
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use winreg::enums::{REG_EXPAND_SZ, REG_SZ};
use winreg::transaction::Transaction;
use winreg::types::{FromRegValue, ToRegValue};
use winreg::{RegKey, HKCU};

const APPS: [&str; 6] = [
    "shed-desktop.exe",
    "shed-agent.exe",
    "shed-sync.exe",
    "shed-runner.exe",
    "shed.exe",
    "Uninstall.exe",
];

fn invalid() -> io::Error {
    io::Error::from_raw_os_error(87)
}

fn version(raw: &str) -> io::Result<Vec<u16>> {
    raw.split('.')
        .map(|v| v.parse().map_err(|_| invalid()))
        .collect()
}

fn wait_for_exit(path: &Path, deadline: Instant) -> io::Result<()> {
    loop {
        match OpenOptions::new().write(true).share_mode(0).open(path) {
            Ok(_) => return Ok(()),
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()),
            Err(_) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(250)),
            Err(_) => return Err(io::Error::from_raw_os_error(32)),
        }
    }
}

fn update_path(
    profile: &RegKey,
    environment: &RegKey,
    directory: &str,
    option: &str,
) -> io::Result<()> {
    let current = match environment.get_raw_value("Path") {
        Ok(v) if matches!(v.vtype, REG_EXPAND_SZ | REG_SZ) => Some(v),
        Ok(_) => return Err(invalid()),
        Err(e) if e.kind() == ErrorKind::NotFound => None,
        Err(e) => return Err(e),
    };
    let path = current
        .as_ref()
        .map(String::from_reg_value)
        .transpose()?
        .unwrap_or_default();
    let mut parts: Vec<_> = path.split(';').collect();
    let index = parts.iter().position(|p| {
        p.trim()
            .trim_matches('"')
            .trim_end_matches('\\')
            .eq_ignore_ascii_case(directory)
    });
    let owned = profile.get_value::<u32, _>("PathAdded").unwrap_or(0) != 0;
    let enabled = match option {
        "keep" => profile.get_value::<u32, _>("PathEnabled").unwrap_or(1) != 0,
        "add" => true,
        "remove" => false,
        _ => return Err(invalid()),
    };
    profile.set_value("PathEnabled", &u32::from(enabled))?;
    let new_path = match (enabled, index) {
        (true, None) => {
            profile.set_value("PathAdded", &1u32)?;
            profile.set_value("PathCreated", &u32::from(current.is_none()))?;
            if path.is_empty() {
                directory.into()
            } else {
                format!("{directory};{path}")
            }
        }
        (false, Some(i)) if owned => {
            parts.remove(i);
            profile.set_value("PathAdded", &0u32)?;
            let result = parts.join(";");
            if result.is_empty() && profile.get_value::<u32, _>("PathCreated").unwrap_or(0) == 1 {
                return environment.delete_value("Path");
            }
            result
        }
        _ => return Ok(()),
    };
    if new_path.encode_utf16().count() >= 32767 {
        return Err(invalid());
    }
    let mut value = new_path.to_reg_value();
    value.vtype = current.map_or(REG_EXPAND_SZ, |raw| raw.vtype);
    environment.set_raw_value("Path", &value)
}

fn maintain(args: &[String]) -> io::Result<()> {
    let [mode, directory, product, environment, release, publisher, option] = args else {
        return Err(invalid());
    };
    let removing = mode == "remove";
    let target = PathBuf::from(directory);
    if !matches!(mode.as_str(), "remove" | "install" | "update")
        || !target.is_absolute()
        || directory.contains(';')
        || target.is_symlink()
    {
        return Err(invalid());
    }
    let source = env::current_exe()?
        .parent()
        .ok_or_else(invalid)?
        .join("payload");
    let files = &APPS[..APPS.len() - usize::from(removing)];
    let deadline = Instant::now() + Duration::from_secs(if mode == "update" { 30 } else { 0 });
    for file in files {
        let wait_until = if matches!(*file, "shed-desktop.exe" | "shed-agent.exe") {
            deadline
        } else {
            Instant::now()
        };
        wait_for_exit(&target.join(file), wait_until)?;
    }
    fs::create_dir_all(&target)?;
    let temp = tempfile::Builder::new()
        .prefix(".shed-install-")
        .tempdir_in(&target)?;
    let stage = temp.path().join("new");
    let backup = temp.path().join("old");
    fs::create_dir(&backup)?;
    let mut size = 0u64;
    if !removing {
        fs::create_dir(&stage)?;
        for file in files {
            size += fs::copy(source.join(file), stage.join(file))?;
        }
    }
    let transaction = Transaction::new()?;
    {
        let (key, _) = HKCU.create_subkey_transacted(product, &transaction)?;
        if let Ok(previous) = key.get_value::<String, _>("DisplayVersion") {
            if version(&previous)? > version(release)? {
                return Err(io::Error::from_raw_os_error(1638));
            }
        }
        if removing && key.get_value::<String, _>("InstallLocation")? != *directory {
            return Err(invalid());
        }
        let (user, _) = HKCU.create_subkey_transacted(environment, &transaction)?;
        update_path(&key, &user, directory, option)?;
        if !removing {
            key.set_value("DisplayName", &"Shed")?;
            key.set_value("DisplayVersion", release)?;
            key.set_value("Publisher", publisher)?;
            key.set_value("InstallLocation", directory)?;
            key.set_value(
                "DisplayIcon",
                &format!(r#""{directory}\shed-desktop.exe",0"#),
            )?;
            key.set_value("URLInfoAbout", &"https://github.com/overiit/shed-tool")?;
            let command = format!(r#""{directory}\Uninstall.exe""#);
            key.set_value("UninstallString", &command)?;
            key.set_value("QuietUninstallString", &format!("{command} /S"))?;
            key.set_value("NoModify", &1u32)?;
            key.set_value("NoRepair", &1u32)?;
            key.set_value("EstimatedSize", &((size / 1024) as u32))?;
        }
    }
    if removing {
        HKCU.delete_subkey_transacted(product, &transaction)?;
    }
    let mut swapped = Vec::new();
    let result = (|| -> io::Result<()> {
        for file in files {
            let path = target.join(file);
            let previous = path.try_exists()?;
            if previous {
                if path.is_symlink() || !path.is_file() {
                    return Err(invalid());
                }
                wait_for_exit(&path, Instant::now())?;
                let saved = backup.join(file);
                if removing {
                    fs::rename(&path, saved)?;
                } else if fs::hard_link(&path, &saved).is_err() {
                    fs::copy(&path, saved)?;
                }
            }
            if !removing {
                fs::rename(stage.join(file), &path)?;
            }
            swapped.push((*file, previous));
            #[cfg(feature = "smoke")]
            if swapped.len() == 3 && env::var_os("SHED_TEST_SWAP_FAILURE").is_some() {
                return Err(io::Error::from_raw_os_error(112));
            }
        }
        transaction.commit()
    })();
    if result.is_err() {
        let mut failed = false;
        for (file, previous) in swapped.into_iter().rev() {
            if previous {
                failed |= fs::rename(backup.join(file), target.join(file)).is_err();
            } else if !removing {
                failed |= fs::remove_file(target.join(file)).is_err();
            }
        }
        if failed {
            let _ = temp.keep();
            return Err(io::Error::from_raw_os_error(1603));
        }
    }
    result
}

fn reopen(args: &[String]) -> io::Result<()> {
    let [mode, directory, product, ..] = args else {
        return Ok(());
    };
    let folder = Path::new(directory);
    if mode != "update" || !folder.is_absolute() || folder.is_symlink() {
        return Ok(());
    }
    let registration = HKCU.open_subkey(product)?;
    if registration.get_value::<String, _>("InstallLocation")? != *directory
        || registration.get_value::<String, _>("DisplayName")? != "Shed"
    {
        return Ok(());
    }
    let desktop = folder.join(APPS[0]);
    if desktop.is_file() && !desktop.is_symlink() {
        wait_for_exit(&desktop, Instant::now())?;
        std::process::Command::new(desktop)
            .current_dir(folder)
            .spawn()?;
    }
    Ok(())
}

fn main() {
    let args: Vec<_> = env::args().skip(1).collect();
    if let Err(error) = maintain(&args) {
        let code = error.raw_os_error().unwrap_or(1);
        if code != 1603 {
            let _ = reopen(&args);
        }
        std::process::exit(code);
    }
}
