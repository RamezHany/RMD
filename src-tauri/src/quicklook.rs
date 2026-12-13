use crate::asset_scope::AssetRootState;
use crate::launch::{LaunchKind, LaunchTarget};
use crate::path_policy::{resolve_existing, resolve_opened_file, PathPolicyState};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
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

#[derive(Debug, Clone, Serialize)]
pub struct QuickLookErrorPayload {
    pub message: String,
}

#[derive(Default)]
pub struct QuickLookState {
    pub last_path: Mutex<Option<String>>,
    document: Mutex<Option<QuickLookDocument>>,
}

/// Snapshot the last Quick Look path before opening a window. The caller must
/// not hold the `last_path` guard while calling `open_quick_look_window`,
/// because that function writes `last_path` again and would deadlock.
fn take_last_open_path(state: &QuickLookState) -> Option<String> {
    let guard = state
        .last_path
        .lock()
        .unwrap_or_else(|err| err.into_inner());
    let path = guard.clone();
    drop(guard);
    path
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

#[cfg(test)]
fn document_from_disk(path: &str) -> Result<QuickLookDocument, String> {
    let content = fs::read_to_string(path)
        .map_err(|err| format!("Could not read {path}: {err}"))?;
    Ok(document_from_content(path, content))
}

/// Read an already scoped path while keeping the document identity supplied by
/// the frontend (tabs are keyed by the original path string).
fn document_from_scoped_disk(path: &str, scoped: &Path) -> Result<QuickLookDocument, String> {
    let content = fs::read_to_string(scoped)
        .map_err(|err| format!("Could not read {path}: {err}"))?;
    Ok(document_from_content(path, content))
}

fn is_virtual_path(path: &str) -> bool {
    path.starts_with("sample://") || path.starts_with("untitled://")
}

/// Quick Look is a command entry point too: canonicalize through the shared
/// policy before reading a disk path supplied over IPC.
fn scoped_quick_look_path(app: &AppHandle, path: &str) -> Result<PathBuf, String> {
    let policy = app
        .try_state::<PathPolicyState>()
        .ok_or_else(|| "Path policy state unavailable".to_string())?;
    resolve_opened_file(path, &policy)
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
        Some(content) => {
            if !is_virtual_path(path) {
                // Keep the handoff content, but never advertise an unscoped
                // disk path that was not resolved through the policy.
                scoped_quick_look_path(app, path)?;
            }
            document_from_content(path, content)
        }
        None => {
            if is_virtual_path(path) {
                return Err(format!("No disk content for virtual path: {path}"));
            }
            let scoped = scoped_quick_look_path(app, path)?;
            document_from_scoped_disk(path, &scoped)?
        }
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
    if !is_virtual_path(&path) {
        let policy = app
            .try_state::<PathPolicyState>()
            .ok_or_else(|| "Path policy state unavailable".to_string())?;
        resolve_existing(&path, &policy)?;
    }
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

/// Restore the editor and report a Quick Look failure instead of swallowing it.
fn fail_quick_look(app: &AppHandle, message: String) -> String {
    // Keep the main editor visible when Quick Look cannot open.
    restore_main_window(app);
    let _ = app.emit(
        "rmd://quicklook-error",
        QuickLookErrorPayload {
            message: message.clone(),
        },
    );
    message
}

/// Open Quick Look for a CLI handoff. A failure is returned to the caller so
/// it can be stored on the launch target and shown in the main window.
pub fn maybe_open_from_launch(app: &AppHandle, target: &LaunchTarget) -> Result<(), String> {
    if target.kind != LaunchKind::QuickLook {
        return Ok(());
    }
    let invalid = target
        .error
        .as_deref()
        .map(str::to_string)
        .or_else(|| {
            if !target.exists {
                Some(format!(
                    "Quick Look path not found: {}",
                    target.path.as_deref().unwrap_or("unknown path")
                ))
            } else if target.path.is_none() {
                Some("Quick Look launch is missing a path".to_string())
            } else {
                None
            }
        });
    if let Some(message) = invalid {
        return Err(fail_quick_look(app, message));
    }
    // Checked above: a Quick Look launch always has a path here.
    let path = target.path.as_deref().unwrap_or_default();
    // CLI targets seed the policy in lib::run before this runs. Validate here
    // too so a forwarded target cannot bypass the shared scope check.
    if !is_virtual_path(path) {
        if let Err(err) = scoped_quick_look_path(app, path) {
            return Err(fail_quick_look(app, err));
        }
    }
    match open_quick_look_window(app, path, None) {
        Ok(()) => {
            if let Some(main) = app.get_webview_window("main") {
                let _ = main.hide();
            }
            Ok(())
        }
        Err(err) => Err(fail_quick_look(app, err)),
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
                    // Snapshot under the lock and release it before opening: the
                    // window code writes last_path again and would deadlock.
                    if let Some(path) = take_last_open_path(&state) {
                        if let Err(err) = open_quick_look_window(app, &path, None) {
                            let _ = fail_quick_look(app, err);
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
        capped_content, document_from_content, document_from_disk, take_last_open_path,
        QuickLookErrorPayload, QuickLookState, QUICK_LOOK_MAX_BYTES, QUICK_LOOK_MAX_LINES,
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

    #[test]
    fn take_last_open_path_releases_lock_before_returning() {
        use std::sync::{mpsc, Arc, Barrier};
        use std::thread;
        use std::time::Duration;

        let state = Arc::new(QuickLookState::default());
        *state
            .last_path
            .lock()
            .unwrap_or_else(|err| err.into_inner()) = Some("/tmp/last.md".to_string());

        let start = Arc::new(Barrier::new(3));
        let (taken_tx, taken_rx) = mpsc::channel();
        let (relock_tx, relock_rx) = mpsc::channel();

        let take_state = Arc::clone(&state);
        let take_start = Arc::clone(&start);
        let taker = thread::spawn(move || {
            take_start.wait();
            taken_tx
                .send(take_last_open_path(&take_state))
                .expect("send taken path");
        });

        let relock_state = Arc::clone(&state);
        let relock_start = Arc::clone(&start);
        let relocker = thread::spawn(move || {
            relock_start.wait();
            let guard = relock_state
                .last_path
                .lock()
                .unwrap_or_else(|err| err.into_inner());
            relock_tx.send(guard.clone()).expect("send re-locked path");
        });

        start.wait();
        // If the snapshot helper kept the guard alive, one of these receives
        // times out instead of hanging the whole suite.
        let taken = taken_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("take_last_open_path blocked");
        let re_locked = relock_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("last_path re-lock blocked");
        assert_eq!(taken.as_deref(), Some("/tmp/last.md"));
        assert_eq!(re_locked.as_deref(), Some("/tmp/last.md"));
        taker.join().expect("taker thread panicked");
        relocker.join().expect("relocker thread panicked");
    }

    #[test]
    fn quick_look_error_payload_serializes_message() {
        let payload = QuickLookErrorPayload {
            message: "Could not read note.md".to_string(),
        };
        let json = serde_json::to_value(payload).expect("serialize error payload");
        assert_eq!(
            json,
            serde_json::json!({ "message": "Could not read note.md" })
        );
    }
}
