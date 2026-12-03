use crate::launch::{LaunchKind, LaunchTarget};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

#[derive(Debug, Clone, Serialize)]
pub struct QuickLookOpenPayload {
    pub path: String,
}

#[derive(Default)]
pub struct QuickLookState {
    pub last_path: std::sync::Mutex<Option<String>>,
}

pub fn remember_path(state: &QuickLookState, path: &str) {
    if let Ok(mut guard) = state.last_path.lock() {
        *guard = Some(path.to_string());
    }
}

fn urlencoding_path(path: &str) -> String {
    path.replace('\\', "/")
        .chars()
        .map(|c| match c {
            'A'..='Z' | 'a'..='z' | '0'..='9' | '-' | '_' | '.' | '/' | ':' => c.to_string(),
            _ => format!("%{:02X}", c as u8),
        })
        .collect()
}

pub fn open_quick_look_window(app: &AppHandle, path: &str) -> Result<(), String> {
    if let Some(state) = app.try_state::<QuickLookState>() {
        remember_path(state.inner(), path);
    }

    if let Some(existing) = app.get_webview_window("quicklook") {
        let _ = existing.show();
        let _ = existing.set_focus();
        let _ = app.emit(
            "rmd://quicklook-open",
            QuickLookOpenPayload {
                path: path.to_string(),
            },
        );
        return Ok(());
    }

    let url =
        WebviewUrl::App(format!("index.html?screen=quicklook&path={}", urlencoding_path(path)).into());
    let window = WebviewWindowBuilder::new(app, "quicklook", url)
        .title("Quick Look")
        .inner_size(880.0, 620.0)
        .resizable(true)
        .decorations(false)
        .always_on_top(true)
        .center()
        .visible(true)
        .build()
        .map_err(|err| format!("Could not open Quick Look window: {err}"))?;

    let _ = window.set_focus();
    let _ = app.emit(
        "rmd://quicklook-open",
        QuickLookOpenPayload {
            path: path.to_string(),
        },
    );
    Ok(())
}

#[tauri::command]
pub fn show_quick_look(app: AppHandle, path: String) -> Result<(), String> {
    open_quick_look_window(&app, &path)
}

#[tauri::command]
pub fn close_quick_look(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("quicklook") {
        let _ = window.close();
    }
    Ok(())
}

#[tauri::command]
pub fn promote_quick_look_to_editor(app: AppHandle, path: String) -> Result<(), String> {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.unminimize();
        let _ = main.set_focus();
        let _ = app.emit(
            "rmd://open-launch-target",
            LaunchTarget {
                kind: LaunchKind::File,
                path: Some(path),
                exists: true,
                error: None,
                quick_look: false,
            },
        );
    }
    close_quick_look(app)
}

/// Best-effort Windows Explorer selection probe for `.md` files.
/// Returns None on non-Windows platforms (Explorer Spacebar is Windows-only).
#[tauri::command]
pub fn probe_explorer_markdown_selection() -> Option<String> {
    #[cfg(windows)]
    {
        windows_explorer::selected_markdown_path()
    }
    #[cfg(not(windows))]
    {
        None
    }
}

#[cfg(windows)]
mod windows_explorer {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    const CREATE_NO_WINDOW: u32 = 0x08000000;

    pub fn selected_markdown_path() -> Option<String> {
        let script = r#"
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class RmdFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
}
"@
$hwnd = [RmdFg]::GetForegroundWindow()
$sb = New-Object System.Text.StringBuilder 256
[void][RmdFg]::GetClassName($hwnd, $sb, $sb.Capacity)
$class = $sb.ToString()
if ($class -notin @('CabinetWClass','ExploreWClass','WorkerW','Progman')) { exit 0 }
$shell = New-Object -ComObject Shell.Application
foreach ($window in $shell.Windows()) {
  try {
    if ($null -eq $window.Document) { continue }
    foreach ($item in @($window.Document.SelectedItems())) {
      $path = $item.Path
      if ($path -and ($path -match '\.(md|markdown)$')) {
        Write-Output $path
        exit 0
      }
    }
  } catch {}
}
"#;
        let output = Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .ok()?;
        if !output.status.success() {
            return None;
        }
        let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if text.is_empty() {
            None
        } else {
            Some(text)
        }
    }
}

pub fn maybe_open_from_launch(app: &AppHandle, target: &LaunchTarget) {
    if target.kind == LaunchKind::QuickLook && target.exists {
        if let Some(path) = target.path.as_deref() {
            let _ = open_quick_look_window(app, path);
            if let Some(main) = app.get_webview_window("main") {
                let _ = main.hide();
            }
        }
    }
}

pub fn setup_tray(app: &AppHandle) -> Result<(), String> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let show_i = MenuItem::with_id(app, "show", "Show RMD", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let ql_i = MenuItem::with_id(app, "quicklook", "Quick Look last file", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let quit_i =
        MenuItem::with_id(app, "quit", "Quit", true, None::<&str>).map_err(|e| e.to_string())?;
    let menu = Menu::with_items(app, &[&show_i, &ql_i, &quit_i]).map_err(|e| e.to_string())?;

    let app_handle = app.clone();
    TrayIconBuilder::new()
        .icon(app.default_window_icon().cloned().ok_or("Missing app icon")?)
        .menu(&menu)
        .tooltip("RMD")
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "show" => {
                if let Some(main) = app.get_webview_window("main") {
                    let _ = main.show();
                    let _ = main.set_focus();
                }
            }
            "quicklook" => {
                if let Some(state) = app.try_state::<QuickLookState>() {
                    if let Ok(guard) = state.last_path.lock() {
                        if let Some(path) = guard.as_ref() {
                            let _ = open_quick_look_window(app, path);
                        }
                    }
                }
            }
            "quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(move |_tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                if let Some(main) = app_handle.get_webview_window("main") {
                    let _ = main.show();
                    let _ = main.set_focus();
                }
            }
        })
        .build(app)
        .map_err(|e| e.to_string())?;
    Ok(())
}
