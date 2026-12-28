use std::{env, fs, io, thread, time::Duration};
fn main() {
    let args: Vec<_> = env::args().skip(1).collect();
    let input = io::read_to_string(io::stdin()).unwrap();
    assert!(input.contains("initial question") && input.contains("prior agent"));
    if args[0] == "exec" {
        assert!(args.contains(&"--json".to_owned()));
        assert!(args.contains(&"image_generation".to_owned()));
        assert!(args.contains(&"--subagents".to_owned()));
        let index = args.iter().position(|a| a == "--image").unwrap();
        assert_eq!(fs::read(&args[index + 1]).unwrap(), b"image");
        println!(
            "{}",
            r#"{"type":"item.started","item":{"type":"collab_tool_call","tool":"spawn_agent","receiver_thread_ids":["reviewer"]}}"#
        );
        if input.ends_with("stop") {
            thread::sleep(Duration::from_secs(8));
            fs::write("unexpected", "ran after stop").unwrap();
            return;
        }
        fs::write("preview.png", "png").unwrap();
        println!(
            "{}",
            r#"{"type":"item.completed","item":{"type":"agent_message","text":"[Screenshot](preview.png)"}}"#
        );
        if input.ends_with("failed generation") {
            println!(
                "{}",
                r#"{"type":"turn.failed","error":{"message":"Quota reached"}}"#
            );
            return;
        }
        println!(
            "{}",
            r#"{"type":"turn.completed","usage":{"input_tokens":18}}"#
        );
    } else {
        assert!(args.contains(&"--restricted".to_owned()));
        assert!(args.contains(&"--forward-subagent-text".to_owned()));
        assert!(args.contains(&"plan".to_owned()));
        assert!(input.contains("Screenshot"));
        println!(
            "{}",
            r#"{"type":"stream_event","event":{"index":0,"delta":{"type":"text_delta","text":"Seen."}}}"#
        );
        println!(
            "{}",
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Seen."}]}}"#
        );
        println!(
            "{}",
            r#"{"type":"result","result":"Seen.","usage":{"output_tokens":5}}"#
        );
    }
}
