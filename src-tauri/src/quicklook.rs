use crate::asset_scope::AssetRootState;
use crate::launch::{LaunchKind, LaunchTarget};
use serde::Serialize;
use std::fs;
use std::path::Path;
use std::sync::Mutex;
use tauri::{
    AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    WindowEvent,
};

#[derive(Debug, Clone, Serialize)]
pub struct QuickLookDocument {
    pub path: String,
    pub name: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct QuickLookOpenPayload {
    pub document: QuickLookDocument,
}

#[derive(Default)]
pub struct QuickLookState {
    pub last_path: Mutex<Option<String>>,
    document: Mutex<Option<QuickLookDocument>>,
}

fn name_from_path(path: &str) -> String {
    let normalized = path.replace('\\', "/");
    Path::new(&normalized)
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("untitled.md")
        .to_string()
}

fn document_from_content(path: &str, content: String) -> QuickLookDocument {
    QuickLookDocument {
        path: path.to_string(),
        name: name_from_path(path),
        content,
    }
}

fn document_from_disk(path: &str) -> Result<QuickLookDocument, String> {
    let content = fs::read_to_string(path)
        .map_err(|err| format!("Could not read {path}: {err}"))?;
    Ok(document_from_content(path, content))
}

fn restore_main_window(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.unminimize();
        let _ = main.set_focus();
    }
}

/// When Quick Look is destroyed, bring the editor back so the app never exits
/// with only a hidden main window left (Windows treats that as "RMD closed").
fn attach_quick_look_lifecycle(app: &AppHandle, window: &WebviewWindow) {
    let app_handle = app.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::Destroyed = event {
            restore_main_window(&app_handle);
        }
    });
}

pub fn open_quick_look_window(
    app: &AppHandle,
    path: &str,
    content: Option<String>,
) -> Result<(), String> {
    let document = match content {
        Some(content) => document_from_content(path, content),
        None => document_from_disk(path)?,
    };

    if let Some(state) = app.try_state::<QuickLookState>() {
        *state.last_path.lock().unwrap_or_else(|err| err.into_inner()) = Some(path.to_string());
        *state.document.lock().unwrap_or_else(|err| err.into_inner()) = Some(document.clone());
    }

    let url = WebviewUrl::App("index.html?screen=quicklook".into());
    let window = match app.get_webview_window("quicklook") {
        Some(existing) => {
            let _ = existing.show();
            let _ = existing.set_focus();
            existing
        }
        None => {
            let created = WebviewWindowBuilder::new(app, "quicklook", url)
                .title("Quick Look")
                .inner_size(880.0, 620.0)
                .resizable(true)
                .decorations(false)
                .always_on_top(true)
                .center()
                .visible(true)
                .build()
                .map_err(|err| format!("Could not open Quick Look window: {err}"))?;
            attach_quick_look_lifecycle(app, &created);
            created
        }
    };

    let _ = window.set_focus();
    let _ = app.emit(
        "rmd://quicklook-open",
        QuickLookOpenPayload {
            document: document.clone(),
        },
    );
    Ok(())
}

#[tauri::command]
pub fn show_quick_look(
    app: AppHandle,
    assets: State<'_, AssetRootState>,
    path: String,
    content: Option<String>,
) -> Result<(), String> {
    assets.register_parent(&app, Path::new(&path));
    open_quick_look_window(&app, &path, content)
}

/// Content handed off to a freshly opened Quick Look window. The frontend reads this on mount
/// because an event emitted when the window is created can arrive before its listener exists.
#[tauri::command]
pub fn quick_look_document(state: State<'_, QuickLookState>) -> Option<QuickLookDocument> {
    state
        .document
        .lock()
        .unwrap_or_else(|err| err.into_inner())
        .clone()
}

#[tauri::command]
pub fn close_quick_look(app: AppHandle) -> Result<(), String> {
    // Restore the editor before closing Quick Look so Windows never sees a
    // process with only a destroyed/hidden window and then exits.
    restore_main_window(&app);
    if let Some(window) = app.get_webview_window("quicklook") {
        let _ = window.close();
    }
    Ok(())
}

#[tauri::command]
pub fn promote_quick_look_to_editor(app: AppHandle, path: String) -> Result<(), String> {
    restore_main_window(&app);
    app.emit(
        "rmd://open-launch-target",
        LaunchTarget {
            kind: LaunchKind::File,
            path: Some(path),
            exists: true,
            error: None,
            quick_look: false,
        },
    )
    .map_err(|err| format!("Could not open file in editor: {err}"))?;
    if let Some(window) = app.get_webview_window("quicklook") {
        let _ = window.close();
    }
    Ok(())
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
            match open_quick_look_window(app, path, None) {
                Ok(()) => {
                    if let Some(main) = app.get_webview_window("main") {
                        let _ = main.hide();
                    }
                }
                Err(_) => {
                    // Keep the main editor visible when Quick Look cannot open.
                    restore_main_window(app);
                }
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
                            let _ = open_quick_look_window(app, path, None);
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

#[cfg(test)]
mod tests {
    use super::{document_from_content, document_from_disk};

    #[test]
    fn document_from_content_keeps_handoff_content_and_name() {
        let doc = document_from_content(
            r"C:\Users\Ramez\notes\release.md",
            "# Release\n\nHello.".to_string(),
        );
        assert_eq!(doc.path, r"C:\Users\Ramez\notes\release.md");
        assert_eq!(doc.name, "release.md");
        assert_eq!(doc.content, "# Release\n\nHello.");
    }

    #[test]
    fn document_from_disk_reads_file() {
        let path = std::env::temp_dir().join(format!(
            "rmd-quicklook-{}-{}.md",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        std::fs::write(&path, "# Disk note\n").expect("write fixture");
        let path_str = path.to_string_lossy().into_owned();
        let doc = document_from_disk(&path_str).expect("read fixture");
        assert_eq!(doc.path, path_str);
        assert_eq!(doc.content, "# Disk note\n");
        let _ = std::fs::remove_file(path);
    }
}
