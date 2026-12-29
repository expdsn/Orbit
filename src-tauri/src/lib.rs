use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager, RunEvent, UserAttentionType, WindowEvent,
};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

struct SidecarState(Mutex<Option<CommandChild>>);
struct ExitingState(AtomicBool);

fn clean_path(p: &std::path::Path) -> String {
    let s = p.to_string_lossy();
    s.strip_prefix(r"\\?\").unwrap_or(&s).to_string()
}

fn restore_window(handle: &tauri::AppHandle) {
    if let Some(window) = handle.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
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
        .plugin(tauri_plugin_notification::init())
        .manage(SidecarState(Mutex::new(None)))
        .manage(ExitingState(AtomicBool::new(false)))
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let exiting = window
                    .app_handle()
                    .state::<ExitingState>()
                    .0
                    .load(Ordering::SeqCst);
                if !exiting {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .setup(|app| {
            let show_item = MenuItem::with_id(app, "show", "显示 Orbit", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "退出 Orbit", true, None::<&str>)?;
            let tray_menu = Menu::with_items(app, &[&show_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::new()
                .tooltip("Orbit")
                .menu(&tray_menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app_handle, event| match event.id.as_ref() {
                    "show" => restore_window(app_handle),
                    "quit" => {
                        app_handle
                            .state::<ExitingState>()
                            .0
                            .store(true, Ordering::SeqCst);
                        app_handle.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        restore_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            tray_builder.build(app)?;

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
                .env("ZBUG_DATA_DIR", data_dir_arg.as_str())
                .env("ORBIT_DESKTOP", "1");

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
                                    match msg.get("type").and_then(|v| v.as_str()) {
                                        Some("ready") => {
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
                                        Some("notify") => {
                                            let title = msg
                                                .get("title")
                                                .and_then(|v| v.as_str())
                                                .unwrap_or("Orbit 新指派提醒");
                                            let body = msg
                                                .get("body")
                                                .and_then(|v| v.as_str())
                                                .unwrap_or("");
                                            let _ = handle
                                                .notification()
                                                .builder()
                                                .title(title)
                                                .body(body)
                                                .show();
                                            if let Some(window) =
                                                handle.get_webview_window("main")
                                            {
                                                let _ = window.request_user_attention(Some(
                                                    UserAttentionType::Informational,
                                                ));
                                            }
                                        }
                                        Some("focus") => restore_window(&handle),
                                        _ => {}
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

    app.run(|app_handle, event| match event {
        RunEvent::ExitRequested { api, .. } => {
            if !app_handle
                .state::<ExitingState>()
                .0
                .load(Ordering::SeqCst)
            {
                api.prevent_exit();
            }
        }
        RunEvent::Exit => {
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
        _ => {}
    });
}
