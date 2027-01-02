use std::{
    env, fs,
    io::{self, Write},
    path::PathBuf,
    thread,
    time::Duration,
};

fn generate(turn: u32, name: &str) {
    let id = format!("00000000-0000-0000-0000-{turn:012}");
    let folder = PathBuf::from(env::var_os("CODEX_HOME").unwrap())
        .join("generated_images")
        .join(&id);
    fs::create_dir_all(&folder).unwrap();
    fs::copy("dish.png", folder.join(name)).unwrap();
    println!(r#"{{"type":"thread.started","thread_id":"{id}"}}"#);
    println!(
        "{}",
        r#"{"type":"item.completed","item":{"type":"image_generation"}}"#
    );
}

fn main() {
    let tmp = PathBuf::from(env::var_os("SHED_FIXTURE").unwrap());
    let args = env::args().skip(1).collect::<Vec<_>>();
    if args.first().is_some_and(|s| s == "pr") {
        let marker = tmp.join("pull-request");
        match args[1].as_str() {
            "list" if marker.exists() => println!(
                "{}",
                r#"[{"number":42,"title":"Add table","headRefName":"table","baseRefName":"main","isDraft":false,"isCrossRepository":false}]"#
            ),
            "list" => println!("[]"),
            "create" => fs::write(marker, "published").unwrap(),
            "merge" => {
                assert_eq!(args[2], "42");
                fs::remove_file(marker).unwrap();
            }
            _ => panic!("Unexpected PR command"),
        }
        return;
    }
    let codex = env::current_exe().unwrap().file_stem().unwrap() == "codex";
    if let Some(accounts) =
        env::var_os("SHED_ACCOUNTS").filter(|_| args.last().is_some_and(|s| s == "login"))
    {
        let home = PathBuf::from(
            env::var_os(if codex {
                "CODEX_HOME"
            } else {
                "CLAUDE_CONFIG_DIR"
            })
            .unwrap(),
        );
        let provider = if codex { "codex" } else { "claude" };
        assert_eq!(
            home.parent().unwrap(),
            PathBuf::from(accounts).join(provider)
        );
        fs::write(home.join("fixture-login"), provider).unwrap();
    }
    if let Some(profile) = env::var_os("SHED_EXPECT_PROFILE") {
        let provider = if codex { "codex" } else { "claude" };
        let home = tmp.join(provider).join(profile);
        assert!(home.is_dir());
        assert_eq!(
            PathBuf::from(
                env::var_os(if codex {
                    "CODEX_HOME"
                } else {
                    "CLAUDE_CONFIG_DIR"
                })
                .unwrap()
            ),
            home
        );
        for key in [
            "OPENAI_API_KEY",
            "ANTHROPIC_API_KEY",
            "CLAUDE_CODE_OAUTH_TOKEN",
        ] {
            assert!(env::var_os(key).is_none());
        }
        if args.last().is_some_and(|s| s == "login" || s == "logout") {
            assert_eq!(args.len(), if codex { 1 } else { 2 });
            if !codex {
                assert_eq!(args[0], "auth");
            }
            return println!("Verified fixture");
        }
    }
    if args.iter().any(|a| a == "--help") {
        return println!("--subagents --no-subagents --effort --ignore-user-config --no-read-memories --web-search --restricted --permission-prompts --strict-mcp-config --no-session-persistence --forward-subagent-text --fallback-model");
    }
    match args[0].as_str() {
        "--version" => return println!("Shed test CLI"),
        "auth" => return println!("{}", r#"{"loggedIn":true}"#),
        "login" => return println!("Fixture ready"),
        "exec" => assert!(codex),
        _ if args.iter().any(|a| a == "--print") => assert!(!codex),
        other => panic!("Unexpected invocation: {other}"),
    }
    let text = io::read_to_string(io::stdin()).unwrap();
    if text.starts_with("Return only a 2 to 6 word workspace title")
        && !text.contains("Brighten the garden")
    {
        let prompt = text.split_once("Request: ").unwrap().1;
        if codex {
            return println!(
                "{{\"type\":\"item.completed\",\"item\":{{\"type\":\"agent_message\",\"text\":{prompt}}}}}\n{{\"type\":\"turn.completed\"}}"
            );
        }
        return println!("{{\"type\":\"result\",\"result\":{prompt}}}");
    }
    if text.contains("This is a read-only investigation.") {
        assert!(args.windows(2).any(|s| s == ["--sandbox", "read-only"]));
        if text.contains("Explore alternatives to this suggestion.") {
            println!(
                "{}",
                r#"{"type":"item.completed","item":{"type":"agent_message","text":"One alternative.\nSHED_IDEA: {\"title\":\"Ring a service bell\",\"body\":\"Play a short cue when a ticket is ready. Test with the kitchen off screen.\"}"}}"#
            );
        } else {
            assert!(args
                .windows(2)
                .any(|s| s == ["--enable", "image_generation"]));
            generate(8, "concept.png");
            println!(
                "{}",
                r#"{"type":"item.completed","item":{"type":"agent_message","text":"Kitchen feedback could be easier to notice.\nSHED_IDEA: {\"title\":\"Show the next order\",\"body\":\"Preview the next order by the serving counter. Check whether the player can read it while moving.\",\"image\":1}\nSHED_IDEA: {\"title\":\"Mark the pickup zone\",\"body\":\"Show a subtle floor marker as the chef approaches. Test with two players.\",\"reference\":1}\nSHED_IDEA: {\"title\":\"Pause between rounds\",\"body\":\"Give the team time to read the score before the next timer begins.\"}"}}"#
            );
        }
        return println!(
            "{}",
            r#"{"type":"turn.completed","usage":{"input_tokens":38}}"#
        );
    }
    if text.trim() == "Reply only with Ready. Do not use tools." {
        assert!(fs::read_dir(".").unwrap().next().is_none());
        if codex {
            assert!(args.windows(2).any(|s| s == ["--sandbox", "read-only"]));
            assert!(args.iter().any(|a| a == "--ephemeral"));
            assert!(args.iter().any(|a| a == "--ignore-user-config"));
            println!(
                "{}",
                r#"{"type":"item.completed","item":{"type":"agent_message","text":"Ready"}}"#
            );
            return println!(
                "{}",
                r#"{"type":"turn.completed","usage":{"input_tokens":3}}"#
            );
        }
        assert!(args.windows(2).any(|s| s == ["--tools", ""]));
        assert!(args.iter().any(|a| a == "--no-session-persistence"));
        return println!(
            "{}",
            r#"{"type":"result","result":"Ready","usage":{"output_tokens":1}}"#
        );
    }
    if let Some((_, request)) = text.rsplit_once("Current request:\n") {
        if request.starts_with("Shed goal mode.") {
            assert!(text.contains("Shed commits your work locally"));
            let step = request.lines().find(|line| line.starts_with("Turn ")).unwrap();
            let response = if request.contains("Finish the kitchen") {
                if step.starts_with("Turn 1.") {
                    fs::write("oven.gd", "var hot = true").unwrap();
                    r#"Oven added. Still working.\nSHED_GOAL: continue | Check the oven\nSHED_COMMIT: {\"message\":\"Add oven\",\"paths\":[\"oven.gd\"]}"#
                } else if step.starts_with("Turn 2.") {
                    assert!(text.contains("Oven added. Still working."));
                    "Some work done but the goal is not met yet."
                } else {
                    assert!(step.starts_with("Turn 3."));
                    assert!(text.contains("Some work done"));
                    "Kitchen finished.\nSHED_GOAL: done | Oven test passed."
                }
            } else if request.contains("Choose a color") {
                if request.contains("Make it blue") {
                    "Updated.\nSHED_GOAL: done | Verified blue."
                } else {
                    "Need input.\nSHED_GOAL: blocked | Which color?"
                }
            } else if request.contains("Retry the test") && step.starts_with("Turn 1.") {
                println!("{}", r#"{"type":"turn.failed","error":{"message":"Connection reset"}}"#);
                return;
            } else if request.contains("Retry the test") {
                "Back online.\nSHED_GOAL: done | Retried successfully."
            } else {
                "In progress.\nSHED_GOAL: continue | Check again"
            };
            println!(r#"{{"type":"item.completed","item":{{"type":"agent_message","text":"{}"}}}}"#,response.replace('\n', "\\n"));
            println!("{}",r#"{"type":"turn.completed","usage":{"input_tokens":2}}"#);
            return;
        }
        if request.starts_with("Launch the latest build") {
            let folder = text.lines().find_map(|line| line.strip_prefix("Capture folder: ")).unwrap();
            assert!(folder.starts_with(".shed/capture-"));
            assert!(!text.contains("Shed commits your work locally"));
            for name in ["scene.png", "clip.webm", "room.wav"] {
                fs::copy(tmp.join(name), std::path::Path::new(folder).join(name)).unwrap();
            }
            fs::write(tmp.join("input-1"), text).unwrap();
            println!("{}",r#"{"type":"item.completed","item":{"type":"agent_message","text":"Kitchen geometry inspected."}}
{"type":"turn.completed","usage":{"input_tokens":2}}"#);
            return;
        }
        if request == "Apply the feedback on the attached media." {
            fs::write(tmp.join("feedback"), text).unwrap();
            println!("{}",r#"{"type":"item.completed","item":{"type":"agent_message","text":"Feedback received."}}
{"type":"turn.completed","usage":{"input_tokens":2}}"#);
            return;
        }
        if request == "Show both screenshots" {
            println!("{}",r####"{"type":"item.completed","item":{"type":"command_execution","id":"read","exit_code":0,"command":"git status","aggregated_output":"clean"}}
{"type":"item.completed","item":{"type":"agent_message","text":"### Scene review\nThe two captures show the current layout. Compare [the first view](day.png) with [the second](night.png)."}}
{"type":"turn.completed","usage":{"input_tokens":2}}"####);
            return;
        }
        if request == "Make turn commit" {
            assert!(text.contains("Shed commits your work locally"));
            fs::write("level.gd", "var floor = 1\n").unwrap();
            fs::write("concept.png", "art").unwrap();
            println!("{}", r#"{"type":"item.completed","item":{"type":"agent_message","text":"Built a level.\nSHED_COMMIT: {\"message\":\"Add level\",\"paths\":[\"level.gd\",\"concept.png\",\"card-asd.gd\"]}"}}"#);
            println!("{}", r#"{"type":"turn.completed","usage":{"input_tokens":1}}"#);
            return;
        }
        if matches!(request, "Blocked command fixture" | "Blocked tool fixture") {
            assert!(args.iter().any(|a| a == "features.prefer_mxc=true"));
            assert!(args.iter().any(|a| a == r#"windows.sandbox="elevated""#));
            assert!(args.iter().any(|a| a == "read-only"));
            println!(
                "{}",
                r#"{"type":"item.completed","item":{"type":"error","severity":"warning","message":"Under-development features enabled: prefer_mxc. Test"}}"#
            );
            if request == "Blocked command fixture" {
                eprintln!("ERROR codex_app_server: client approval request failed");
            } else {
                println!(
                    "{}",
                    r#"{"type":"item.completed","item":{"id":"cmd","type":"command_execution","command":"git status","status":"failed","aggregated_output":"Approval request failed","exit_code":null}}"#
                );
            }
            println!(
                "{}",
                r#"{"type":"item.completed","item":{"type":"agent_message","text":"Cannot list files."}}"#
            );
            return println!(
                "{}",
                r#"{"type":"turn.completed","usage":{"input_tokens":2}}"#
            );
        }
        if request == "Look at the restaurant" {
            println!(
                "{}",
                r#"{"type":"item.completed","item":{"type":"agent_message","text":"Kitchen geometry inspected."}}"#
            );
            io::stdout().flush().unwrap();
            thread::sleep(Duration::from_secs(2));
            return println!(
                "{}",
                r#"{"type":"turn.completed","usage":{"input_tokens":2}}"#
            );
        }
        if request == "Write fixture handoff"
            || request.starts_with("Write a short handoff for another contributor.")
        {
            let note = if request == "Write fixture handoff" {
                "All done.\\nSHED_HANDOFF: Changed the menu | Tests passed | Check touch controls"
            } else {
                thread::sleep(Duration::from_secs(3));
                assert!(text.contains("totalChanges") && text.contains(".gitignore"));
                "Test the updated kitchen controls."
            };
            println!(
                r#"{{"type":"item.completed","item":{{"type":"agent_message","text":"{note}"}}}}"#
            );
            return println!(
                "{}",
                r#"{"type":"turn.completed","usage":{"input_tokens":2}}"#
            );
        }
        let stage = match request {
            "Review kitchen lighting" | "Inspect the menu layout" => Some("start"),
            "Review the price labels" => Some("queued"),
            _ => request.strip_prefix("Queue fixture "),
        };
        if let Some(stage) = stage {
            let menu = request == "Inspect the menu layout";
            assert!(["start", "steer", "queued"].contains(&stage));
            fs::write(tmp.join(format!("queue-{stage}")), &text).unwrap();
            if stage == "start" {
                println!(
                    "{}",
                    r#"{"type":"item.started","item":{"id":"fixture","type":"command_execution","command":"inspect serving counts"}}"#
                );
                println!(
                    "{}",
                    r#"{"type":"item.completed","item":{"type":"agent_message","text":"Planning first pass."}}"#
                );
                io::stdout().flush().unwrap();
                for _ in 0..600 {
                    if menu && tmp.join("fail-menu").exists() {
                        println!(
                            "{}",
                            r#"{"type":"turn.failed","error":{"message":"Could not read the menu scene."}}"#
                        );
                        return;
                    }
                    if tmp.join("finish-project").exists() {
                        println!(
                            "{}",
                            r#"{"type":"item.completed","item":{"type":"agent_message","text":"Background turn complete."}}"#
                        );
                        return println!(
                            "{}",
                            r#"{"type":"turn.completed","usage":{"input_tokens":2}}"#
                        );
                    }
                    thread::sleep(Duration::from_millis(100));
                }
                panic!("Expected steering")
            }
            if stage == "queued" {
                println!(
                    "{}",
                    r#"{"type":"item.completed","item":{"type":"agent_message","text":"Checking context."}}"#
                );
                println!(
                    "{}",
                    r#"{"type":"item.completed","item":{"type":"agent_message","text":"Queued turn complete.\n\n```js\nconst test = true;\n```"}}"#
                );
            } else {
                println!(
                    "{}",
                    r#"{"type":"item.completed","item":{"type":"agent_message","text":"Steering complete."}}"#
                );
            }
            return println!(
                "{}",
                r#"{"type":"turn.completed","usage":{"input_tokens":2}}"#
            );
        }
    }
    if codex && text.contains("Suggest kitchen commands") {
        println!(
            "{}",
            r#"{"type":"item.completed","item":{"type":"agent_message","text":"I found two commands.\nSHED_ACTION: Test kitchen | ping -n 40 127.0.0.1\nSHED_ACTION: Show version | git --version"}}"#
        );
        return println!(
            "{}",
            r#"{"type":"turn.completed","usage":{"input_tokens":2}}"#
        );
    }
    if codex && text.contains("Delegate lighting review") {
        let reply = if text.contains("fixture-sunrise") {
            r#"{"type":"item.completed","item":{"type":"agent_message","text":"Review came back."}}"#
        } else {
            r#"{"type":"item.completed","item":{"type":"agent_message","text":"SHED_DELEGATE {\"provider\":\"claude\",\"task\":\"Check lantern placement\",\"context\":\"By the counter\",\"attachments\":[0]}"}}"#
        };
        println!("{reply}");
        return println!(
            "{}",
            r#"{"type":"turn.completed","usage":{"input_tokens":2}}"#
        );
    }
    if !codex && text.contains("Check lantern placement") {
        assert!(args.contains(&"plan".to_string()));
        assert!(text.contains("By the counter") && text.contains("light.txt"));
        assert!(!text.contains("agent-only-notes") && !text.contains("private.txt"));
        return println!(
            "{}",
            r#"{"type":"result","result":"fixture-sunrise","usage":{"input_tokens":4}}"#
        );
    }
    if text.contains("Review the timing of the handoff.") {
        return println!(
            "{}",
            r#"{"type":"item.completed","item":{"type":"agent_message","text":"The handoff is ready for review."}}
{"type":"turn.completed","usage":{"input_tokens":1}}"#
        );
    }
    if text.contains("Check the shared image") {
        return println!(
            "{}",
            r#"{"type":"item.completed","item":{"type":"agent_message","text":"**Image checked.**\nSHED_CONTROLS: [{\"label\":\"Brightness\",\"min\":0,\"max\":2,\"value\":1}]"}}
{"type":"turn.completed","usage":{"input_tokens":1}}"#
        );
    }
    let turn = (1..=8)
        .find(|n| !tmp.join(format!("input-{n}")).exists())
        .unwrap();
    fs::write(tmp.join(format!("input-{turn}")), text).unwrap();
    fs::write(
        tmp.join(format!("process-{turn}")),
        std::process::id().to_string(),
    )
    .unwrap();
    fs::write(tmp.join(format!("args-{turn}")), args.join(" ")).unwrap();
    let events = match (turn, codex) {
        (1, true) => {
            r#"{"type":"item.completed","item":{"type":"command_execution","id":"inspect-1","exit_code":0,"command":"inspect kitchen","aggregated_output":"Lighting setup ready. token: private-kitchen-value"}}
{"type":"item.completed","item":{"type":"collab_tool_call","tool":"spawn_agent","receiver_thread_ids":["reviewer"]}}
{"type":"item.completed","item":{"type":"agent_message","text":"Kitchen geometry inspected."}}"#
        }
        (2, false) => {
            r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"read","name":"Read","input":{"file_path":"demo.tscn"}}]}}
{"type":"assistant","parent_tool_use_id":"plan","message":{"content":[{"type":"text","text":"Verified lighting."}]}}
{"type":"stream_event","event":{"type":"message_start","message":{"id":"light"}}}
{"type":"stream_event","event":{"index":0,"delta":{"type":"thinking_delta","thinking":"Unpublished"}}}
{"type":"stream_event","event":{"index":1,"delta":{"type":"text_delta","text":"Warm lighting selected."}}}
{"type":"assistant","message":{"id":"light","content":[{"type":"text","text":"Warm lighting selected."}]}}"#
        }
        (3, true) => {
            generate(turn, "preview.png");
            r#"{"type":"item.completed","item":{"type":"agent_message","text":"Preview generated. [Dish](dish.png:12:3)"}}
{"type":"turn.completed","usage":{"input_tokens":42}}"#
        }
        (4, false) => {
            r#"{"type":"result","result":"Image reviewed.","usage":{"output_tokens":16}}"#
        }
        (5, true) => {
            r#"{"type":"item.completed","item":{"type":"agent_message","text":"Garden Lantern"}}
{"type":"turn.completed","usage":{"input_tokens":8}}"#
        }
        (6, true) => {
            fs::write("lantern.txt", "test workspace").unwrap();
            r#"{"type":"item.completed","item":{"type":"agent_message","text":"Workspace ready."}}
{"type":"turn.completed","usage":{"input_tokens":28}}"#
        }
        (7, true) => {
            generate(turn, "recovered.png");
            println!(
                "{}",
                r#"{"type":"item.completed","item":{"type":"agent_message","text":"Partial preview."}}"#
            );
            io::stdout().flush().unwrap();
            eprintln!("Authorization: Bearer should-not-display");
            eprintln!("Fixture rejected model");
            std::process::exit(2)
        }
        (8, false) => {
            r#"{"type":"result","result":"Recovery checked.","usage":{"output_tokens":4}}"#
        }
        _ => panic!("Unexpected provider for turn {turn}"),
    };
    println!("{events}");
    io::stdout().flush().unwrap();
    if turn < 3 {
        thread::sleep(Duration::from_secs(60));
        panic!("Expected interruption")
    }
}
