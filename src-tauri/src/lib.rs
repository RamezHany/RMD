mod launch;
pub mod markdown;
mod os_integration;
mod quicklook;
mod settings;
mod watcher;

use launch::{parse_env_launch_args, parse_launch_args, LaunchState, LaunchTarget};
use markdown::{render_markdown_chunk, render_markdown_to_html_with_base, RenderedMarkdown};
use quicklook::QuickLookState;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Position, Size, State,
};
use watcher::{watch_files, FileWatcherState};

#[derive(Debug, Serialize)]
pub struct FileDocument {
    pub path: String,
    pub name: String,
    pub content: String,
    pub size_bytes: u64,
    pub read_only: bool,
}

fn is_read_only(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_READONLY: u32 = 0x1;
        metadata.file_attributes() & FILE_ATTRIBUTE_READONLY != 0
    }
    #[cfg(not(windows))]
    {
        metadata.permissions().readonly()
    }
}

#[derive(Debug, Serialize)]
pub struct WorkspaceEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub children: Vec<WorkspaceEntry>,
}

#[tauri::command]
fn render_markdown(
    source: String,
    base_dir: Option<String>,
    max_lines: Option<usize>,
) -> RenderedMarkdown {
    let dir = base_dir
        .as_deref()
        .map(Path::new)
        .filter(|p| !p.as_os_str().is_empty());
    match max_lines {
        Some(limit) if limit > 0 => render_markdown_chunk(&source, dir, limit),
        _ => render_markdown_to_html_with_base(&source, dir),
    }
}

#[tauri::command]
fn read_file(path: String) -> Result<FileDocument, String> {
    let file_path = Path::new(&path);
    let content = fs::read_to_string(file_path)
        .map_err(|err| format!("Could not read {}: {err}", file_path.display()))?;
    let metadata = fs::metadata(file_path)
        .map_err(|err| format!("Could not inspect {}: {err}", file_path.display()))?;
    let name = file_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("untitled.md")
        .to_string();

    Ok(FileDocument {
        path,
        name,
        content,
        size_bytes: metadata.len(),
        read_only: is_read_only(&metadata),
    })
}

fn write_file_inner(path: &str, content: &str) -> Result<(), String> {
    let file_path = Path::new(path);
    match fs::metadata(file_path) {
        Ok(metadata) if is_read_only(&metadata) => {
            return Err(format!(
                "Could not save {path}: the file is read-only. Use Save As to write a copy."
            ));
        }
        Ok(_) => {}
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
        Err(err) => return Err(format!("Could not inspect {path}: {err}")),
    }
    let parent = file_path.parent().filter(|p| !p.as_os_str().is_empty());
    let dir = parent.unwrap_or_else(|| Path::new("."));
    let file_name = file_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("untitled.md");
    let temp_path = dir.join(format!(".{file_name}.rmd-tmp"));
    fs::write(&temp_path, content)
        .map_err(|err| format!("Could not write temp file for {path}: {err}"))?;
    fs::rename(&temp_path, file_path).map_err(|err| {
        let _ = fs::remove_file(&temp_path);
        format!("Could not finalize write to {path}: {err}")
    })?;
    Ok(())
}

#[tauri::command]
fn write_file(
    path: String,
    content: String,
    state: State<'_, FileWatcherState>,
) -> Result<(), String> {
    // Mark before the write too: notify can deliver the rename/delete event
    // before the command returns to the frontend.
    state.note_self_write(&path);
    write_file_inner(&path, &content)?;
    state.note_self_write(&path);
    Ok(())
}

#[tauri::command]
fn create_file(
    path: String,
    content: String,
    state: State<'_, FileWatcherState>,
) -> Result<FileDocument, String> {
    let file_path = Path::new(&path);
    if let Some(parent) = file_path.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            fs::create_dir_all(parent)
                .map_err(|err| format!("Could not create directory {}: {err}", parent.display()))?;
        }
    }
    state.note_self_write(&path);
    write_file_inner(&path, &content)?;
    state.note_self_write(&path);
    read_file(path)
}

/// A high bound only guards against directory cycles; normal workspaces are
/// walked to their full depth.
const MAX_TREE_DEPTH: usize = 32;

fn collect_entries(dir: &Path, depth: usize) -> Vec<WorkspaceEntry> {
    if depth > MAX_TREE_DEPTH {
        return Vec::new();
    }
    let Ok(read_dir) = fs::read_dir(dir) else {
        return Vec::new();
    };

    let mut entries: Vec<WorkspaceEntry> = read_dir
        .filter_map(|entry| entry.ok())
        .filter_map(|entry| {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || name == "node_modules" || name == "target" {
                return None;
            }
            let is_dir = path.is_dir();
            if !is_dir {
                let is_md = path
                    .extension()
                    .and_then(|ext| ext.to_str())
                    .map(|ext| matches!(ext.to_ascii_lowercase().as_str(), "md" | "markdown"))
                    .unwrap_or(false);
                if !is_md {
                    return None;
                }
            }
            let children = if is_dir {
                collect_entries(&path, depth + 1)
            } else {
                Vec::new()
            };
            Some(WorkspaceEntry {
                name,
                path: path.to_string_lossy().to_string(),
                is_dir,
                children,
            })
        })
        .collect();

    entries.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then(a.name.cmp(&b.name)));
    entries
}

#[tauri::command]
fn list_workspace_files(root: String) -> Result<Vec<WorkspaceEntry>, String> {
    let root_path = Path::new(&root);
    if !root_path.exists() {
        return Err(format!("Workspace path does not exist: {root}"));
    }
    Ok(collect_entries(root_path, 0))
}

#[tauri::command]
fn watch_open_files(
    app: AppHandle,
    state: State<'_, FileWatcherState>,
    paths: Vec<String>,
) -> Result<(), String> {
    watch_files(app, &state, paths)
}

#[tauri::command]
fn get_launch_target(state: State<'_, LaunchState>) -> LaunchTarget {
    state
        .target
        .lock()
        .map(|guard| guard.clone())
        .unwrap_or_else(|_| LaunchTarget::none())
}

/// Keep the initial window inside the monitor's work area, even when Windows
/// restores a maximized state from a previous session.
fn fit_main_window_to_work_area(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let Ok(Some(monitor)) = app.primary_monitor() else {
        return;
    };
    let work = monitor.work_area();
    if work.size.width == 0 || work.size.height == 0 {
        return;
    }
    if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
    }

    let scale = monitor.scale_factor().max(1.0);
    let width = ((1440.0 * scale).round() as u32).min(work.size.width.saturating_sub(8));
    let height = ((900.0 * scale).round() as u32).min(work.size.height.saturating_sub(8));
    if width == 0 || height == 0 {
        return;
    }
    let x = work.position.x + ((work.size.width as i64 - width as i64) / 2) as i32;
    let y = work.position.y + ((work.size.height as i64 - height as i64) / 2) as i32;
    let _ = window.set_position(Position::Physical(PhysicalPosition::new(x, y)));
    let _ = window.set_size(Size::Physical(PhysicalSize::new(width, height)));
}

pub fn run() {
    let initial_launch = parse_env_launch_args();

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            let cwd_path = PathBuf::from(&cwd);
            let target = parse_launch_args(&argv, &cwd_path);
            if target.kind == launch::LaunchKind::QuickLook {
                quicklook::maybe_open_from_launch(app, &target);
                return;
            }
            if target.kind != launch::LaunchKind::None {
                if let Some(state) = app.try_state::<LaunchState>() {
                    state.set_target(target.clone());
                }
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            let _ = app.emit("rmd://open-launch-target", target);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![]),
        ))
        .manage(LaunchState::new(initial_launch.clone()))
        .manage(FileWatcherState::default())
        .manage(QuickLookState::default())
        .setup(move |app| {
            let handle = app.handle().clone();
            fit_main_window_to_work_area(&handle);
            quicklook::maybe_open_from_launch(&handle, &initial_launch);
            let _ = quicklook::setup_tray(&handle);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            render_markdown,
            read_file,
            write_file,
            create_file,
            list_workspace_files,
            watch_open_files,
            get_launch_target,
            settings::load_settings,
            settings::save_settings,
            quicklook::show_quick_look,
            quicklook::quick_look_document,
            quicklook::close_quick_look,
            quicklook::promote_quick_look_to_editor,
            quicklook::probe_explorer_markdown_selection,
            os_integration::set_launch_at_login,
            os_integration::set_markdown_file_association
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::{collect_entries, write_file_inner, WorkspaceEntry};
    use std::fs;
    use std::path::Path;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_path(name: &str) -> String {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        std::env::temp_dir()
            .join(format!("rmd-test-{nanos}-{name}"))
            .to_string_lossy()
            .into_owned()
    }

    #[test]
    fn write_file_replaces_atomically() {
        let path = temp_path("note.md");
        write_file_inner(&path, "one").expect("first write");
        write_file_inner(&path, "two").expect("second write");
        let content = fs::read_to_string(&path).expect("read back");
        assert_eq!(content, "two");
        let _ = fs::remove_file(path);
    }

    #[test]
    fn write_file_rejects_read_only_file() {
        let path = temp_path("readonly.md");
        write_file_inner(&path, "one").expect("create");
        let mut permissions = fs::metadata(&path).expect("metadata").permissions();
        permissions.set_readonly(true);
        fs::set_permissions(&path, permissions).expect("set read-only");
        let error = write_file_inner(&path, "two").expect_err("read-only save must fail");
        assert!(error.contains("read-only"), "unexpected error: {error}");
        let mut permissions = fs::metadata(&path).expect("metadata").permissions();
        permissions.set_readonly(false);
        fs::set_permissions(&path, permissions).expect("restore permissions");
        assert_eq!(fs::read_to_string(&path).expect("read back"), "one");
        let _ = fs::remove_file(path);
    }

    #[test]
    fn workspace_tree_includes_files_beyond_three_levels() {
        fn has_file(entries: &[WorkspaceEntry], name: &str) -> bool {
            entries.iter().any(|entry| {
                if entry.is_dir {
                    has_file(&entry.children, name)
                } else {
                    entry.name == name
                }
            })
        }

        let root = temp_path("tree-root");
        let deep = Path::new(&root).join("level1/level2/level3/level4");
        fs::create_dir_all(&deep).expect("create nested folders");
        fs::write(deep.join("l4.md"), "# deep").expect("write deep file");
        let entries = collect_entries(Path::new(&root), 0);
        assert!(has_file(&entries, "l4.md"), "deep file was missing");
        fs::remove_dir_all(&root).expect("clean up");
    }

    #[test]
    fn create_file_writes_and_returns_document() {
        let path = temp_path("created.md");
        write_file_inner(&path, "# hi\n").expect("create");
        let content = fs::read_to_string(&path).expect("read");
        assert_eq!(content, "# hi\n");
        let _ = fs::remove_file(path);
    }
}
