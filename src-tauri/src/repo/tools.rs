use super::*;
use std::fs;

const FOLDER: &str = ".context/tools";

fn plain_folder(path: &Path) -> Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(meta) => {
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if meta.file_attributes() & 0x400 != 0 {
                    return Ok(false);
                }
            }
            Ok(meta.is_dir() && !meta.is_symlink())
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(err(e)),
    }
}

fn managed(path: &Path, source: &Path) -> bool {
    #[cfg(windows)]
    let link = junction::exists(path).unwrap_or(false);
    #[cfg(unix)]
    let link = path.is_symlink();
    link && path
        .canonicalize()
        .is_ok_and(|p| source.canonicalize().is_ok_and(|s| p == s))
}

fn ignored(path: &Path) -> Result<bool> {
    let mut check = git(path);
    check.args(["check-ignore", "-q", "--", FOLDER]);
    Ok(
        capture(&mut check, &[0, 1])?.0 == 0
            && query(path, &["ls-files", "--", FOLDER])?.is_empty(),
    )
}

pub(super) fn shared(root: &Path, args: &Value) -> Result<Value> {
    let change = args["share"].as_bool();
    let unavailable = || {
        if change.is_some() {
            Err("Cannot share tools here. Both checkouts must ignore .context/tools and existing folders cannot be replaced.".to_owned())
        } else {
            Ok(Value::Null)
        }
    };
    if !root.join(".git").is_file() {
        return unavailable();
    }
    let main = main_checkout(root)?;
    let source = main.join(FOLDER);
    let dest = root.join(FOLDER);
    let context = root.join(".context");
    if !main.join(".git").is_dir()
        || !plain_folder(&main.join(".context"))?
        || !plain_folder(&source)?
        || (context.symlink_metadata().is_ok() && !plain_folder(&context)?)
    {
        return unavailable();
    }
    let linked = managed(&dest, &source);
    let state = |linked: bool| json!({"source":source,"linked":linked});
    if change == Some(false) && linked {
        #[cfg(windows)]
        junction::delete(&dest).map_err(err)?;
        #[cfg(unix)]
        fs::remove_file(&dest).map_err(err)?;
        return Ok(state(false));
    }
    if linked {
        return Ok(state(true));
    }
    if dest.symlink_metadata().is_ok() || !ignored(root)? || !ignored(&main)? {
        return unavailable();
    }
    if change == Some(true) {
        if !context.try_exists().map_err(err)? {
            fs::create_dir(&context).map_err(err)?;
        }
        if !plain_folder(&context)? {
            return unavailable();
        }
        #[cfg(windows)]
        junction::create(&source, &dest).map_err(err)?;
        #[cfg(unix)]
        std::os::unix::fs::symlink(&source, &dest).map_err(err)?;
        if !managed(&dest, &source) {
            return Err("Could not verify the shared tools folder.".into());
        }
    }
    Ok(state(change == Some(true)))
}
