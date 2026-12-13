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

/// A Quick Look preview never sends an unbounded document to the webview.
pub const QUICK_LOOK_MAX_LINES: usize = 2000;
pub const QUICK_LOOK_MAX_BYTES: usize = 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
pub struct QuickLookDocument {
    pub path: String,
    pub name: String,
    pub content: String,
    /// True when the content is only a bounded prefix of the file on disk.
    pub truncated: bool,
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

/// Keep at most `QUICK_LOOK_MAX_LINES` lines and `QUICK_LOOK_MAX_BYTES` bytes.
/// A single huge line is cut at a UTF-8 character boundary so IPC payloads,
/// HTML generation and the webview all stay bounded.
fn capped_content(content: &str) -> (String, bool) {
    let mut end = 0usize;
    for (index, line) in content.split_inclusive('\n').enumerate() {
        if index >= QUICK_LOOK_MAX_LINES || end >= QUICK_LOOK_MAX_BYTES {
            break;
        }
        let remaining = QUICK_LOOK_MAX_BYTES - end;
        if line.len() > remaining {
            let mut prefix = remaining;
            while prefix > 0 && !content.is_char_boundary(end + prefix) {
                prefix -= 1;
            }
            end += prefix;
            break;
        }
        end += line.len();
    }
    let truncated = end < content.len();
    (content[..end].to_string(), truncated)
}

fn document_from_content(path: &str, content: String) -> QuickLookDocument {
    let (content, truncated) = capped_content(&content);
    QuickLookDocument {
        path: path.to_string(),
        name: name_from_path(path),
        content,
        truncated,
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
        // One clone for the state that seeds a freshly created window; the
        // event below takes ownership of the original instead of cloning again.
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
    let _ = app.emit("rmd://quicklook-open", QuickLookOpenPayload { document });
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
    use super::{
        capped_content, document_from_content, document_from_disk, QUICK_LOOK_MAX_BYTES,
        QUICK_LOOK_MAX_LINES,
    };

    #[test]
    fn document_from_content_keeps_handoff_content_and_name() {
        let doc = document_from_content(
            r"C:\Users\Ramez\notes\release.md",
            "# Release\n\nHello.".to_string(),
        );
        assert_eq!(doc.path, r"C:\Users\Ramez\notes\release.md");
        assert_eq!(doc.name, "release.md");
        assert_eq!(doc.content, "# Release\n\nHello.");
        assert!(!doc.truncated);
    }

    #[test]
    fn capped_content_keeps_short_documents() {
        let (content, truncated) = capped_content("# Hello\n\nWorld\n");
        assert_eq!(content, "# Hello\n\nWorld\n");
        assert!(!truncated);
    }

    #[test]
    fn capped_content_keeps_documents_under_the_line_limit() {
        let source = (1..=10).map(|i| format!("Line {i}\n")).collect::<String>();
        let (content, truncated) = capped_content(&source);
        assert_eq!(content.lines().count(), QUICK_LOOK_MAX_LINES.min(10));
        assert!(content.contains("Line 1"));
        assert!(!truncated, "10 lines fit under the limit");
    }

    #[test]
    fn capped_content_caps_a_single_huge_line_at_a_char_boundary() {
        let source = "🙂".repeat(QUICK_LOOK_MAX_BYTES / 4 + 10);
        let (content, truncated) = capped_content(&source);
        assert!(truncated);
        assert_eq!(content.len(), QUICK_LOOK_MAX_BYTES);
        assert_eq!(content.chars().count(), QUICK_LOOK_MAX_BYTES / 4);
        assert!(std::str::from_utf8(content.as_bytes()).is_ok());
    }

    #[test]
    fn capped_content_caps_a_document_with_thousands_of_lines() {
        let source = "x\n".repeat(QUICK_LOOK_MAX_LINES + 10);
        let (content, truncated) = capped_content(&source);
        assert!(truncated);
        assert_eq!(content.lines().count(), QUICK_LOOK_MAX_LINES);
        assert!(content.len() <= QUICK_LOOK_MAX_BYTES);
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
        assert!(!doc.truncated);
        let _ = std::fs::remove_file(path);
    }
}
