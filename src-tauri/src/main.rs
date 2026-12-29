#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod agents;
mod artifacts;
mod assets;
mod local_host;
mod repo;
mod sync_probe;
mod terminal;
mod update;
use serde_json::Value;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager};

#[tauri::command]
async fn request(
    app: AppHandle,
    root: PathBuf,
    service: String,
    op: String,
    args: Value,
) -> Result<Value, String> {
    if service == "sync" && op == "diagnose" {
        return sync_probe::diagnose(args["url"].as_str().unwrap_or_default()).await;
    }
    tauri::async_runtime::spawn_blocking(move || match service.as_str() {
        "host" => app.state::<local_host::Host>().request(&op, args),
        "updates"
            if matches!(op.as_str(), "download" | "install")
                && !app
                    .state::<local_host::Host>()
                    .request("status", Value::Null)?
                    .is_null() =>
        {
            Err("Stop the private server in Settings > Host sync before updating.".into())
        }
        "artifact" => app.state::<artifacts::Transfers>().request(&app, &op, args),
        "updates" => update::run(&app, &op, args).map_err(|e| e.to_string()),
        "git" if matches!(op.as_str(), "download" | "sharedPreview" | "sendReview") => {
            let id = args["id"].as_str().ok_or("Missing download ID")?.to_owned();
            let emit = |stage: &str, percent: Option<u8>| {
                let _ = app.emit(
                    "clone-progress",
                    serde_json::json!({"id":id,"stage":stage,"percent":percent}),
                );
            };
            if op == "download" {
                repo::download::start(
                    &root,
                    args["url"].as_str().ok_or("Missing Git address")?,
                    &id,
                    emit,
                )
            } else {
                repo::run_with_progress(&root, &op, args, &emit)
            }
        }
        "git" => repo::run(&root, &op, args),
        "assets" => assets::run(&app, &root, &op, args),
        "pty" => app
            .state::<terminal::Terminals>()
            .handle(app.clone(), &root, &op, args),
        "agent" => {
            if op == "recover" {
                app.state::<terminal::Terminals>().close_all();
            }
            let execute = || {
                agents::run(&root, &op, args, move |ev| {
                    let _ = app.emit("agent", ev);
                })
            };
            if op == "run" {
                repo::with_agent(&root, execute)
            } else {
                execute()
            }
        }
        _ => Err("Unknown service".into()),
    })
    .await
    .map_err(|e| e.to_string())?
}
fn main() {
    tauri::Builder::default()
        .setup(|app| {
            #[cfg(windows)]
            {
                update::cleanup(app.handle());
                if let Some(window) = app.get_webview_window("main") {
                    window.set_decorations(false)?;
                }
            }
            #[cfg(not(windows))]
            let _ = app;
            Ok(())
        })
        .manage(terminal::Terminals::default())
        .manage(local_host::Host::default())
        .manage(artifacts::Transfers::default())
        .on_page_load(|view, payload| {
            if view.label() == "main"
                && matches!(payload.event(), tauri::webview::PageLoadEvent::Started)
            {
                view.state::<artifacts::Transfers>().clear();
            }
        })
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![request, artifacts::write_build])
        .build(tauri::generate_context!())
        .expect("Shed failed to start")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                app.state::<local_host::Host>().stop();
                app.state::<artifacts::Transfers>().clear();
                app.state::<terminal::Terminals>().close_all();
                agents::shutdown();
            }
        });
}
