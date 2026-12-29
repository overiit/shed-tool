use super::*;
use std::fs;

fn repo() -> (tempfile::TempDir, PathBuf) {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("my game");
    let info = run(&root, "init", json!({})).unwrap();
    assert_eq!(info["branch"], "main");
    assert_eq!(info["head"], "");
    assert_eq!(info["changes"], json!([]));
    identity(&root);
    (temp, root)
}

fn identity(root: &Path) {
    for (key, value) in [
        ("user.email", "player@example.test"),
        ("user.name", "Player"),
        ("commit.gpgsign", "false"),
        ("core.autocrlf", "false"),
    ] {
        query(root, &["config", "--local", key, value]).unwrap();
    }
}

fn save(root: &Path, path: &str, content: &str) {
    fs::write(root.join(path), content).unwrap();
    run(root, "commit", json!({"message":content,"paths":[path]})).unwrap();
}

fn load(root: &Path, path: &str) -> String {
    fs::read_to_string(root.join(path)).unwrap()
}

#[test]
fn primary_branch_order_is_independent_of_the_active_checkout() {
    let (_temp, root) = repo();
    save(&root, "item", "Main");
    let main = query(&root, &["rev-parse", "HEAD"]).unwrap();
    query(&root, &["switch", "-c", "stable"]).unwrap();
    save(&root, "item", "Stable");
    let stable = query(&root, &["rev-parse", "HEAD"]).unwrap();
    query(&root, &["switch", "-c", "experiment"]).unwrap();
    save(&root, "item", "Experimental");
    let base = || creation_base(&root, &json!({})).unwrap().unwrap();
    assert_eq!(base(), main);
    query(&root, &["update-ref", "refs/remotes/origin/stable", &main]).unwrap();
    query(
        &root,
        &[
            "symbolic-ref",
            "refs/remotes/origin/HEAD",
            "refs/remotes/origin/stable",
        ],
    )
    .unwrap();
    assert_eq!(base(), stable);
    run(&root, "worktree", json!({"name":"review"})).unwrap();
    assert_eq!(query(&root, &["rev-parse", "review"]).unwrap(), stable);
    query(&root, &["branch", "-D", "stable"]).unwrap();
    assert_eq!(base(), main);
    query(&root, &["branch", "-m", "main", "master"]).unwrap();
    assert_eq!(base(), main);
}

#[test]
fn nested_branches_and_workspaces_start_at_primary() {
    let (_temp, root) = repo();
    save(&root, "shared", "Primary");
    query(&root, &["branch", "-m", "trunk"]).unwrap();
    let primary = query(&root, &["rev-parse", "HEAD"]).unwrap();
    let tree = run(&root, "worktree", json!({"name":"side"})).unwrap();
    let side = Path::new(tree["path"].as_str().unwrap());
    save(side, "draft", "Draft");
    let draft = query(side, &["rev-parse", "HEAD"]).unwrap();
    assert_ne!(primary, draft);
    run(side, "worktree", json!({"name":"another"})).unwrap();
    run(side, "branch", json!({"name":"new-branch"})).unwrap();
    run(side, "branch", json!({"name":"fork","base":"HEAD"})).unwrap();
    run(side, "worktree", json!({"name":"custom","base":"side"})).unwrap();
    run(side, "worktree", json!({"name":"fork","existing":true})).unwrap();
    for name in ["another", "new-branch"] {
        assert_eq!(query(side, &["rev-parse", name]).unwrap(), primary);
    }
    for name in ["custom", "fork"] {
        assert_eq!(query(side, &["rev-parse", name]).unwrap(), draft);
    }
}

#[test]
fn bundle_roundtrip() {
    let (temp, root) = repo();
    assert!(run(&root, "bundlePreview", json!({})).is_err());
    save(&root, "game", "first");
    save(&root, "game", "second");
    fs::write(root.join("game"), "private changes").unwrap();
    fs::write(root.join(".env"), "private settings").unwrap();
    query(
        &root,
        &["config", "--local", "project.secret", "never upload"],
    )
    .unwrap();
    let preview = run(&root, "bundlePreview", json!({})).unwrap();
    assert_eq!(preview["commits"], 2);
    assert_eq!(preview["files"], 1);
    assert!(preview.get("data").is_none());
    let export = run(&root, "bundleExport", preview.clone()).unwrap();
    let archive = temp.path().join("copy.bundle");
    fs::write(
        &archive,
        STANDARD.decode(export["data"].as_str().unwrap()).unwrap(),
    )
    .unwrap();
    query(&root, &["bundle", "verify", archive.to_str().unwrap()]).unwrap();
    assert!(run(&root.join(".git/import"), "bundleInstall", export.clone()).is_err());
    let target = temp.path().join("download");
    run(&target, "bundleInstall", export.clone()).unwrap();
    assert_eq!(load(&target, "game"), "second");
    assert!(!target.join(".env").exists());
    assert_eq!(
        query(&target, &["rev-parse", "HEAD"]).unwrap(),
        preview["head"]
    );
    assert!(query(&target, &["config", "--local", "project.secret"]).is_err());
    assert_eq!(query(&target, &["remote"]).unwrap(), "");
    assert!(!target.join(".git/hooks").exists());
    fs::write(target.join("game"), "edits").unwrap();
    assert!(run(&target, "bundleInstall", export.clone()).is_err());
    assert_eq!(load(&target, "game"), "edits");
    let next = temp.path().join("fresh");
    let mut damaged = export.clone();
    damaged["sha"] = json!("0".repeat(64));
    assert!(run(&next, "bundleInstall", damaged).is_err());
    assert!(!next.exists());
    let mut damaged = export.clone();
    let mut data = fs::read(&archive).unwrap();
    *data.last_mut().unwrap() ^= 1;
    damaged["data"] = json!(STANDARD.encode(&data));
    damaged["sha"] = json!(hex::encode(<sha2::Sha256 as sha2::Digest>::digest(&data)));
    assert!(run(&next, "bundleInstall", damaged).is_err());
    assert!(!next.exists());
    save(&root, "game", "third");
    assert!(run(&root, "bundleExport", preview).is_err());
}

#[test]
fn bundle_binary_media_and_placeholder_source() {
    let (temp, root) = repo();
    save(&root, ".env.example", "API_KEY=");
    save(
        &root,
        "route.ts",
        "const cfg = {password: req.body.password, path: '/users/:id/details'}",
    );
    let mut media = vec![0xff; 1024 * 1024];
    media[0] = 0;
    media[42..54].copy_from_slice(b"X:/Media/abc");
    fs::write(root.join("audio.raw"), &media).unwrap();
    query(&root, &["add", "audio.raw"]).unwrap();
    query(&root, &["commit", "-m", "Add audio"]).unwrap();
    let preview = run(&root, "bundlePreview", json!({})).unwrap();
    let data = run(&root, "bundleExport", preview).unwrap();
    let dest = temp.path().join("joined");
    run(&dest, "bundleInstall", data).unwrap();
    assert_eq!(fs::read(dest.join("audio.raw")).unwrap(), media);
    let marker = format!("ghp_{}", "x".repeat(36));
    media.extend(marker.as_bytes());
    fs::write(root.join("audio.raw"), &media).unwrap();
    query(&root, &["commit", "-am", "Update audio"]).unwrap();
    let error = run(&root, "bundlePreview", json!({})).unwrap_err();
    assert!(
        error.contains("token")
            && error.contains("audio.raw")
            && error.contains("blob")
            && !error.contains(&marker),
        "{error}"
    );
}

#[test]
fn bundle_rejects_private_history_and_lfs() {
    let (_temp, root) = repo();
    save(&root, ".gitattributes", "* text=auto");
    run(&root, "bundlePreview", json!({})).unwrap();
    save(&root, ".gitattributes", "* filter=custom");
    assert!(run(&root, "bundlePreview", json!({}))
        .unwrap_err()
        .contains("filters"));
    let (_temp, root) = repo();
    save(&root, "game", "version https://git-lfs.github.com/spec/v1");
    assert!(run(&root, "bundlePreview", json!({}))
        .unwrap_err()
        .contains("LFS"));
    let (_temp, root) = repo();
    save(&root, ".env", "private");
    query(&root, &["rm", ".env"]).unwrap();
    query(&root, &["commit", "-m", "Removed"]).unwrap();
    assert!(run(&root, "bundlePreview", json!({}))
        .unwrap_err()
        .contains("private"));
}

#[test]
fn check_state_follows_saved_files_and_branches() {
    let (_temp, root) = repo();
    let state = || run(&root, "checkState", json!({})).unwrap();
    assert_eq!(state()["head"], "");
    save(&root, ".gitignore", "build/");
    save(&root, "version", "v1");
    let clean = state();
    assert_eq!(clean["branch"], "main");
    assert_eq!(clean["dirty"], 0);
    fs::create_dir(root.join("build")).unwrap();
    fs::write(root.join("build/output"), "ignored").unwrap();
    assert_eq!(state(), clean);
    fs::write(root.join("version"), "v2").unwrap();
    let dirty = state();
    assert_eq!(dirty["dirty"], 1);
    fs::write(root.join("version"), "v3").unwrap();
    assert_ne!(state(), dirty);
    fs::write(root.join("version"), "v1").unwrap();
    assert_eq!(state(), clean);
    fs::write(root.join("new"), [0, 2, 4]).unwrap();
    let new = state();
    fs::write(root.join("new"), [0, 2, 5]).unwrap();
    assert_ne!(state(), new);
    fs::remove_file(root.join("new")).unwrap();
    query(&root, &["switch", "-c", "test"]).unwrap();
    assert_eq!(state()["head"], clean["head"]);
    assert_ne!(state()["stamp"], clean["stamp"]);
}

#[test]
fn primary_preview_leaves_both_workspaces_untouched() {
    let (_temp, root) = repo();
    let mut args = json!({"branch":"main"});
    assert!(run(&root, "primaryInfo", args.clone()).is_err());
    save(&root, "version", "primary");
    let tree = run(&root, "worktree", json!({"name":"experiment"})).unwrap();
    let other = Path::new(tree["path"].as_str().unwrap());
    save(other, "version", "experiment");
    fs::write(root.join("version"), "staged").unwrap();
    query(&root, &["add", "version"]).unwrap();
    fs::write(root.join("version"), "draft").unwrap();
    fs::write(other.join("version"), "another draft").unwrap();
    let info = run(other, "primaryInfo", args.clone()).unwrap();
    args["sha"] = info["local"]["sha"].clone();
    assert!(primary::prepare(other, &args).is_err());
    args["approved"] = json!(true);
    let snapshot = primary::prepare(other, &args).unwrap();
    let copy = snapshot.path().join("files");
    assert_eq!(load(&copy, "version"), "primary");
    assert!(!copy.join(".git").exists());
    fs::write(copy.join("version"), "preview").unwrap();
    drop(snapshot);
    assert!(!copy.exists());
    assert_eq!(load(other, "version"), "another draft");
    assert_eq!(load(&root, "version"), "draft");
    assert_eq!(query(&root, &["show", ":version"]).unwrap(), "staged");
    save(&root, "version", "next");
    assert!(primary::prepare(other, &args).is_err());
}

#[test]
fn primary_projects_and_unsafe_entries() {
    let (_temp, root) = repo();
    fs::create_dir_all(root.join("addons/nested")).unwrap();
    fs::create_dir_all(root.join("game")).unwrap();
    save(&root, "addons/nested/project.godot", "nested");
    save(&root, "game/project.godot", "game");
    save(&root, "project.godot", "top");
    let args = json!({"branch":"main"});
    let info = run(&root, "primaryInfo", args).unwrap();
    assert_eq!(
        info["local"]["projects"],
        json!([".", "game", "addons/nested"])
    );
    for (mode, oid) in [
        (
            "120000",
            query(&root, &["rev-parse", "HEAD:project.godot"]).unwrap(),
        ),
        ("160000", revision(&root, "HEAD").unwrap()),
    ] {
        query(
            &root,
            &["update-index", "--add", "--cacheinfo", mode, &oid, "linked"],
        )
        .unwrap();
        query(&root, &["commit", "-m", "Add link"]).unwrap();
        let args = json!({"branch":"main","sha":revision(&root,"HEAD").unwrap(),"approved":true});
        assert!(primary::prepare(&root, &args)
            .unwrap_err()
            .contains("links or submodules"));
    }
}

#[test]
fn primary_lfs_download_requires_approval() {
    verify_preview_lfs(false);
}
#[test]
fn shared_lfs_download_requires_approval() {
    verify_preview_lfs(true);
}
fn verify_preview_lfs(team: bool) {
    let (temp, root) = repo();
    if query(&root, &["lfs", "version"]).is_err() {
        return;
    }
    let origin = temp.path().join("peer");
    bytes(git(&root).args(["init", "-b", "main"]).arg(&origin)).unwrap();
    identity(&origin);
    query(&origin, &["lfs", "install", "--local"]).unwrap();
    run(&origin, "lfsTrack", json!({"pattern":"*.bin"})).unwrap();
    fs::write(origin.join("model.bin"), [1, 2, 3, 4]).unwrap();
    run(
        &origin,
        "commit",
        json!({"paths":[".gitattributes","model.bin"],"message":"Add model"}),
    )
    .unwrap();
    save(&root, "local", "Local");
    bytes(git(&root).args(["remote", "add", "origin"]).arg(&origin)).unwrap();
    query(&root, &["config", "branch.main.remote", "origin"]).unwrap();
    query(&root, &["config", "branch.main.merge", "refs/heads/main"]).unwrap();
    let mut args = json!({"branch":"main","approved":true,"sha":revision(&root,"HEAD").unwrap(),"tracking":"refs/remotes/origin/main"});
    let info = run(&root, "primaryFetch", args.clone()).unwrap();
    assert_eq!(info["remote"]["missing"], 1);
    assert_eq!(info["remote"]["size"], 4);
    args["remote"] = json!(!team);
    args["shared"] = json!(team);
    args["sha"] = info["remote"]["sha"].clone();
    if team {
        let checked = run(&root, "sharedPreview", args.clone()).unwrap();
        assert_eq!(checked["local"]["missing"], 1);
    }
    args["approved"] = json!(false);
    assert!(run(&root, "primaryAssets", args.clone()).is_err());
    args["approved"] = json!(true);
    let info = run(&root, "primaryAssets", args.clone()).unwrap();
    let slot = if team { "local" } else { "remote" };
    assert_eq!(info[slot]["missing"], 0);
    let temp = primary::prepare(&root, &args).unwrap();
    assert_eq!(
        fs::read(temp.path().join("files/model.bin")).unwrap(),
        [1, 2, 3, 4]
    );
    assert!(!root.join("model.bin").exists());
    assert!(root.join("local").exists());
}

#[test]
fn primary_fetch_only_updates_tracking() {
    let (temp, root) = repo();
    save(&root, "version", "local");
    let origin = temp.path().join("peer");
    bytes(git(&root).args(["clone", "--quiet", "."]).arg(&origin)).unwrap();
    identity(&origin);
    save(&origin, "version", "newer");
    bytes(git(&root).args(["remote", "add", "origin"]).arg(&origin)).unwrap();
    query(&root, &["config", "branch.main.remote", "origin"]).unwrap();
    query(&root, &["config", "branch.main.merge", "refs/heads/main"]).unwrap();
    let mut args = json!({"branch":"main","tracking":"refs/remotes/origin/main","sha":revision(&root,"HEAD").unwrap()});
    assert!(run(&root, "primaryFetch", args.clone()).is_err());
    args["approved"] = json!(true);
    let data = run(&root, "primaryFetch", args.clone()).unwrap();
    assert_eq!(data["local"]["sha"], args["sha"]);
    assert_eq!(data["remote"]["title"], "newer");
    args["remote"] = json!(true);
    args["sha"] = data["remote"]["sha"].clone();
    let temp = primary::prepare(&root, &args).unwrap();
    assert_eq!(load(&temp.path().join("files"), "version"), "newer");
    assert_eq!(load(&root, "version"), "local");
    assert_eq!(revision(&root, "HEAD").unwrap(), data["local"]["sha"]);
}

#[test]
fn runner_review_describes_the_saved_files_without_sending_patch_data() {
    let (_temp, root) = repo();
    save(&root, "map", "base");
    save(&root, "old scene", "remove");
    save(&root, ".gitignore", "private\n");
    let review = || run(&root, "runnerSnapshot", json!({"review":true})).unwrap();
    assert_eq!(review()["changes"], json!([]));
    fs::write(root.join("private"), "ignored").unwrap();
    fs::write(root.join("new art.png"), [0, 255, 1]).unwrap();
    fs::remove_file(root.join("old scene")).unwrap();
    fs::write(root.join("map"), "changed").unwrap();
    let details = review();
    assert_eq!(
        details["changes"],
        json!([
            {"path":"map","status":"M"},
            {"path":"new art.png","status":"A"},
            {"path":"old scene","status":"D"}
        ])
    );
    assert!(details.get("patch").is_none());
    let sent = run(&root, "runnerSnapshot", json!({})).unwrap();
    assert_eq!(details["head"], sent["head"]);
    assert_eq!(details["tree"], sent["tree"]);
    fs::write(root.join("map"), "late edit").unwrap();
    assert_ne!(review()["tree"], details["tree"]);
}

#[test]
fn remote_runner_patch_roundtrip() {
    let (_temp, root) = repo();
    save(&root, "map", "base");
    let tree = run(&root, "worktree", json!({"name":"remote"})).unwrap();
    let remote = Path::new(tree["path"].as_str().unwrap());
    let clean = run(remote, "runnerSnapshot", json!({})).unwrap();
    assert_eq!(clean["patch"], "");
    run(remote, "runnerApply", clean.clone()).unwrap();
    fs::write(root.join("map"), "staged").unwrap();
    query(&root, &["add", "map"]).unwrap();
    fs::write(root.join("map"), "working").unwrap();
    fs::write(root.join("asset.bin"), [0, 255, 1]).unwrap();
    let cp = run(&root, "checkpoint", json!({})).unwrap();
    let source = run(&root, "runnerSnapshot", json!({"checkpoint":cp["id"]})).unwrap();
    run(
        remote,
        "runnerApply",
        json!({"head":clean["head"],"tree":clean["tree"],"patch":source["patch"]}),
    )
    .unwrap();
    assert_eq!(load(remote, "map"), "working");
    assert_eq!(
        run(remote, "runnerSnapshot", json!({})).unwrap()["tree"],
        source["tree"]
    );
    fs::write(remote.join("asset.bin"), [0, 200, 2]).unwrap();
    fs::write(remote.join("map"), "new").unwrap();
    let result = run(remote, "runnerSnapshot", json!({"baseTree":source["tree"]})).unwrap();
    let apply = json!({"head":source["head"],"tree":source["tree"],"patch":result["patch"]});
    fs::write(root.join("map"), "new edits").unwrap();
    assert!(run(&root, "runnerApply", apply.clone()).is_err());
    assert_eq!(load(&root, "map"), "new edits");
    fs::write(root.join("map"), "working").unwrap();
    run(&root, "runnerApply", apply).unwrap();
    assert_eq!(load(&root, "map"), "new");
    assert_eq!(fs::read(root.join("asset.bin")).unwrap(), [0, 200, 2]);
    assert_eq!(query(&root, &["show", ":map"]).unwrap(), "staged");
}

#[test]
fn remote_runner_protects_ignored() {
    let (_temp, root) = repo();
    save(&root, "map", "base");
    let tree = run(&root, "worktree", json!({"name":"remote"})).unwrap();
    let remote = Path::new(tree["path"].as_str().unwrap());
    fs::write(remote.join("private"), "replacement").unwrap();
    let patch = run(remote, "runnerSnapshot", json!({})).unwrap();
    fs::write(root.join(".gitignore"), "private").unwrap();
    fs::write(root.join("private"), "secret").unwrap();
    let mut before = run(&root, "runnerSnapshot", json!({})).unwrap();
    before["patch"] = patch["patch"].clone();
    assert!(run(&root, "runnerApply", before)
        .unwrap_err()
        .contains("private"));
    assert_eq!(load(&root, "private"), "secret");
}

#[test]
fn restore_across_commit() {
    let (_temp, root) = repo();
    save(&root, "map", "base");
    fs::write(root.join("map"), "before").unwrap();
    let cp = run(&root, "checkpoint", json!({})).unwrap();
    save(&root, "map", "after");
    let head = revision(&root, "HEAD").unwrap();
    let args = json!({"id":cp["id"],"paths":["map"],"onto":head});
    let restored = run(&root, "restore", args).unwrap();
    assert_eq!(load(&root, "map"), "before");
    assert_eq!(query(&root, &["show", ":map"]).unwrap(), "after");
    assert_eq!(revision(&root, "HEAD").unwrap(), head);
    run(&root, "restore", json!({"id":restored["backup"]})).unwrap();
    assert_eq!(load(&root, "map"), "after");
}

#[test]
fn guarded_maintenance() {
    let (_temp, root) = repo();
    save(&root, ".gitignore", "cache");
    let record = run(&root, "worktree", json!({"name":"side"})).unwrap();
    let side = Path::new(record["path"].as_str().unwrap());
    let rev = revision(&root, "HEAD").unwrap();
    let args = json!({"confirmed":true,"rev":rev,"name":"side","path":side});
    assert!(run(side, "removeWorkspace", args.clone()).is_err());
    assert!(run(&root, "deleteBranch", args.clone()).is_err());
    assert!(run(
        &root,
        "removeWorkspace",
        json!({"confirmed":true,"name":"main","path":root,"rev":rev})
    )
    .is_err());
    with_agent(side, || {
        assert!(run(&root, "removeWorkspace", args.clone()).is_err());
        Ok(Value::Null)
    })
    .unwrap();
    let mut busy = args.clone();
    busy["activeRoots"] = json!([side]);
    assert!(run(&root, "removeWorkspace", busy).is_err());
    query(&root, &["worktree", "lock", side.to_str().unwrap()]).unwrap();
    assert!(run(&root, "removeWorkspace", args.clone()).is_err());
    query(&root, &["worktree", "unlock", side.to_str().unwrap()]).unwrap();
    let preview = json!({"name":"side","path":side,"rev":rev});
    run(&root, "checkWorkspace", preview.clone()).unwrap();
    assert!(side.exists());
    assert!(run(&root, "removeWorkspace", preview.clone()).is_err());
    fs::write(side.join(".gitignore"), "changed").unwrap();
    assert!(run(&root, "checkWorkspace", preview.clone()).is_err());
    query(side, &["add", ".gitignore"]).unwrap();
    assert!(run(&root, "checkWorkspace", preview.clone()).is_err());
    query(side, &["restore", "--staged", "--worktree", ".gitignore"]).unwrap();
    for path in ["cache", "notes"] {
        fs::write(side.join(path), "keep").unwrap();
        assert!(run(&root, "checkWorkspace", preview.clone()).is_err());
        let error = run(&root, "removeWorkspace", args.clone()).unwrap_err();
        assert!(error.contains(path), "{error}");
        assert_eq!(load(side, path), "keep");
        fs::remove_file(side.join(path)).unwrap();
    }
    let cp = run(side, "checkpoint", json!({})).unwrap();
    run(&root, "removeWorkspace", args.clone()).unwrap();
    assert!(!side.exists());
    assert_eq!(checkpoint::list(&root).unwrap()[0]["id"], cp["id"]);
    run(&root, "deleteBranch", args).unwrap();
}

#[test]
fn retain_unmerged_and_ignored() {
    let (_temp, root) = repo();
    save(&root, ".gitignore", "cache");
    let test = run(&root, "worktree", json!({"name":"test"})).unwrap();
    let side = Path::new(test["path"].as_str().unwrap());
    fs::write(side.join("cache"), "published").unwrap();
    query(side, &["add", "-f", "cache"]).unwrap();
    query(side, &["commit", "-m", "publish"]).unwrap();
    let rev = revision(side, "HEAD").unwrap();
    let args = json!({"name":"test","rev":rev,"confirmed":true,"path":side,"from":"other"});
    run(&root, "removeWorkspace", args.clone()).unwrap();
    assert!(run(&root, "deleteBranch", args.clone()).is_err());
    let other = run(&root, "worktree", json!({"name":"other"})).unwrap();
    let path = Path::new(other["path"].as_str().unwrap());
    fs::write(path.join("cache"), "private").unwrap();
    assert!(run(path, "switchBranch", args).is_err());
    assert_eq!(load(path, "cache"), "private");
}

#[test]
fn switch_and_prune_missing() {
    let (temp, root) = repo();
    save(&root, "map", "base");
    let rev = revision(&root, "HEAD").unwrap();
    query(&root, &["branch", "backup"]).unwrap();
    let row = run(&root, "worktree", json!({"name":"test"})).unwrap();
    let path = Path::new(row["path"].as_str().unwrap());
    let args = json!({"confirmed":true,"name":"backup","path":path,"rev":rev,"from":"test"});
    run(path, "switchBranch", args.clone()).unwrap();
    assert_eq!(
        query(path, &["branch", "--show-current"]).unwrap(),
        "backup"
    );
    assert!(run(&root, "pruneWorkspace", args.clone()).is_err());
    fs::rename(path, temp.path().join("offline")).unwrap();
    run(&root, "pruneWorkspace", args).unwrap();
    assert_eq!(status::trees(&root).unwrap().len(), 1);
}

#[test]
fn unborn_and_ignored() {
    let (_temp, root) = repo();
    let before = run(&root, "checkpoint", json!({})).unwrap();
    assert_eq!(run(&root, "history", json!({})).unwrap(), json!([]));
    fs::write(root.join(".gitignore"), "cache/\n").unwrap();
    fs::create_dir(root.join("cache")).unwrap();
    fs::write(root.join("cache/data"), "keep").unwrap();
    fs::write(root.join("first"), "added").unwrap();
    let files = run(&root, "files", json!({})).unwrap();
    assert_eq!(files, json!([".gitignore", "first"]));
    let info = run(&root, "status", json!({})).unwrap();
    assert_eq!(info["checkpoints"][0]["id"], before["id"]);
    assert_eq!(info["changes"].as_array().unwrap().len(), 2);
    run(&root, "restore", before).unwrap();
    assert_eq!(load(&root, "cache/data"), "keep");
    assert!(!root.join("first").exists());
    assert!(!root.join(".gitignore").exists());
}

#[test]
fn restores_index_and_working_files() {
    let (_temp, root) = repo();
    save(&root, "scene", "base");
    fs::write(root.join("scene"), "index").unwrap();
    query(&root, &["add", "scene"]).unwrap();
    fs::write(root.join("scene"), "working").unwrap();
    fs::write(root.join("notes"), "local").unwrap();
    let before = run(&root, "checkpoint", json!({"message":"before task"})).unwrap();
    let rev = format!("refs/worktree/shed/{}", before["id"].as_str().unwrap());
    assert_eq!(
        run(&root, "changedPaths", json!({"rev":rev,"working":true})).unwrap(),
        json!([])
    );
    assert_eq!(query(&root, &["show", ":scene"]).unwrap(), "index");
    assert_eq!(load(&root, "scene"), "working");
    fs::write(root.join("scene"), "wrong").unwrap();
    query(&root, &["add", "scene"]).unwrap();
    fs::remove_file(root.join("notes")).unwrap();
    fs::write(root.join("after"), "agent work").unwrap();
    assert_eq!(
        run(&root, "changedPaths", json!({"rev":rev,"working":true})).unwrap(),
        json!(["after", "notes", "scene"])
    );
    run(
        &root,
        "restore",
        json!({"id":before["id"],"paths":["notes"]}),
    )
    .unwrap();
    assert_eq!(load(&root, "notes"), "local");
    assert_eq!(load(&root, "scene"), "wrong");
    let result = run(&root, "restore", before.clone()).unwrap();
    assert_eq!(load(&root, "scene"), "working");
    assert_eq!(query(&root, &["show", ":scene"]).unwrap(), "index");
    assert!(!root.join("after").exists());
    run(&root, "restore", json!({"id":result["backup"]})).unwrap();
    assert_eq!(load(&root, "after"), "agent work");
    save(&root, "scene", "later");
    assert!(run(&root, "restore", before).is_err());
}

#[test]
fn empty_workspace_creation() {
    let (_temp, root) = repo();
    fs::write(root.join("pending"), "local").unwrap();
    let created = run(&root, "worktree", json!({"name":"draft","base":"main"})).unwrap();
    let work = Path::new(created["path"].as_str().unwrap());
    assert_eq!(run(work, "status", json!({})).unwrap()["branch"], "draft");
    assert!(!work.join("pending").exists());
    assert_eq!(load(&root, "pending"), "local");
}

#[test]
fn restore_preserves_ignored_parents_and_children() {
    let (_temp, root) = repo();
    save(&root, "map", "base");
    fs::create_dir(root.join("cache")).unwrap();
    fs::write(root.join("cache/x"), "checkpoint").unwrap();
    fs::write(root.join("art"), "checkpoint").unwrap();
    let cp = run(&root, "checkpoint", json!({})).unwrap();
    fs::remove_file(root.join("cache/x")).unwrap();
    fs::remove_dir(root.join("cache")).unwrap();
    fs::remove_file(root.join("art")).unwrap();
    fs::write(root.join(".gitignore"), "cache\nart/\n").unwrap();
    fs::write(root.join("cache"), "private").unwrap();
    fs::create_dir(root.join("art")).unwrap();
    fs::write(root.join("art/mesh"), "private").unwrap();
    fs::write(root.join("map"), "later").unwrap();
    for (paths, blocked) in [
        (vec!["cache/x"], "cache"),
        (vec!["cache"], "cache"),
        (vec!["art"], "art/mesh"),
    ] {
        let err = run(&root, "restore", json!({"id":cp["id"],"paths":paths})).unwrap_err();
        assert!(err.contains(blocked), "{err}");
    }
    let err = run(&root, "restore", cp.clone()).unwrap_err();
    assert!(err.contains("cache") && err.contains("art/mesh"), "{err}");
    assert_eq!(load(&root, "map"), "later");
    run(&root, "restore", json!({"id":cp["id"],"paths":["map"]})).unwrap();
    assert_eq!(load(&root, "map"), "base");
    assert_eq!(load(&root, "cache"), "private");
    assert_eq!(load(&root, "art/mesh"), "private");
}

#[test]
fn stash_checks_tracked_and_untracked_files() {
    let (_temp, root) = repo();
    save(&root, "map", "base");
    fs::write(root.join("asset"), "tracked addition").unwrap();
    query(&root, &["add", "asset"]).unwrap();
    fs::create_dir(root.join("cache")).unwrap();
    fs::write(root.join("cache/item"), "untracked addition").unwrap();
    fs::write(root.join("model"), "untracked addition").unwrap();
    run(&root, "stash", json!({})).unwrap();
    fs::write(root.join(".gitignore"), "asset\ncache\nmodel/\n").unwrap();
    fs::create_dir(root.join("model")).unwrap();
    let files = ["asset", "cache", "model/mesh"];
    for path in files {
        fs::write(root.join(path), "private").unwrap();
    }
    let err = run(&root, "stashApply", json!({"id":"stash@{0}"})).unwrap_err();
    for path in files {
        assert!(err.contains(path), "{err}");
        assert_eq!(load(&root, path), "private");
    }
    assert_eq!(
        query(&root, &["show", "stash@{0}:asset"]).unwrap(),
        "tracked addition"
    );
    assert_eq!(
        query(&root, &["show", "stash@{0}^3:cache/item"]).unwrap(),
        "untracked addition"
    );
}

#[test]
fn preserves_ignored_replacement() {
    let (_temp, root) = repo();
    fs::write(root.join("private"), "temporary").unwrap();
    let before = run(&root, "checkpoint", json!({})).unwrap();
    fs::write(root.join(".gitignore"), "private\n").unwrap();
    fs::write(root.join("private"), "secret").unwrap();
    assert!(run(&root, "restore", before).is_err());
    assert_eq!(load(&root, "private"), "secret");
}

#[test]
fn selective_commit_and_diff() {
    let (_temp, root) = repo();
    save(&root, "a file.txt", "start");
    fs::write(root.join("a file.txt"), "edited").unwrap();
    query(&root, &["add", "a file.txt"]).unwrap();
    fs::write(root.join("scene"), "untracked").unwrap();
    fs::write(root.join("sound.bin"), [1, 0, 2, 3]).unwrap();
    let untracked = run(&root, "diff", json!({"path":"scene"})).unwrap();
    assert!(
        untracked["text"].as_str().unwrap().contains("+untracked"),
        "{untracked}"
    );
    let binary = run(&root, "diff", json!({"path":"sound.bin"})).unwrap();
    assert_eq!(binary["binary"], true);
    run(
        &root,
        "commit",
        json!({"paths":["scene","sound.bin"],"message":"Add sound"}),
    )
    .unwrap();
    assert_eq!(query(&root, &["show", "HEAD:a file.txt"]).unwrap(), "start");
    let diff = run(&root, "diff", json!({"path":"a file.txt","staged":true})).unwrap();
    assert!(diff["text"].as_str().unwrap().contains("+edited"));
    let bin = run(&root, "file", json!({"path":"sound.bin","rev":"HEAD"})).unwrap();
    assert_eq!(bin["data"], "AQACAw==");
    query(&root, &["mv", "a file.txt", "other file.txt"]).unwrap();
    let status = run(&root, "open", json!({})).unwrap();
    assert!(status["changes"]
        .as_array()
        .unwrap()
        .iter()
        .any(|c| c["path"] == "other file.txt"));
    let history = run(&root, "history", json!({"all":true})).unwrap();
    assert_eq!(history[0]["parents"][0], history[1]["id"]);
    assert_eq!(history[0]["message"], "Add sound");
}

#[test]
fn preview_abort_and_continue_merge() {
    let (_temp, root) = repo();
    save(&root, "scene", "base");
    let tree = run(&root, "worktree", json!({"name":"fix-light"})).unwrap();
    let work = Path::new(tree["path"].as_str().unwrap());
    save(work, "scene", "their scene");
    let check = run(work, "checkpoint", json!({})).unwrap();
    assert_ne!(check["id"], Value::Null);
    save(&root, "scene", "my scene");
    let args = json!({"rev":"fix-light"});
    let preview = run(&root, "mergePreview", args.clone()).unwrap();
    assert_eq!(preview["conflicts"], json!(["scene"]));
    assert_eq!(load(&root, "scene"), "my scene");
    assert!(run(&root, "merge", args.clone()).is_err());
    let info = run(&root, "status", json!({})).unwrap();
    assert_eq!(info["operation"], "merge");
    assert_eq!(info["changes"][0]["conflict"], true);
    assert_eq!(info["checkpoints"], json!([]));
    let conflict = run(&root, "checkpoint", json!({})).unwrap();
    let before = load(&root, "scene");
    let stages = query(&root, &["ls-files", "-u", "-z"]).unwrap();
    run(&root, "resolve", json!({"path":"scene","side":"ours"})).unwrap();
    run(&root, "restore", conflict.clone()).unwrap();
    assert_eq!(load(&root, "scene"), before);
    assert_eq!(query(&root, &["ls-files", "-u", "-z"]).unwrap(), stages);
    run(&root, "resolve", json!({"path":"scene","side":"theirs"})).unwrap();
    run(
        &root,
        "restore",
        json!({"id":conflict["id"],"paths":["scene"]}),
    )
    .unwrap();
    assert_eq!(load(&root, "scene"), before);
    assert_eq!(query(&root, &["ls-files", "-u", "-z"]).unwrap(), stages);
    assert_eq!(info["worktrees"].as_array().unwrap().len(), 2);
    run(&root, "abort", json!({})).unwrap();
    assert_eq!(load(&root, "scene"), "my scene");
    assert!(run(&root, "restore", conflict).is_err());
    assert!(run(&root, "merge", args).is_err());
    run(&root, "resolve", json!({"path":"scene","side":"theirs"})).unwrap();
    run(&root, "continue", json!({})).unwrap();
    assert_eq!(load(&root, "scene"), "their scene");
}

#[test]
fn shared_revision_checks_both_clones_before_advancing() {
    let (temp, root) = repo();
    save(&root, "scene", "base");
    let origin = temp.path().join("origin.git");
    std::fs::create_dir(&origin).unwrap();
    query(&origin, &["init", "--bare", "-b", "main"]).unwrap();
    query(
        &root,
        &["remote", "add", "origin", origin.to_str().unwrap()],
    )
    .unwrap();
    let check =
        |at: &Path, branch: &str| run(at, "sharedRevision", json!({"name":branch})).unwrap();
    assert_eq!(check(&root, "main")["source"], "missing");
    run(&root, "push", json!({})).unwrap();
    let clone = |dir: &str| {
        let dest = temp.path().join(dir);
        run(&dest, "clone", json!({"url":origin})).unwrap();
        identity(&dest);
        dest
    };
    let a = clone("sender");
    let b = clone("recipient");
    let review = || {
        let mut v = check(&b, "main");
        v["name"] = json!("main");
        v
    };
    assert_eq!(review()["relation"], "same");
    save(&a, "scene", "two");
    run(&a, "push", json!({})).unwrap();
    let old = review();
    assert_eq!(old["relation"], "behind");
    assert_eq!(old["count"], 1);
    assert_eq!(load(&b, "scene"), "base");
    save(&a, "scene", "three");
    run(&a, "push", json!({})).unwrap();
    let advance = |params: Value| run(&b, "advanceShared", params);
    assert!(advance(old.clone()).is_err());
    let fresh = review();
    fs::write(b.join("scene"), "local changes").unwrap();
    assert!(advance(fresh.clone()).is_err());
    assert_eq!(review()["dirty"], true);
    assert_eq!(load(&b, "scene"), "local changes");
    let copy = run(
        &b,
        "worktree",
        json!({"name":"review","base":fresh["target"]}),
    )
    .unwrap();
    assert_eq!(
        load(Path::new(copy["path"].as_str().unwrap()), "scene"),
        "three"
    );
    assert_eq!(load(&b, "scene"), "local changes");
    fs::write(b.join("scene"), "base").unwrap();
    fs::write(b.join("note"), "untracked").unwrap();
    assert!(advance(fresh.clone()).is_err());
    fs::remove_file(b.join("note")).unwrap();
    fs::rename(&origin, temp.path().join("offline")).unwrap();
    let cached = review();
    assert_eq!(cached["source"], "offline");
    assert_eq!(cached["target"], fresh["target"]);
    assert!(advance(fresh.clone()).is_err());
    fs::rename(temp.path().join("offline"), &origin).unwrap();
    with_agent(&b, || {
        assert!(advance(fresh.clone()).is_err());
        Ok(Value::Null)
    })
    .unwrap();
    advance(fresh.clone()).unwrap();
    assert_eq!(load(&b, "scene"), "three");
    let pinned = run(
        &b,
        "sharedRevision",
        json!({"name":"main","expected":old["target"]}),
    )
    .unwrap();
    assert_eq!(pinned["relation"], "ahead");
    assert_eq!(pinned["target"], old["target"]);
    assert!(run(&b, "sharedRevision", json!({"name":"--help"})).is_err());
    assert!(run(
        &b,
        "sharedRevision",
        json!({"name":"main","expected":"HEAD"})
    )
    .is_err());
    save(&b, "scene", "mine");
    assert_eq!(review()["relation"], "ahead");
    save(&a, "scene", "theirs");
    run(&a, "push", json!({})).unwrap();
    let split = review();
    assert_eq!(split["relation"], "different");
    assert!(advance(split).is_err());
    assert_eq!(load(&b, "scene"), "mine");
    query(&a, &["push", "origin", "HEAD:refs/heads/levels/new"]).unwrap();
    let pushed = check(&b, "levels/new");
    assert_eq!(pushed["source"], "live");
    query(
        &a,
        &["push", "--force", "origin", "HEAD~2:refs/heads/levels/new"],
    )
    .unwrap();
    let restored = run(
        &b,
        "sharedRevision",
        json!({"name":"levels/new","expected":pushed["target"]}),
    )
    .unwrap();
    assert_eq!(restored["target"], pushed["target"]);
    assert_ne!(restored["pushed"], pushed["target"]);
    let unrelated = run(
        &b,
        "sharedRevision",
        json!({"name":"levels/new","expected":revision(&b,"HEAD").unwrap()}),
    )
    .unwrap();
    assert!(unrelated["target"].is_null());
    query(&a, &["push", "origin", "--delete", "levels/new"]).unwrap();
    let deleted = check(&b, "levels/new");
    assert_eq!(deleted["source"], "missing");
    assert_eq!(deleted["target"], restored["pushed"]);
    assert!(run(
        &b,
        "worktree",
        json!({"name":"levels/new","base":"origin/levels/new","expected":deleted["target"]})
    )
    .is_err());
}

#[test]
fn shared_ref_conflict_and_network_timeout() {
    let (temp, root) = repo();
    save(&root, "map", "base");
    let remote = temp.path().join("remote.git");
    std::fs::create_dir(&remote).unwrap();
    query(&remote, &["init", "--bare", "-b", "main"]).unwrap();
    query(
        &root,
        &["remote", "add", "origin", remote.to_str().unwrap()],
    )
    .unwrap();
    query(&root, &["push", "origin", "HEAD:refs/heads/levels"]).unwrap();
    query(&remote, &["update-ref", "-d", "refs/heads/levels"]).unwrap();
    let head = revision(&root, "HEAD").unwrap();
    query(&remote, &["update-ref", "refs/heads/levels/new", &head]).unwrap();
    let result = run(&root, "sharedRevision", json!({"name":"levels/new"})).unwrap();
    assert_eq!(result["source"], "refs");
    assert_eq!(revision(&root, "refs/remotes/origin/levels").unwrap(), head);
}

#[test]
fn peer_handoff() {
    let (temp, root) = repo();
    save(&root, "scene", "start");
    assert!(run(&root, "push", json!({})).is_err());
    let remote = temp.path().join("remote.git");
    fs::create_dir(&remote).unwrap();
    query(&remote, &["init", "--bare", "-b", "main"]).unwrap();
    query(
        &root,
        &["remote", "add", "origin", remote.to_str().unwrap()],
    )
    .unwrap();
    run(&root, "push", json!({})).unwrap();
    let peer = temp.path().join("peer");
    run(&peer, "clone", json!({"url":remote})).unwrap();
    identity(&peer);
    let tree = run(&root, "worktree", json!({"name":"new-level"})).unwrap();
    let sender = Path::new(tree["path"].as_str().unwrap());
    save(sender, "scene", "new level");
    run(sender, "push", json!({})).unwrap();
    run(&peer, "fetch", json!({})).unwrap();
    let tree = run(
        &peer,
        "worktree",
        json!({"name":"new-level","base":"origin/new-level"}),
    )
    .unwrap();
    let receiver = Path::new(tree["path"].as_str().unwrap());
    assert_eq!(load(receiver, "scene"), "new level");
    assert_eq!(
        run(receiver, "status", json!({})).unwrap()["upstream"],
        "origin/new-level"
    );
    save(receiver, "scene", "peer edits");
    run(receiver, "push", json!({})).unwrap();
    run(sender, "pull", json!({})).unwrap();
    assert_eq!(load(sender, "scene"), "peer edits");
    let head = revision(sender, "HEAD").unwrap();
    fs::write(sender.join(".gitignore"), "props").unwrap();
    fs::write(sender.join("props"), "private").unwrap();
    save(receiver, "props", "remote model");
    run(receiver, "push", json!({})).unwrap();
    let error = run(sender, "pull", json!({})).unwrap_err();
    assert!(error.contains("props"), "{error}");
    assert_eq!(revision(sender, "HEAD").unwrap(), head);
    assert_eq!(load(sender, "props"), "private");
}

#[test]
fn ignored_file_and_directory_collisions() {
    let (_temp, root) = repo();
    save(&root, "map", "base");
    let tree = run(&root, "worktree", json!({"name":"update"})).unwrap();
    let other = Path::new(tree["path"].as_str().unwrap());
    fs::create_dir(other.join("art")).unwrap();
    for path in ["config", "cache", "art/mesh"] {
        fs::write(other.join(path), "incoming").unwrap();
    }
    run(
        other,
        "commit",
        json!({"message":"update","paths":["config","cache","art/mesh"]}),
    )
    .unwrap();
    save(&root, ".gitignore", "config\ncache/\nart\n");
    fs::create_dir(root.join("cache")).unwrap();
    let files = ["config", "cache/local", "art"];
    for path in files {
        fs::write(root.join(path), "private").unwrap()
    }
    let head = revision(&root, "HEAD").unwrap();
    for op in ["merge", "cherryPick", "rebase"] {
        let error = run(&root, op, json!({"rev":"update"})).unwrap_err();
        for path in files {
            assert!(error.contains(path), "{op}: {error}");
            assert_eq!(load(&root, path), "private");
        }
        assert_eq!(revision(&root, "HEAD").unwrap(), head);
        assert!(status::operation(&root).unwrap().is_none());
    }
}

#[test]
fn ignored_file_in_replayed_commit() {
    let (_temp, root) = repo();
    save(&root, "map", "base");
    let tree = run(&root, "worktree", json!({"name":"update"})).unwrap();
    save(
        Path::new(tree["path"].as_str().unwrap()),
        "level",
        "upstream",
    );
    save(&root, "scratch", "temporary");
    query(&root, &["rm", "scratch"]).unwrap();
    query(&root, &["commit", "-m", "drop scratch"]).unwrap();
    save(&root, ".gitignore", "scratch\n");
    fs::write(root.join("scratch"), "keep").unwrap();
    let error = run(&root, "rebase", json!({"rev":"update"})).unwrap_err();
    assert!(error.contains("scratch"), "{error}");
    assert_eq!(load(&root, "scratch"), "keep");
    assert!(status::operation(&root).unwrap().is_none());
}

#[test]
fn rejects_unsafe_arguments() {
    let (_temp, root) = repo();
    for path in [
        "../outside",
        ".git/config",
        "C:/temp/file",
        "dir/../x",
        "file:stream",
        "./.git/config",
        "dir\\..\\x",
        "/root",
    ] {
        assert!(run(&root, "file", json!({"path":path})).is_err());
    }
    assert!(run(&root, "branch", json!({"name":"--help"})).is_err());
    assert!(run(&root, "mergePr", json!({"id":"--help"})).is_err());
    assert!(run(&root, "createPr", json!({"title":""})).is_err());
    assert!(run(&root, "clone", json!({"url":"ext::command"})).is_err());
    assert!(run(&root, "restore", json!({"id":"../HEAD"})).is_err());
}

#[test]
fn local_lfs_preview() {
    let (_temp, root) = repo();
    if query(&root, &["lfs", "version"]).is_err() {
        return;
    }
    query(&root, &["lfs", "install", "--local"]).unwrap();
    run(&root, "lfsTrack", json!({"pattern":"*.bin"})).unwrap();
    fs::write(root.join("data.bin"), [1, 2, 3, 4]).unwrap();
    run(
        &root,
        "commit",
        json!({"paths":[".gitattributes","data.bin"],"message":"Add binary"}),
    )
    .unwrap();
    let pointer = run(&root, "file", json!({"path":"data.bin","rev":"HEAD"})).unwrap();
    assert!(pointer["size"].as_u64().unwrap() > 4);
    let data = run(
        &root,
        "file",
        json!({"path":"data.bin","rev":"HEAD","lfs":true}),
    )
    .unwrap();
    assert_eq!(data["data"], "AQIDBA==");
    let args = json!({"sha":revision(&root,"HEAD").unwrap(),"branch":"main","approved":true});
    let preview = primary::prepare(&root, &args).unwrap();
    assert_eq!(
        fs::read(preview.path().join("files/data.bin")).unwrap(),
        [1, 2, 3, 4]
    );
    let raw = query(&root, &["show", "HEAD:data.bin"]).unwrap();
    let (oid, _) = lfs_pointer(raw.as_bytes()).unwrap().unwrap();
    let cache = root
        .join(".git/lfs/objects")
        .join(&oid[..2])
        .join(&oid[2..4])
        .join(oid);
    fs::write(&cache, [0, 0, 0, 0]).unwrap();
    assert!(primary::prepare(&root, &args).is_err());
    fs::remove_file(cache).unwrap();
    assert!(primary::prepare(&root, &args).is_err());
}

#[test]
fn stash_cherry_pick_and_rebase() {
    let (_temp, root) = repo();
    save(&root, "main", "initial");
    fs::write(root.join("local"), "notes").unwrap();
    run(&root, "stash", json!({"message":"later"})).unwrap();
    assert!(!root.join("local").exists());
    let stash = run(&root, "status", json!({})).unwrap()["stashes"][0].clone();
    run(&root, "stashApply", stash).unwrap();
    assert_eq!(load(&root, "local"), "notes");
    run(&root, "branch", json!({"name":"edit"})).unwrap();
    let tree = run(&root, "worktree", json!({"name":"edit","existing":true})).unwrap();
    let other = Path::new(tree["path"].as_str().unwrap());
    save(other, "level", "feature");
    save(&root, "base", "base");
    run(other, "rebase", json!({"rev":"main"})).unwrap();
    assert_eq!(load(other, "base"), "base");
    run(&root, "cherryPick", json!({"rev":"edit"})).unwrap();
    assert_eq!(load(&root, "level"), "feature");
    let paths = run(&root, "changedPaths", json!({"rev":"HEAD"})).unwrap();
    assert_eq!(paths, json!(["level"]));
}
#[test]
fn suspend_roundtrip() {
    let (_temp, root) = repo();
    save(&root, ".gitignore", ".godot/");
    save(&root, "dish", "original");
    let tree = run(&root, "worktree", json!({"name":"soup"})).unwrap();
    let side = Path::new(tree["path"].as_str().unwrap());
    fs::write(side.join("dish"), "staged").unwrap();
    query(side, &["add", "dish"]).unwrap();
    fs::write(side.join("dish"), "working").unwrap();
    fs::write(side.join("note"), "untracked").unwrap();
    fs::create_dir_all(side.join(".godot/imported")).unwrap();
    fs::write(side.join(".godot/imported/art"), "ignored").unwrap();
    run(side, "cancelUsage", json!({"id":"early"})).unwrap();
    assert_eq!(
        run(side, "workspaceUsage", json!({"id":"early"})).unwrap_err(),
        "Scan cancelled"
    );
    let usage = run(side, "workspaceUsage", json!({})).unwrap();
    assert_eq!(usage["caches"][0]["size"], 7);
    for path in [".godot/imported", "../.godot/imported", "dish"] {
        assert!(run(
            side,
            "recycleCache",
            json!({"confirmed":true,"path":path,"size":77})
        )
        .is_err());
    }
    query(side, &["add", "-f", ".godot/imported/art"]).unwrap();
    assert!(run(side, "workspaceUsage", json!({})).unwrap()["caches"]
        .as_array()
        .unwrap()
        .is_empty());
    query(side, &["restore", "--staged", ".godot/imported/art"]).unwrap();
    let mut args =
        json!({"name":"soup","path":side,"rev":revision(side,"HEAD").unwrap(),"confirmed":true});
    let parked = run(&root, "suspendWorkspace", args.clone()).unwrap();
    assert!(!side.exists());
    args["path"] = parked["text"].clone();
    fs::create_dir(side).unwrap();
    assert!(run(&root, "resumeWorkspace", args.clone()).is_err());
    fs::remove_dir(side).unwrap();
    run(&root, "resumeWorkspace", args).unwrap();
    assert_eq!(load(side, "note"), "untracked");
    assert_eq!(load(side, "dish"), "working");
    assert_eq!(load(side, ".godot/imported/art"), "ignored");
    assert_eq!(query(side, &["show", ":dish"]).unwrap(), "staged");
    assert_eq!(checkpoint::list(side).unwrap().len(), 1);
}

#[test]
fn missing_upstream_and_submodules() {
    let (_temp, root) = repo();
    save(&root, "item", "initial");
    query(
        &root,
        &["remote", "add", "origin", "https://example.invalid/project"],
    )
    .unwrap();
    query(&root, &["update-ref", "refs/remotes/origin/main", "HEAD"]).unwrap();
    query(&root, &["branch", "--set-upstream-to", "origin/main"]).unwrap();
    assert_eq!(status::info(&root).unwrap()["upstream"], "origin/main");
    query(&root, &["update-ref", "-d", "refs/remotes/origin/main"]).unwrap();
    assert_eq!(status::info(&root).unwrap()["upstream"], "");
    let tree = workspace(&root, &json!({"name":"nested"})).unwrap();
    let target = Path::new(field(&tree, "path").unwrap());
    query(target, &["branch", "--set-upstream-to", "main"]).unwrap();
    assert_eq!(status::info(target).unwrap()["upstream"], "");
    let rev = revision(&root, "HEAD").unwrap();
    query(
        target,
        &[
            "update-index",
            "--add",
            "--cacheinfo",
            "160000",
            &rev,
            "module",
        ],
    )
    .unwrap();
    for op in ["checkWorkspace", "suspendWorkspace"] {
        assert!(run(
            &root,
            op,
            json!({"name":"nested","path":target,"rev":rev,"confirmed":true})
        )
        .unwrap_err()
        .contains("submodules"));
    }
    assert!(checkpoint::list(target).unwrap().is_empty());
}

#[test]
fn distinguish_missing_and_ambiguous_remotes() {
    let (_dir, root) = repo();
    let address = || run(&root, "remoteUrl", json!({})).unwrap();
    let nested = root.join("nested");
    fs::create_dir(&nested).unwrap();
    assert!(run(&nested, "remoteUrl", json!({}))
        .unwrap_err()
        .contains("root"));
    assert_eq!(address(), "");
    query(&root, &["config", "remote.orphan.prune", "true"]).unwrap();
    assert_eq!(address(), json!({"choices":[]}));
    query(&root, &["config", "--unset", "remote.orphan.prune"]).unwrap();
    query(&root, &["remote", "add", "first", "file:///example"]).unwrap();
    assert_eq!(address(), json!({"choices":[]}));
    let url = "https://studio.example/game.git";
    query(
        &root,
        &[
            "remote",
            "set-url",
            "first",
            "https://studio.example/upstream.git",
        ],
    )
    .unwrap();
    assert_eq!(address(), "https://studio.example/upstream.git");
    query(&root, &["remote", "add", "second", url]).unwrap();
    let choices = json!({"choices":["https://studio.example/upstream.git",url]});
    assert_eq!(address(), choices);
    save(&root, "note", "work");
    query(&root, &["checkout", "--detach"]).unwrap();
    assert_eq!(address(), choices);
    query(
        &root,
        &[
            "remote",
            "set-url",
            "second",
            "https://user:pass@studio.example/game.git",
        ],
    )
    .unwrap();
    assert_eq!(address(), choices);
}

#[test]
fn preserve_ssh_addresses() {
    let (_dir, root) = repo();
    query(
        &root,
        &[
            "remote",
            "add",
            "origin",
            "ssh://git@studio.example/srv/repo.git",
        ],
    )
    .unwrap();
    for remote in [
        "ssh://git@studio.example/srv/repo.git",
        "ssh://git@studio.example:2222/srv/repo.git",
        "git@studio.example:/srv/repo.git",
    ] {
        query(&root, &["remote", "set-url", "origin", remote]).unwrap();
        assert_eq!(run(&root, "remoteUrl", json!({})).unwrap(), remote);
    }
}

#[test]
fn local_clones_can_overlap() {
    let (temp, repo) = repo();
    save(&repo, "scene", "shared");
    let barrier = std::sync::Barrier::new(2);
    std::thread::scope(|s| {
        for name in ["one", "two"] {
            let dest = temp.path().join(name);
            let args = json!({"url":repo});
            let gate = &barrier;
            s.spawn(move || {
                gate.wait();
                run(&dest, "clone", args).unwrap();
                assert_eq!(load(&dest, "scene"), "shared");
            });
        }
    });
}

#[test]
fn shared_test_only_prepares_the_pushed_version() {
    let (temp, root) = repo();
    save(&root, "scene", "base");
    let origin = temp.path().join("origin.git");
    fs::create_dir(&origin).unwrap();
    query(&origin, &["init", "--bare", "-b", "main"]).unwrap();
    query(
        &root,
        &["remote", "add", "origin", origin.to_str().unwrap()],
    )
    .unwrap();
    run(&root, "push", json!({})).unwrap();
    let destination = temp.path().join("recipient");
    run(&destination, "clone", json!({"url":origin})).unwrap();
    let a = root.as_path();
    let b = destination.as_path();
    query(a, &["switch", "-c", "playtest"]).unwrap();
    save(a, "scene", "shared");
    query(
        b,
        &[
            "remote",
            "add",
            "fork",
            "https://user:example@host.test/team/fork.git",
        ],
    )
    .unwrap();
    assert_eq!(
        remote_address(b, "fork"),
        json!("https://host.test/team/fork.git")
    );
    query(b, &["config", "branch.playtest.remote", "origin"]).unwrap();
    query(
        b,
        &["config", "branch.playtest.merge", "refs/heads/another"],
    )
    .unwrap();
    let mut args = json!({"branch":"playtest","shared":true});
    assert!(run(b, "sharedPreview", args.clone()).is_err());
    query(a, &["push", "origin", "playtest"]).unwrap();
    fs::write(b.join("scene"), "keep draft").unwrap();
    run(b, "cancelPreview", json!({"id":"early-test"})).unwrap();
    assert!(run(
        b,
        "sharedPreview",
        json!({"id":"early-test","branch":"playtest"})
    )
    .unwrap_err()
    .contains("cancelled"));
    let hooks = b.join(".git/hooks");
    fs::create_dir_all(&hooks).unwrap();
    let hook = hooks.join("reference-transaction");
    fs::write(&hook, "#!/bin/sh\nexit 1\n").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
    }
    let review = run(b, "sharedPreview", args.clone()).unwrap();
    fs::remove_file(hook).unwrap();
    args["sha"] = review["local"]["sha"].clone();
    args["tracking"] = review["tracking"].clone();
    assert!(primary::prepare(b, &args).is_err());
    args["approved"] = json!(true);
    let test = primary::prepare(b, &args).unwrap();
    assert_eq!(load(&test.path().join("files"), "scene"), "shared");
    assert_eq!(load(b, "scene"), "keep draft");
    assert!(query(b, &["rev-parse", "--verify", "refs/heads/playtest"]).is_err());
    save(a, "scene", "new version");
    query(a, &["push", "origin", "playtest"]).unwrap();
    query(b, &["fetch", "origin"]).unwrap();
    let pinned = primary::prepare(b, &args).unwrap();
    assert_eq!(load(&pinned.path().join("files"), "scene"), "shared");
    run(b, "sharedPreview", args.clone()).unwrap();
    assert!(primary::prepare(b, &args).is_err());
    query(a, &["push", "origin", "--delete", "playtest"]).unwrap();
    assert!(run(b, "sharedPreview", args.clone())
        .unwrap_err()
        .contains("push it first"));
    query(
        b,
        &[
            "remote",
            "set-url",
            "origin",
            temp.path().join("offline").to_str().unwrap(),
        ],
    )
    .unwrap();
    assert!(run(b, "sharedPreview", args)
        .unwrap_err()
        .contains("verify the pushed version"));
    assert_eq!(load(b, "scene"), "keep draft");
}

#[test]
fn send_selected_revision_to_a_bare_remote() {
    let (temp, root) = repo();
    let remote = temp.path().join("shared.git");
    query(
        &root,
        &["init", "--bare", "-b", "main", remote.to_str().unwrap()],
    )
    .unwrap();
    query(
        &root,
        &["remote", "add", "origin", remote.to_str().unwrap()],
    )
    .unwrap();
    fs::write(root.join("scene.gd"), "test").unwrap();
    fs::write(root.join("draft.txt"), "draft").unwrap();
    query(&root, &["add", "draft.txt"]).unwrap();
    let inspect = || run(&root, "sendInspect", json!({"branch":"main"})).unwrap();
    let s = inspect();
    let mut args = json!({"branch":"main","stamp":s["stamp"],"paths":["scene.gd"],"message":"Adjust lamps","id":"send-revision-test"});
    let selection = run(&root, "sendSelection", args.clone()).unwrap();
    args["token"] = selection["token"].clone();
    assert!(run(&root, "sendCommit", args.clone()).is_err());
    args["approved"] = json!(true);
    fs::write(root.join("scene.gd"), "edit").unwrap();
    assert!(run(&root, "sendCommit", args.clone()).is_err());
    fs::write(root.join("scene.gd"), "test").unwrap();
    run(&root, "sendCommit", args.clone()).unwrap();
    assert_eq!(
        query(&root, &["diff", "--cached", "--name-only"]).unwrap(),
        "draft.txt"
    );
    let scope = inspect();
    args["stamp"] = scope["stamp"].clone();
    let check = |mut request: Value| {
        request["id"] = json!("history-revision-test");
        run(&root, "sendReview", request).unwrap()
    };
    assert!(run(&root, "sendReview", args.clone()).is_err());
    let review = check(args.clone());
    assert_eq!(review["state"], "new");
    assert_eq!(review["files"], json!(["scene.gd"]));
    assert!(run(&root, "sendVerify", args.clone()).is_err());
    assert!(run(&root, "sendPush", args.clone()).is_err());
    args["target"] = review["target"].clone();
    primary::cancel("send-revision-test").unwrap();
    assert!(run(&root, "sendPush", args.clone()).is_err());
    run(&root, "sendPush", args.clone()).unwrap();
    assert_eq!(
        run(&root, "status", json!({})).unwrap()["upstream"],
        "origin/main"
    );
    assert_eq!(
        query(&remote, &["ls-tree", "--name-only", "HEAD"]).unwrap(),
        "scene.gd"
    );
    args["stamp"] = inspect()["stamp"].clone();
    run(&root, "sendVerify", args.clone()).unwrap();
    assert_eq!(load(&root, "draft.txt"), "draft");
    let peer = temp.path().join("peer");
    query(
        &root,
        &["clone", remote.to_str().unwrap(), peer.to_str().unwrap()],
    )
    .unwrap();
    identity(&peer);
    save(&peer, "scene.gd", "other");
    query(&peer, &["push"]).unwrap();
    assert!(run(&root, "sendVerify", args.clone()).is_err());
    assert!(run(&root, "sendPush", args.clone()).is_err());
    let review = check(args.clone());
    assert_eq!(review["state"], "behind");
    args["target"] = review["target"].clone();
    assert!(run(&root, "sendPull", args.clone()).is_err());
    assert_eq!(load(&root, "scene.gd"), "test");
    save(&root, "scene.gd", "local");
    assert!(run(&root, "sendPush", args.clone()).is_err());
    args["stamp"] = inspect()["stamp"].clone();
    assert_eq!(check(args.clone())["state"], "different");
    assert!(run(&root, "sendPush", args).is_err());
    assert_eq!(query(&remote, &["show", "HEAD:scene.gd"]).unwrap(), "other");
    query(
        &root,
        &[
            "remote",
            "set-url",
            "--push",
            "origin",
            "https://secret@demo.invalid/other.git",
        ],
    )
    .unwrap();
    let failure = run(&root, "sendInspect", json!({"branch":"main"})).unwrap_err();
    assert!(!failure.contains("secret"));
}

#[test]
fn send_new_branch_only_reviews_new_history_and_renames() {
    let (temp, root) = repo();
    let remote = temp.path().join("team.git");
    query(
        &root,
        &["init", "--bare", "-b", "main", remote.to_str().unwrap()],
    )
    .unwrap();
    query(
        &root,
        &["remote", "add", "origin", remote.to_str().unwrap()],
    )
    .unwrap();
    save(&root, "scene.gd", "day");
    save(&root, "unchanged.tscn", "restaurant");
    query(&root, &["push", "-u", "origin", "main"]).unwrap();
    let peer = temp.path().join("peer");
    query(
        &root,
        &["clone", remote.to_str().unwrap(), peer.to_str().unwrap()],
    )
    .unwrap();
    identity(&peer);
    save(&peer, "new.tscn", "additional kitchen");
    query(&peer, &["push"]).unwrap();
    query(&root, &["switch", "-c", "lamps"]).unwrap();
    query(&root, &["mv", "scene.gd", "lighting.gd"]).unwrap();
    let inspect = || run(&root, "sendInspect", json!({"branch":"lamps"})).unwrap();
    let mut args = json!({"branch":"lamps","stamp":inspect()["stamp"],"paths":["lighting.gd"],"message":"Rename scene","approved":true});
    args["token"] = run(&root, "sendSelection", args.clone()).unwrap()["token"].clone();
    fs::write(root.join("scene.gd"), "new scene").unwrap();
    assert!(run(&root, "sendCommit", args.clone()).is_err());
    fs::remove_file(root.join("scene.gd")).unwrap();
    run(&root, "sendCommit", args.clone()).unwrap();
    args["stamp"] = inspect()["stamp"].clone();
    let tip = revision(&peer, "HEAD").unwrap();
    let local = revision(&root, "HEAD").unwrap();
    let tracking = revision(&root, "refs/remotes/origin/main").unwrap();
    let id = "history-branch-check";
    args["id"] = json!(id);
    args["preflight"] = json!(true);
    let preflight = run(&root, "sendReview", args.clone()).unwrap();
    assert_eq!(preflight, json!({"state":"new"}));
    assert!(revision(&root, &tip).is_err());
    args["preflight"] = json!(false);
    let cancelled = std::cell::Cell::new(None);
    let stopped = run_with_progress(&root, "sendReview", args.clone(), &|stage, percent| {
        if stage == "Downloading branch history" {
            query(
                &root,
                &[
                    "config",
                    "remote.origin.uploadpack",
                    "sh -c 'echo Receiving objects: 15% >&2; sleep 30'",
                ],
            )
            .unwrap();
        }
        if stage == "Downloading history" && percent == Some(15) {
            cancelled.set(Some(std::time::Instant::now()));
            run(&root, "cancelPreview", json!({"id":id})).unwrap();
        }
    });
    query(&root, &["config", "--unset", "remote.origin.uploadpack"]).unwrap();
    assert!(cancelled.get().unwrap().elapsed() < std::time::Duration::from_secs(10));
    assert!(stopped.unwrap_err().contains("stopped"));
    assert!(revision(&root, &tip).is_err());
    let stages = std::cell::RefCell::new(Vec::new());
    let review = run_with_progress(&root, "sendReview", args, &|stage, _| {
        stages.borrow_mut().push(stage.to_owned())
    })
    .unwrap();
    let steps = stages.into_inner();
    assert!(steps.iter().any(|s| s == "Downloading branch history"));
    assert!(steps.iter().any(|s| s == "Checking changed files"));
    assert!(steps.iter().all(|s| !s.contains("team.git")));
    assert_eq!(revision(&root, &tip).unwrap(), tip);
    assert_eq!(revision(&root, "HEAD").unwrap(), local);
    assert_eq!(
        revision(&root, "refs/remotes/origin/main").unwrap(),
        tracking
    );
    assert_eq!(review["state"], "new");
    assert_eq!(review["commits"].as_array().unwrap().len(), 1);
    assert_eq!(review["files"], json!(["lighting.gd", "scene.gd"]));
}

#[test]
fn send_updates_clean_workspace_but_preserves_ignored_files() {
    let (temp, root) = repo();
    let remote = temp.path().join("team.git");
    query(
        &root,
        &["init", "--bare", "-b", "main", remote.to_str().unwrap()],
    )
    .unwrap();
    query(
        &root,
        &["remote", "add", "origin", remote.to_str().unwrap()],
    )
    .unwrap();
    save(&root, ".gitignore", "cache.dat");
    save(&root, "scene", "day");
    query(&root, &["push", "-u", "origin", "main"]).unwrap();
    let peer = temp.path().join("peer");
    query(
        &root,
        &["clone", remote.to_str().unwrap(), peer.to_str().unwrap()],
    )
    .unwrap();
    identity(&peer);
    let pull = || {
        let scope = run(&root, "sendInspect", json!({"branch":"main"})).unwrap();
        let mut args = json!({"branch":"main","stamp":scope["stamp"],"approved":true});
        let review = run(&root, "sendReview", args.clone()).unwrap();
        assert_eq!(review["state"], "behind");
        args["target"] = review["target"].clone();
        run(&root, "sendPull", args)
    };
    save(&peer, "scene", "evening");
    query(&peer, &["push"]).unwrap();
    pull().unwrap();
    assert_eq!(load(&root, "scene"), "evening");
    fs::write(root.join("cache.dat"), "local").unwrap();
    fs::write(peer.join("cache.dat"), "other").unwrap();
    query(&peer, &["add", "-f", "cache.dat"]).unwrap();
    query(&peer, &["commit", "-m", "Add cache"]).unwrap();
    query(&peer, &["push"]).unwrap();
    assert!(pull().is_err());
    assert_eq!(load(&root, "cache.dat"), "local");
}
