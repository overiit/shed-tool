use super::*;
use std::time::{Duration, Instant};

const FAILED: &str = "Could not read the project's Git settings.";

fn inspect(root: &Path, args: &[&str], until: Instant) -> Result<String> {
    let mut child = git(root)
        .args(args)
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| FAILED)?;
    let mut pipe = child.stdout.take().ok_or(FAILED)?;
    let reader = std::thread::spawn(move || {
        let mut output = Vec::new();
        pipe.by_ref()
            .take(65537)
            .read_to_end(&mut output)
            .map_err(err)?;
        if output.len() > 65536 {
            return Err(FAILED.to_string());
        }
        utf8(output)
    });
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return reader.join().map_err(|_| FAILED)?,
            Ok(Some(_)) => return Err(FAILED.into()),
            Ok(None) if Instant::now() < until => std::thread::sleep(Duration::from_millis(10)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(FAILED.into());
            }
        }
    }
}

pub(super) fn addresses(root: &Path) -> Result<Value> {
    let until = Instant::now() + Duration::from_secs(5);
    let folder = inspect(root, &["rev-parse", "--show-toplevel"], until)?;
    let top = Path::new(folder.trim_end_matches(['\r', '\n']));
    if top.canonicalize().map_err(|_| FAILED)? != root.canonicalize().map_err(|_| FAILED)? {
        return Err("Choose the repository root".into());
    }
    let listing = inspect(root, &["remote", "-v"], until)?;
    if listing.is_empty() {
        return Ok(json!(""));
    }
    let mut urls = Vec::new();
    let mut count = 0;
    for line in listing.lines() {
        let (_, entry) = line.split_once('\t').ok_or(FAILED)?;
        let Some((address, suffix)) = entry.rsplit_once(" (fetch)") else {
            if entry.ends_with(" (push)") {
                continue;
            }
            return Err(FAILED.into());
        };
        if !suffix.is_empty() && !(suffix.starts_with(" [") && suffix.ends_with(']')) {
            return Err(FAILED.into());
        }
        count += 1;
        if let Value::String(url) = safe_address(address.to_string()) {
            if !urls.contains(&url) {
                urls.push(url);
            }
        }
    }
    if count == 0 {
        return Err(FAILED.into());
    }
    if count == 1 && urls.len() == 1 {
        Ok(json!(urls[0]))
    } else {
        Ok(json!({"choices":urls}))
    }
}
