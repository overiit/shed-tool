use super::*;
use sha2::{Digest, Sha256};
use std::fs;

pub(super) fn state(root: &Path) -> Result<Value> {
    let raw = query(
        root,
        &[
            "-c",
            "core.fsmonitor=false",
            "status",
            "--branch",
            "--no-ahead-behind",
            "--porcelain=v2",
            "--untracked-files=all",
            "-z",
        ],
    )?;
    let header = |prefix: &str| {
        raw.split('\0')
            .take_while(|line| line.starts_with("# "))
            .find_map(|line| line.strip_prefix(prefix))
            .unwrap_or("")
    };
    let branch = header("# branch.head ");
    let head = header("# branch.oid ");
    let head = if head == "(initial)" { "" } else { head };
    let changes = status::parse_changes(&raw)?;
    let changed = changes.len();
    let mut stamp = Sha256::new();
    stamp.update(serde_json::to_vec(&(branch, head, &changes)).map_err(|e| e.to_string())?);
    let canonical = root.canonicalize().map_err(err)?;
    let mut budget = 128 * 1024 * 1024u64;
    let mut bytes = [0; 65536];
    for change in changes {
        let file = root.join(rel(field(&change, "path")?)?);
        let meta = match fs::symlink_metadata(&file) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                stamp.update([0]);
                continue;
            }
            Err(e) => return Err(err(e)),
            Ok(m) => m,
        };
        if !meta.is_file() || !file.canonicalize().map_err(err)?.starts_with(&canonical) {
            return Err("Cannot verify changed links or nested repositories.".into());
        }
        let length = meta.len();
        budget = budget
            .checked_sub(length)
            .ok_or("More than 128 MiB of local changes.")?;
        stamp.update([1]);
        stamp.update(length.to_le_bytes());
        let mut input = fs::File::open(file).map_err(err)?.take(length + 1);
        loop {
            let n = input.read(&mut bytes).map_err(err)?;
            if n == 0 {
                break;
            }
            stamp.update(&bytes[..n]);
        }
        if input.limit() != 1 {
            return Err("Files changed while checking the workspace.".into());
        }
    }
    Ok(json!({"branch":branch,"head":head,"stamp":hex::encode(stamp.finalize()),"dirty":changed}))
}
