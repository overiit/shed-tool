#[path = "../agents.rs"]
mod agents;
#[path = "../editor.rs"]
mod editor;
#[path = "../file_commands.rs"]
mod file_commands;
#[path = "../repo.rs"]
mod repo;

use serde_json::{json, Value};
use std::io::{self, BufRead, Write};
use std::path::PathBuf;

fn output(value: Value) {
    let mut out = io::stdout().lock();
    if writeln!(out, "{value}").is_err() {
        agents::shutdown();
    }
}

fn execute() -> Result<(), String> {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    if args.is_empty() || args.iter().any(|a| matches!(a.as_str(), "-h" | "--help")) {
        println!("shed-agent --repo PATH [--status | --git runnerSnapshot|runnerApply | --local --git OP]\nRead an agent request or Git arguments as one JSON line on stdin. Write a cancel:true JSON object on a second line to stop. Outputs JSON events followed by result or failure.");
        println!("shed-agent --repo PATH --local --editor read|files|search|edit (JSON on stdin)");
        println!("shed-agent --login codex|claude --account NAME\nshed-agent --logout codex|claude --account NAME");
        return Ok(());
    }
    if let Some(auth) = args
        .windows(2)
        .find(|a| matches!(a[0].as_str(), "--login" | "--logout"))
    {
        let profile = args
            .windows(2)
            .find(|a| a[0] == "--account")
            .ok_or("Supply --account NAME")?;
        let status = agents::accounts::auth(&auth[1], &profile[1], &auth[0][2..])?
            .status()
            .map_err(|_| "Cannot start the provider sign-in.")?;
        if !status.success() {
            return Err("Account operation failed.".into());
        }
        return Ok(());
    }
    let root = args
        .windows(2)
        .find(|a| a[0] == "--repo")
        .map(|a| PathBuf::from(&a[1]))
        .unwrap_or(std::env::current_dir().map_err(|e| e.to_string())?);
    if args.iter().any(|a| a == "--status") {
        output(agents::run(&root, "status", json!({}), output)?);
        return Ok(());
    }
    if let [repo_flag, _, local, mode, op] = args.as_slice() {
        if repo_flag == "--repo" && local == "--local" && mode == "--editor" {
            use std::io::Read;
            let mut body = Vec::new();
            io::stdin()
                .take(16 * 1024 * 1024 + 1)
                .read_to_end(&mut body)
                .map_err(|e| e.to_string())?;
            if body.len() > 16 * 1024 * 1024 {
                return Err("Request exceeds 16 MiB.".into());
            }
            let root = root.canonicalize().map_err(|e| e.to_string())?;
            let args = serde_json::from_slice(&body).map_err(|e| e.to_string())?;
            output(file_commands::run(&root, op, args)?);
            return Ok(());
        }
    }
    let mut line = String::new();
    io::stdin()
        .read_line(&mut line)
        .map_err(|e| e.to_string())?;
    let mut input: Value = serde_json::from_str(&line).map_err(|e| e.to_string())?;
    if let Some(op) = args.windows(2).find(|a| a[0] == "--git") {
        if !args.iter().any(|a| a == "--local")
            && !matches!(op[1].as_str(), "runnerSnapshot" | "runnerApply")
        {
            return Err("Unknown runner operation".into());
        }
        output(repo::run(&root, &op[1], input)?);
        return Ok(());
    }
    let mut next = 0u32;
    let mut budget = 12 * 1024 * 1024usize;
    let mut stage = |items: &mut Value| -> Result<(), String> {
        use base64::{engine::general_purpose::STANDARD, Engine};
        for file in items.as_array_mut().into_iter().flatten() {
            let Some(encoded) = file.as_object_mut().and_then(|f| f.remove("data")) else {
                continue;
            };
            let bytes = STANDARD
                .decode(encoded.as_str().ok_or("Malformed runner upload")?)
                .map_err(|e| e.to_string())?;
            budget = budget
                .checked_sub(bytes.len())
                .ok_or("Runner attachments exceed 12 MiB.")?;
            next += 1;
            let id = format!("{next:036x}");
            for offset in (0..bytes.len().max(1)).step_by(196608) {
                let data = STANDARD.encode(&bytes[offset..(offset + 196608).min(bytes.len())]);
                agents::run(
                    &root,
                    "stage",
                    json!({"id":id,"data":data,"offset":offset,"size":bytes.len()}),
                    |_| {},
                )?;
            }
            file["staged"] = Value::String(id);
        }
        Ok(())
    };
    if let Some(items) = input.get_mut("attachments") {
        stage(items)?;
    }
    if let Some(rows) = input.get_mut("history").and_then(Value::as_array_mut) {
        for row in rows {
            if let Some(items) = row.get_mut("attachments") {
                stage(items)?;
            }
        }
    }
    let id = input["id"].as_str().ok_or("Missing id")?.to_owned();
    std::thread::spawn(|| {
        for line in io::stdin().lock().lines().map_while(Result::ok) {
            if serde_json::from_str::<Value>(&line).is_ok_and(|v| v["cancel"] == true) {
                break;
            }
        }
        agents::shutdown();
    });
    let result = repo::with_agent(&root, || agents::run(&root, "run", input, output))?;
    output(json!({"type":"result","id":id,"result":result}));
    Ok(())
}
fn main() {
    if let Err(e) = execute() {
        agents::shutdown();
        output(json!({"type":"failure","error":e}));
        std::process::exit(1)
    }
    agents::shutdown();
}
