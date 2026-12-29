use super::*;

pub(super) fn remote_head(root: &Path, remote: &str, name: &str) -> Result<Option<String>> {
    let source = format!("refs/heads/{name}");
    let rows = query(root, &["ls-remote", "--heads", "--", remote, &source])?;
    Ok(rows
        .lines()
        .filter_map(|line| line.split_once('\t'))
        .find(|(_, reference)| *reference == source)
        .map(|(id, _)| id.to_owned()))
}

fn check(root: &Path, name: &str, remote: &str) -> (&'static str, Option<String>) {
    if remote.is_empty() {
        return ("unconfigured", None);
    }
    let reference = format!("refs/remotes/{remote}/{name}");
    let cached = || revision(root, &reference).ok();
    let Ok(result) = remote_head(root, remote, name) else {
        return ("offline", cached());
    };
    let Some(head) = result else {
        return ("missing", cached());
    };
    if cached().as_ref() == Some(&head) {
        return ("live", Some(head));
    }
    let spec = format!("+refs/heads/{name}:{reference}");
    if query(
        root,
        &[
            "fetch",
            "--no-tags",
            "--no-recurse-submodules",
            "--no-prune",
            "--no-write-fetch-head",
            "--refmap=",
            "--",
            remote,
            &spec,
        ],
    )
    .is_err()
    {
        return ("offline", cached());
    }
    ("live", cached())
}

fn ancestor(root: &Path, from: &str, to: &str) -> bool {
    capture(
        git(root).args(["merge-base", "--is-ancestor", from, to]),
        &[0],
    )
    .is_ok()
}

pub(super) fn run(root: &Path, op: &str, args: &Value) -> Result<Value> {
    let name = field(args, "name")?;
    branch(root, name)?;
    let remote = status::remote(root, name)?;
    if op == "advanceShared" {
        let target = field(args, "target")?;
        let local = field(args, "local")?;
        return with_agent(root, || {
            if remote.is_empty()
                || args["remote"] != remote
                || remote_head(root, &remote, name).ok().flatten().as_deref() != Some(target)
                || revision(root, &format!("refs/remotes/{remote}/{name}"))? != target
            {
                return Err("The pushed version changed or is offline. Check again.".into());
            }
            maintenance::clean(root, false)?;
            if query(root, &["symbolic-ref", "HEAD"])? != format!("refs/heads/{name}")
                || revision(root, "HEAD")? != local
                || !ancestor(root, local, target)
            {
                return Err("The local workspace changed. Check again.".into());
            }
            maintenance::protect_files(root, op, target)?;
            query(
                root,
                &[
                    "merge",
                    "--ff-only",
                    "--no-autostash",
                    "--no-overwrite-ignore",
                    target,
                ],
            )?;
            Ok(Value::Null)
        });
    }
    let expected = args["expected"].as_str().filter(|v| !v.is_empty());
    if expected
        .is_some_and(|v| !matches!(v.len(), 40 | 64) || !v.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        return Err("Invalid shared revision".into());
    }
    let (source, pushed) = check(root, name, &remote);
    let local = revision(root, &format!("refs/heads/{name}")).ok();
    let target = match expected {
        Some(id) => pushed
            .iter()
            .chain(local.iter())
            .any(|head| ancestor(root, id, head))
            .then_some(id),
        None => pushed.as_deref(),
    };
    let tree = status::trees(root)?
        .into_iter()
        .find(|t| t["branch"] == name);
    let path = tree.as_ref().and_then(|t| t["path"].as_str());
    let dirty = path.is_some_and(|p| maintenance::clean(Path::new(p), false).is_err());
    let mut relation = "new";
    let mut count = 0;
    let subject = |id: &str| -> Result<String> {
        Ok(query(root, &["log", "-1", "--format=%s", id, "--"])?
            .chars()
            .take(240)
            .collect())
    };
    let local_summary = local
        .as_deref()
        .map(subject)
        .transpose()?
        .unwrap_or_default();
    let mut summary = String::new();
    if let Some(id) = target {
        summary = if local.as_deref() == Some(id) {
            local_summary.clone()
        } else {
            subject(id)?
        };
        if let Some(head) = &local {
            relation = if head == id {
                "same"
            } else if ancestor(root, head, id) {
                count = query(root, &["rev-list", "--count", &format!("{head}..{id}")])?
                    .parse::<u64>()
                    .unwrap_or_default();
                "behind"
            } else if ancestor(root, id, head) {
                "ahead"
            } else {
                "different"
            };
        }
    }
    Ok(json!({
        "source":source, "remote":remote, "pushed":pushed,
        "target":target,"summary":summary,"local":local,"localSummary":local_summary,
        "relation":relation,"count":count,"dirty":dirty,"path":path
    }))
}
