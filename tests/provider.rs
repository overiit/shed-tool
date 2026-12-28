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
    let codex = env::current_exe().unwrap().ends_with("codex.exe");
    if args.iter().any(|a| a == "--help") {
        return println!("--subagents --no-subagents --effort --ignore-user-config --no-read-memories --web-search --restricted --permission-prompts --strict-mcp-config --no-session-persistence --forward-subagent-text");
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
