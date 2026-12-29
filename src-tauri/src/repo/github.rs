use super::*;

fn slug(address: &str) -> Option<String> {
    let path = if let Some(path) = address.strip_prefix("git@github.com:") {
        path.to_owned()
    } else {
        let (_, path) = address.split_once("://")?;
        let (host, project) = path.split_once('/')?;
        if !matches!(
            host.rsplit('@').next()?,
            "github.com" | "github.com:22" | "github.com:443"
        ) || !address.starts_with("https://") && !address.starts_with("ssh://")
        {
            return None;
        }
        project.to_owned()
    };
    let path = path.trim_end_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    let (owner, project) = path.split_once('/')?;
    if [owner, project].iter().any(|name| {
        matches!(*name, "" | "." | "..")
            || !name
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
    }) {
        return None;
    }
    Some(path.to_owned())
}

pub(super) fn project(root: &Path, remote: &str) -> Result<Value> {
    if remote.starts_with('-') || remote.is_empty() {
        return Ok(Value::Null);
    }
    let address = query(root, &["remote", "get-url", "--push", remote])?;
    Ok(json!(slug(&address)))
}

pub(super) fn draft(root: &Path, args: &Value) -> Result<Value> {
    let base = field(args, "base")?;
    branch(root, base)?;
    let remote = field(args, "remote")?;
    let target = revision(root, &format!("refs/remotes/{remote}/{base}"))
        .or_else(|_| revision(root, &format!("refs/heads/{base}")))?;
    let head = revision(root, "HEAD")?;
    let range = format!("{target}..{head}");
    let log = query(
        root,
        &[
            "log",
            "--no-merges",
            "--format=%s",
            "-n",
            "20",
            &range,
            "--",
        ],
    )?;
    let summary = query(
        root,
        &["diff", "--shortstat", &format!("{target}...{head}"), "--"],
    )?;
    Ok(
        json!({"subjects":log.lines().map(|s|s.chars().take(180).collect::<String>()).collect::<Vec<_>>(),"summary":summary.trim()}),
    )
}

#[test]
fn github_addresses() {
    for s in [
        "git@github.com:team/cook.git",
        "https://user:private@github.com/team/cook",
        "ssh://git@github.com:22/team/cook.git",
    ] {
        assert_eq!(slug(s).as_deref(), Some("team/cook"));
    }
    for s in [
        "https://github.com.evil.example/team/cook",
        "https://github.com@elsewhere/team/cook",
        "file:///tmp/game",
        "git@github.com:../cook",
        "https://github.com/team/cook/pulls",
    ] {
        assert_eq!(slug(s), None);
    }
}
