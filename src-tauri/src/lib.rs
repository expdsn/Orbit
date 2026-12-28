use std::sync::Mutex;
use tauri::{Manager, RunEvent};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

struct SidecarState(Mutex<Option<CommandChild>>);

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(SidecarState(Mutex::new(None)))
        .setup(|app| {
            let handle = app.handle().clone();
            let data_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve app data dir");
            std::fs::create_dir_all(&data_dir)?;

            let server_script = app
                .path()
                .resolve("dist/server.mjs", tauri::path::BaseDirectory::Resource)
                .or_else(|_| std::env::current_dir().map(|d| d.join("dist/server.mjs")))?;

            let sidecar = app
                .shell()
                .sidecar("orbit-node")?
                .args([server_script.to_string_lossy().as_ref()])
                .env("ZBUG_DATA_DIR", data_dir.to_string_lossy().as_ref());

            let (mut rx, child) = sidecar.spawn()?;
            *app.state::<SidecarState>().0.lock().unwrap() = Some(child);

            tauri::async_runtime::spawn(async move {
                while let Some(event) = rx.recv().await {
                    if let CommandEvent::Stdout(line) = event {
                        if let Ok(text) = String::from_utf8(line) {
                            if let Ok(msg) = serde_json::from_str::<serde_json::Value>(text.trim())
                            {
                                if msg.get("type").and_then(|v| v.as_str()) == Some("ready") {
                                    if let Some(url) = msg.get("url").and_then(|v| v.as_str()) {
                                        if let Some(window) = handle.get_webview_window("main") {
                                            if let Ok(parsed) = url.parse() {
                                                let _ = window.navigate(parsed);
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Orbit desktop application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(child) = app_handle
                .state::<SidecarState>()
                .0
                .lock()
                .unwrap()
                .take()
            {
                let _ = child.kill();
            }
        }
    });
}
