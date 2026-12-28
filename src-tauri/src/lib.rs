use std::sync::Mutex;
use tauri::{Manager, RunEvent};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

struct SidecarState(Mutex<Option<CommandChild>>);

fn clean_path(p: &std::path::Path) -> String {
    let s = p.to_string_lossy();
    s.strip_prefix(r"\\?\").unwrap_or(&s).to_string()
}

fn show_error(handle: &tauri::AppHandle, msg: &str) {
    if let Some(window) = handle.get_webview_window("main") {
        if let Ok(encoded) = serde_json::to_string(msg) {
            let _ = window.eval(&format!("window.__showStartupError?.({encoded})"));
        }
    }
}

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
                .resolve("resources/server.mjs", tauri::path::BaseDirectory::Resource)
                .ok()
                .filter(|p| p.exists())
                .or_else(|| {
                    std::env::current_dir()
                        .ok()
                        .map(|d| d.join("src-tauri/resources/server.mjs"))
                        .filter(|p| p.exists())
                })
                .ok_or("找不到内置服务文件 resources/server.mjs")?;

            let script_arg = clean_path(&server_script);
            let data_dir_arg = clean_path(&data_dir);

            let sidecar = app
                .shell()
                .sidecar("orbit-node")?
                .args([script_arg.as_str()])
                .env("ZBUG_DATA_DIR", data_dir_arg.as_str());

            let (mut rx, child) = sidecar.spawn()?;
            *app.state::<SidecarState>().0.lock().unwrap() = Some(child);

            tauri::async_runtime::spawn(async move {
                let mut ready = false;
                while let Some(event) = rx.recv().await {
                    match event {
                        CommandEvent::Stdout(line) => {
                            if let Ok(text) = String::from_utf8(line) {
                                if let Ok(msg) =
                                    serde_json::from_str::<serde_json::Value>(text.trim())
                                {
                                    if msg.get("type").and_then(|v| v.as_str()) == Some("ready") {
                                        if let Some(url) =
                                            msg.get("url").and_then(|v| v.as_str())
                                        {
                                            ready = true;
                                            if let Some(window) =
                                                handle.get_webview_window("main")
                                            {
                                                if let Ok(parsed) = url.parse() {
                                                    let _ = window.navigate(parsed);
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        CommandEvent::Stderr(line) => {
                            if !ready {
                                if let Ok(text) = String::from_utf8(line) {
                                    let trimmed = text.trim();
                                    if !trimmed.is_empty() {
                                        show_error(&handle, trimmed);
                                    }
                                }
                            }
                        }
                        CommandEvent::Terminated(payload) => {
                            if !ready {
                                show_error(
                                    &handle,
                                    &format!("后台服务意外退出 (code: {:?})", payload.code),
                                );
                            }
                        }
                        _ => {}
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
