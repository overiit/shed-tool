use super::*;
use std::fs;
use std::process::Command;
use std::time::{Duration, Instant};

fn request(prompt: &str) -> Request {
    serde_json::from_value(json!({"provider":"codex","id":prompt,"prompt":prompt,"subagents":true,
        "attachments":[{"name":"attachment.png","data":"data:image/png;base64,aW1hZ2U="}],
        "history":[{"role":"user","text":"initial question"},{"role":"assistant","text":"prior agent"}]})).unwrap()
}

#[test]
fn cli_switch_and_interrupt() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let path = root.join(format!("fake-agent{}", std::env::consts::EXE_SUFFIX));
    assert!(Command::new("rustc")
        .args(["--edition", "2021", "src/agents/fixture.rs", "-o"])
        .arg(&path)
        .status()
        .unwrap()
        .success());
    let events = Mutex::new(vec![]);
    let first = launch(
        root,
        request("generate"),
        &|e| events.lock().unwrap().push(e),
        |_, _| Ok(Command::new(&path)),
    )
    .unwrap();
    assert_eq!(events.lock().unwrap()[0]["type"], "subagent");
    assert_eq!(first["usage"]["input_tokens"], 18);
    assert!(first["media"][0].as_str().unwrap().ends_with("preview.png"));
    let failed = launch(root, request("failed generation"), &|_| {}, |_, _| {
        Ok(Command::new(&path))
    })
    .unwrap();
    assert_eq!(failed["error"], "Quota reached");
    assert_eq!(failed["cancelled"], false);
    assert_eq!(failed["text"], first["text"]);
    assert_eq!(failed["media"], first["media"]);
    let other=serde_json::from_value(json!({"provider":"Claude Code","id":"reply","prompt":"Describe this.","subagents":true,"readOnly":true,"history":[{"role":"user","text":"initial question"},{"role":"assistant","text":"prior agent"},{"role":"assistant","text":first["text"]}]})).unwrap();
    let second = launch(root, other, &|_| {}, |_, _| Ok(Command::new(&path))).unwrap();
    assert_eq!(second["text"], "Seen.");
    let start = Instant::now();
    let cancelled = launch(
        root,
        request("stop"),
        &|e| {
            assert_eq!(e["type"], "subagent");
            assert!(Job::register("stop").is_err());
            assert_eq!(
                run(root, "cancel", json!({"id":"stop"}), |_| {}).unwrap()["cancelled"],
                true
            );
        },
        |_, _| Ok(Command::new(&path)),
    )
    .unwrap();
    assert!(start.elapsed() < Duration::from_secs(5));
    assert_eq!(cancelled["cancelled"], true);
    assert!(!root.join("unexpected").exists());
    assert!(!Job::cancel("stop"));
}

#[test]
fn cancel_during_probe() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let output = launch(
        root,
        request("probing"),
        &|_| panic!("Unexpected event"),
        |req, stop| {
            let cancelled = run(root, "cancel", json!({"id":req.id}), |_| {}).unwrap();
            assert_eq!(cancelled["cancelled"], true);
            assert!(stop.load(Ordering::Acquire));
            Err("Capabilities probe interrupted".into())
        },
    )
    .unwrap();
    assert_eq!(output["cancelled"], true);
    assert!(!Job::cancel("probing"));
}

#[test]
fn chained_handoffs_keep_the_actual_request() {
    let root = tempfile::tempdir().unwrap();
    let request: Request = serde_json::from_value(json!({
        "id":"chain","provider":"claude","prompt":"Resume now",
        "history":[
            {"role":"user","text":"Replace the stone floor."},
            {"role":"assistant","text":"x".repeat(120_000)},
            {"role":"user","text":"Continue the interrupted work from the latest state. Inspect current changes before editing."},
            {"role":"assistant","text":"Prepared."},
            {"role":"user","text":"Proceed.","continuation":true},
            {"role":"assistant","text":"Checking textures."}
        ]
    })).unwrap();
    let ctx = request.prepare(root.path()).unwrap();
    assert!(ctx
        .input
        .contains("Latest prior user request (reference): Replace the stone floor."));
    assert!(ctx.input.contains("Checking textures."));
    assert!(ctx.input.contains("history.jsonl"));
}

#[test]
fn full_transcript_and_attachment_boundaries() {
    let temp = tempfile::tempdir().unwrap();
    let child = temp.path().join("repo");
    fs::create_dir(&child).unwrap();
    let req:Request=serde_json::from_value(json!({"provider":"codex","id":"test","prompt":"handoff","history":[{"text":"a".repeat(120000)},{"text":"last instruction"}]})).unwrap();
    let ctx = req.prepare(&child).unwrap();
    assert!(ctx.input.contains("last instruction"));
    let old = fs::read_to_string(ctx.files.path().join("history.jsonl")).unwrap();
    assert!(old.len() > 120000);
    let req: Request = serde_json::from_value(
        json!({"provider":"codex","id":"test","prompt":"bad path","attachments":[{"path":".."}]}),
    )
    .unwrap();
    assert!(req.prepare(&child.canonicalize().unwrap()).is_err());
    let req:Request=serde_json::from_value(json!({"provider":"codex","id":"test","prompt":"upload","attachments":[{"name":"../../escape","data":"AQ=="}]})).unwrap();
    let ctx = req.prepare(&child).unwrap();
    assert_eq!(fs::read_dir(ctx.files.path()).unwrap().count(), 1);
}

#[test]
fn errors_and_private_streams() {
    let temp = tempfile::tempdir().unwrap();
    let mut stream = Stream::new("redacted", temp.path(), false, &|_| {
        panic!("Private data emitted")
    });
    stream.event(json!({"type":"item.completed","item":{"type":"reasoning","text":"private"}}));
    stream.event(json!({"type":"stream_event","event":{"delta":{"type":"thinking_delta","thinking":"private"}}}));
    stream.event(json!({"type":"turn.failed","error":{"message":"No quota"}}));
    assert_eq!(stream.failure(None).as_deref(), Some("No quota"));
}

#[test]
fn title_omits_prior_context_and_disables_writes() {
    let temp = tempfile::tempdir().unwrap();
    let mut req = request("Move the lighthouse");
    req.prepare_title().unwrap();
    let ctx = req.prepare(temp.path()).unwrap();
    assert!(ctx.input.contains("Move the lighthouse"));
    assert!(!ctx.input.contains("prior agent"));
    assert!(ctx.images.is_empty());
    let cmd = process::command(Command::new("fixture"), temp.path(), &req, &ctx).unwrap();
    let args = cmd
        .get_args()
        .map(|a| a.to_string_lossy())
        .collect::<Vec<_>>();
    for expected in [
        "read-only",
        "--no-subagents",
        "--ignore-user-config",
        "--disable",
    ] {
        assert!(args.iter().any(|a| a == expected));
    }
}

#[test]
fn claude_writes_and_nested_tools() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().canonicalize().unwrap();
    fs::write(path.join("view.png"), "preview").unwrap();
    let updates = Mutex::new(vec![]);
    let send = |e| updates.lock().unwrap().push(e);
    let mut stream = Stream::new("test", &path, false, &send);
    stream.event(json!({"type":"assistant","parent_tool_use_id":"group","message":{"content":[{"type":"tool_use","id":"write","name":"Write","input":{"file_path":"view.png"}}]}}));
    stream.event(json!({"type":"user","parent_tool_use_id":"group","message":{"content":[{"type":"tool_result","tool_use_id":"write"}]}}));
    stream.event(json!({"type":"result","result":"[View](view.png)"}));
    let output = stream.finish(false);
    assert_eq!(output["media"].as_array().unwrap().len(), 1);
    assert_eq!(updates.lock().unwrap()[0]["type"], "subagent");
}

#[test]
fn pinned_knowledge_survives_long_history() {
    let tmp = tempfile::tempdir().unwrap();
    let req:Request=serde_json::from_value(json!({"provider":"codex","id":"pinned","prompt":"handoff","history":[{"role":"user","author":"Project knowledge","text":"Kitchen policy"},{"text":"a".repeat(120000)},{"text":"last instruction"}]})).unwrap();
    let ctx = req.prepare(tmp.path()).unwrap();
    assert!(ctx.input.contains("Kitchen policy"));
    assert!(ctx.input.contains("last instruction"));
    let req:Request=serde_json::from_value(json!({"provider":"codex","id":"large","prompt":"handoff","history":[{"projectKnowledge":true,"text":"a".repeat(120000)+"Last doc"}]})).unwrap();
    let ctx = req.prepare(tmp.path()).unwrap();
    assert!(ctx.input.contains("knowledge.jsonl"));
    assert!(fs::read_to_string(ctx.files.path().join("knowledge.jsonl"))
        .unwrap()
        .contains("Last doc"));
    assert!(ctx.input.len() < 26000 + super::context::REPLY_FORMAT.len());
}

#[test]
fn errors_are_bounded_and_actionable() {
    let message = format!(
        "{}\nAuthorization: Bearer private-token\nunknown option --effort\n",
        "x".repeat(8000)
    );
    let err = process::diagnostics(message.as_bytes());
    assert!(!err.contains("private-token"));
    assert!(err.contains("Update the local CLI."));
    assert!(err.contains("unknown option --effort"));
    assert!(err.len() < 4096);
}

#[test]
fn adapt_flags_without_losing_isolation() {
    let tmp = tempfile::tempdir().unwrap();
    let mut req = request("review");
    let ctx = req.prepare(tmp.path()).unwrap();
    req.effort = Some("high".into());
    req.missing_flags = vec![
        "--effort".into(),
        "--subagents".into(),
        "--restricted".into(),
    ];
    let cmd = process::command(Command::new("fixture"), tmp.path(), &req, &ctx).unwrap();
    let flags = cmd
        .get_args()
        .map(|arg| arg.to_string_lossy())
        .collect::<Vec<_>>();
    assert!(flags.iter().any(|a| a == "features.multi_agent=true"));
    assert!(flags.iter().any(|a| a == "model_reasoning_effort=\"high\""));
    req.provider = context::Provider::Claude;
    let err = process::command(Command::new("fixture"), tmp.path(), &req, &ctx).unwrap_err();
    assert!(err.contains("--restricted"));
}

#[test]
fn claude_deduplicates_by_message_across_block_offsets() {
    let root = tempfile::tempdir().unwrap();
    let mut stream = Stream::new("stream", root.path(), false, &|_| {});
    for (id, text) in [("alpha", "First."), ("beta", "Second.")] {
        stream.event(
            json!({"type":"stream_event","event":{"type":"message_start","message":{"id":id}}}),
        );
        stream.event(json!({"type":"stream_event","event":{"index":0,"delta":{"type":"thinking_delta","thinking":"private"}}}));
        stream.event(json!({"type":"stream_event","event":{"index":1,"delta":{"type":"text_delta","text":text}}}));
    }
    for (id, text) in [
        ("alpha", "First."),
        ("beta", "Second."),
        ("gamma", "First."),
    ] {
        stream.event(
            json!({"type":"assistant","message":{"id":id,"content":[{"type":"text","text":text}]}}),
        );
    }
    assert_eq!(stream.finish(false)["text"], "First.\n\nSecond.\n\nFirst.");
}

#[test]
fn tool_context_is_bounded_and_redacted() {
    let root = tempfile::tempdir().unwrap();
    let updates = Mutex::new(vec![]);
    let send = |e| updates.lock().unwrap().push(e);
    let mut stream = Stream::new("tool", root.path(), false, &send);
    stream.event(json!({"type":"item.completed","item":{"type":"command_execution","command":"git status","aggregated_output":"Staging\nAuthorization: Bearer abc123\nReady"}}));
    stream.event(json!({"type":"item.completed","item":{"type":"collab_tool_call","agents_states":{"reviewer":{"message":"a".repeat(900)+" Useful finding token: abc123 detailed explanation"}}}}));
    stream.event(json!({"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"tool1","content":[{"type":"thinking","thinking":"private"},{"type":"text","text":"Kitchen test passed."}]}]}}));
    stream.event(json!({"type":"item.completed","item":{"type":"mcp_tool_call","result":{"content":[{"type":"text","text":"x".repeat(20000)}]}}}));
    let tools = updates.into_inner().unwrap();
    assert!(tools.last().unwrap()["detail"].as_str().unwrap().len() <= 16384);
    assert!(!format!("{tools:?}").contains("abc123"));
    let req:Request=serde_json::from_value(json!({"provider":"claude","id":"tools","prompt":"handoff","history":[{"role":"assistant","tools":tools}]})).unwrap();
    let ctx = req.prepare(root.path()).unwrap();
    assert!(ctx.input.contains("tool-results.jsonl"));
    assert!(!ctx.input.contains("Kitchen test passed."));
    let results = fs::read_to_string(ctx.files.path().join("tool-results.jsonl")).unwrap();
    for kept in [
        "Staging",
        "Ready",
        "Useful finding",
        "detailed explanation",
        "Kitchen test passed.",
        "[truncated]",
    ] {
        assert!(results.contains(kept), "{kept}");
    }
    for hidden in ["abc123", "private"] {
        assert!(!results.contains(hidden));
    }
}

#[test]
fn remove_only_credential_values() {
    for input in [
        "Authorization: Bearer unsafe-value",
        "token: unsafe-value",
        "password='unsafe-value xyz'",
        r#"{"api_key":"unsafe-value"}"#,
        "GITHUB_TOKEN=unsafe-value",
        "Cookie: n=s; token=unsafe-value",
        "https://me:unsafe-value@example.org",
        "Bearer unsafe-value",
        "sk-proj-unsafe-value",
        concat!(
            "-----BEGIN RSA ",
            "PRIVATE KEY-----\nunsafe-value\n-----END RSA PRIVATE KEY-----"
        ),
    ] {
        let text = redact::clean(&format!("Useful\n{input}\nRetained"), 500);
        assert!(
            text.contains("Useful") && text.contains("Retained") && !text.contains("unsafe-value"),
            "{text}"
        );
    }
}

#[cfg(windows)]
#[test]
fn cli_paths_are_not_verbatim_windows_paths() {
    let root = tempfile::tempdir().unwrap();
    let req = request("paths");
    let ctx = req.prepare(root.path()).unwrap();
    for (path, normalized) in [
        (r"\\?\C:\work space", r"C:\work space"),
        (r"\\?\UNC\server\folder", r"\\server\folder"),
    ] {
        let cmd = process::command(Command::new("fixture"), Path::new(path), &req, &ctx).unwrap();
        assert_eq!(cmd.get_current_dir(), Some(Path::new(normalized)));
    }
}

#[test]
fn oversized_last_turn_retains_the_request_and_tail() {
    let tmp = tempfile::tempdir().unwrap();
    let req:Request=serde_json::from_value(json!({"provider":"codex","id":"context","prompt":"Resume","history":[{"role":"user","text":"Repair the tiles"},{"role":"assistant","text":"x".repeat(110000)+"last step"}]})).unwrap();
    let ctx = req.prepare(tmp.path()).unwrap();
    assert!(ctx.input.contains("Repair the tiles") && ctx.input.contains("last step"));
    assert!(ctx.input.len() < 48000);
    assert!(
        fs::read_to_string(ctx.files.path().join("history.jsonl"))
            .unwrap()
            .len()
            > 110000
    );
}

#[test]
fn staged_upload_survives_turns_and_is_scoped() {
    let owner = tempfile::tempdir().unwrap();
    let other = tempfile::tempdir().unwrap();
    let root = owner.path().canonicalize().unwrap();
    let id = "00000000-0000-0000-0000-000000000123";
    let call = |dir: &Path, op: &str, args: Value| run(dir, op, args, |_| {});
    let stage = |offset, data: &str| {
        call(
            &root,
            "stage",
            json!({"id":id,"size":5,"offset":offset,"data":data}),
        )
    };
    stage(0, "aW0=").unwrap();
    assert_eq!(call(&root, "staged", json!({"id":id})).unwrap(), false);
    assert!(stage(1, "YWdl").is_err());
    stage(2, "YWdl").unwrap();
    assert_eq!(
        call(other.path(), "staged", json!({"id":id})).unwrap(),
        false
    );
    let req:Request=serde_json::from_value(json!({"provider":"codex","id":"stage1","prompt":"Review","attachments":[{"name":"../../image.png","staged":id}]})).unwrap();
    let first = req.prepare(&root).unwrap();
    let path = first.images[0].clone();
    assert!(path.starts_with(first.files.path()));
    assert_eq!(fs::read(&path).unwrap(), b"image");
    drop(first);
    assert!(!path.exists());
    assert_eq!(call(&root, "staged", json!({"id":id})).unwrap(), true);
    let next = req.prepare(&root).unwrap();
    assert_eq!(fs::read(&next.images[0]).unwrap(), b"image");
    call(&root, "unstage", json!({"id":id})).unwrap();
    assert_eq!(call(&root, "staged", json!({"id":id})).unwrap(), false);
    assert!(req.prepare(&root).is_err());
    assert_eq!(fs::read(&next.images[0]).unwrap(), b"image");
}

#[test]
fn bad_history_attachments_do_not_block_new_work() {
    let root = tempfile::tempdir().unwrap();
    let req: Request =
        serde_json::from_value(json!({"provider":"claude","id":"resume","prompt":"Proceed",
        "history":[{"role":"user","text":"Repair lighting.","attachments":[
            {"name":"expired.mov","staged":"unknown"},
            {"name":"bad.png","data":"invalid!"},
            {"name":"big.ogg","data":"A".repeat(400000)}
        ]}]}))
        .unwrap();
    let ctx = req.prepare(root.path()).unwrap();
    assert_eq!(ctx.input.matches("unavailable").count(), 3);
    assert!(ctx.input.contains("Repair lighting."));
    assert!(ctx.input.len() < 2000 + super::context::REPLY_FORMAT.len());
    assert!(req
        .prepare_with_stop(root.path(), &AtomicBool::new(true))
        .is_err());
}
