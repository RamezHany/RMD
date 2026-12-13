mod asset_scope;
mod atomic_write;
mod error_log;
mod launch;
pub mod markdown;
mod os_integration;
mod quicklook;
mod settings;
mod updates;
mod watcher;

use asset_scope::AssetRootState;
use launch::{
    failed_launch_target, parse_env_launch_args, parse_launch_args, LaunchState, LaunchTarget,
};
use markdown::{
    render_markdown_chunk_with_roots, render_markdown_to_html_with_base_and_roots,
    RenderedMarkdown,
};
use quicklook::QuickLookState;
use serde::Serialize;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalRect, PhysicalSize, Position, Size, State,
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

/// Attributes and mode bits do not capture ACLs. Probing with a write open
/// catches a denial that would otherwise only surface on save; only a genuine
/// permission denial counts, so a missing file or a directory stays writable.
fn effectively_read_only(path: &Path) -> bool {
    fs::OpenOptions::new()
        .write(true)
        .open(path)
        .map(|_| false)
        .unwrap_or_else(|err| err.kind() == io::ErrorKind::PermissionDenied)
}

/// Combined badge shown in the editor: either the metadata says read-only or
/// an actual write probe was denied.
fn read_only_for(path: &Path, metadata: &fs::Metadata) -> bool {
    is_read_only(metadata) || effectively_read_only(path)
}

/// Turn an I/O failure into an actionable save message for the frontend.
fn save_error(path: &str, err: &io::Error) -> String {
    match err.kind() {
        io::ErrorKind::PermissionDenied => format!(
            "Could not save {path}: permission denied. The file may be read-only or blocked by an ACL. Use Save As to write a copy."
        ),
        io::ErrorKind::NotFound => format!(
            "Could not save {path}: the containing folder does not exist. Create it or use Save As to choose an existing folder."
        ),
        io::ErrorKind::AlreadyExists => format!(
            "Could not save {path}: a temporary file already exists at this location. Try again."
        ),
        _ => format!("Could not save {path}: {err}"),
    }
}

static WRITE_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Atomically replace `path` through a freshly created, unpredictable temp
/// file. `create_new` refuses a pre-planted file or symlink, and the temp file
/// is removed on every failure path.
fn atomic_write(path: &Path, content: &str) -> io::Result<()> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("untitled.md");
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_nanos())
        .unwrap_or(0);
    let counter = WRITE_COUNTER.fetch_add(1, Ordering::Relaxed);
    let temp = parent.join(format!(
        ".{name}.rmd-tmp-{}-{nanos}-{counter}",
        std::process::id()
    ));

    let mut file = OpenOptions::new().write(true).create_new(true).open(&temp)?;
    let result = (|| -> io::Result<()> {
        file.write_all(content.as_bytes())?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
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
    state: State<'_, AssetRootState>,
) -> RenderedMarkdown {
    let dir = base_dir
        .as_deref()
        .map(Path::new)
        .filter(|p| !p.as_os_str().is_empty());
    match max_lines {
        Some(limit) if limit > 0 => {
            render_markdown_chunk_with_roots(&source, dir, limit, &state)
        }
        _ => render_markdown_to_html_with_base_and_roots(&source, dir, &state),
    }
}

/// Register directories whose files may be exposed through `asset://`.
/// The frontend calls this when it restores a workspace or opens a document;
/// the file commands below also register defensively.
#[tauri::command]
fn register_asset_roots(
    app: AppHandle,
    state: State<'_, AssetRootState>,
    paths: Vec<String>,
) -> Result<(), String> {
    for path in paths {
        state.register(&app, Path::new(&path))?;
    }
    Ok(())
}

/// Validate a path from Write mode against the same roots used by the renderer.
#[tauri::command]
fn resolve_asset_url(
    src: String,
    base_dir: Option<String>,
    state: State<'_, AssetRootState>,
) -> Option<String> {
    let dir = base_dir
        .as_deref()
        .map(Path::new)
        .filter(|p| !p.as_os_str().is_empty());
    markdown::resolve_allowed_image_path(&src, dir, &state)
}

#[tauri::command]
fn read_file(
    app: AppHandle,
    state: State<'_, AssetRootState>,
    path: String,
) -> Result<FileDocument, String> {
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
    // A file opened through this command is trusted: its directory becomes an
    // asset root so relative images in the document render.
    state.register_parent(&app, file_path);
    let read_only = read_only_for(file_path, &metadata);

    Ok(FileDocument {
        path,
        name,
        content,
        size_bytes: metadata.len(),
        read_only,
    })
}

fn write_file_inner(path: &str, content: &str) -> Result<(), String> {
    let file_path = Path::new(path);
    // Keep the fast attribute/mode rejection so an explicitly read-only file
    // never reaches the write probe (rename could otherwise replace it).
    if let Ok(metadata) = fs::metadata(file_path) {
        if is_read_only(&metadata) {
            return Err(save_error(
                path,
                &io::Error::new(io::ErrorKind::PermissionDenied, "file is read-only"),
            ));
        }
    }
    atomic_write::write(file_path, content.as_bytes())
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
    app: AppHandle,
    asset_state: State<'_, AssetRootState>,
    path: String,
    content: String,
    state: State<'_, FileWatcherState>,
) -> Result<FileDocument, String> {
    let file_path = Path::new(&path);
    if let Some(parent) = file_path.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            fs::create_dir_all(parent)
                .map_err(|err| save_error(&path, &err))?;
        }
    }
    state.note_self_write(&path);
    write_file_inner(&path, &content)?;
    state.note_self_write(&path);
    asset_state.register_parent(&app, file_path);
    read_file(app, asset_state, path)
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
fn list_workspace_files(
    app: AppHandle,
    asset_state: State<'_, AssetRootState>,
    root: String,
) -> Result<Vec<WorkspaceEntry>, String> {
    let root_path = Path::new(&root);
    if !root_path.exists() {
        return Err(format!("Workspace path does not exist: {root}"));
    }
    // Opening a workspace makes its images available to the asset protocol.
    let _ = asset_state.register(&app, root_path);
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

/// Opens the native print dialog. On Windows the user can choose Save as PDF.
#[tauri::command]
fn print_document(app: AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;
    window.print().map_err(|err| err.to_string())
}

/// Physical work-area rectangle for a snap-layout zone. Returning `None` for
/// `maximize` keeps the native maximize path separate from manual snapping.
fn snap_rect(zone: &str, work: &PhysicalRect<i32, u32>) -> Option<(i32, i32, u32, u32)> {
    let half_width = work.size.width / 2;
    let half_height = work.size.height / 2;
    let x = work.position.x;
    let y = work.position.y;
    match zone {
        // `left`/`right` mirror the two tiles Windows shows on first hover.
        "left" => Some((x, y, half_width, work.size.height)),
        "right" => Some((x + half_width as i32, y, work.size.width - half_width, work.size.height)),
        "top-left" => Some((x, y, half_width, half_height)),
        "top-right" => Some((x + half_width as i32, y, work.size.width - half_width, half_height)),
        "bottom-left" => Some((x, y + half_height as i32, half_width, work.size.height - half_height)),
        "bottom-right" => Some((
            x + half_width as i32,
            y + half_height as i32,
            work.size.width - half_width,
            work.size.height - half_height,
        )),
        _ => None,
    }
}

/// The frameless title bar has no native HTMAXBUTTON region, so the flyout
/// positions the window itself instead of relying on Windows Snap Layouts.
#[tauri::command]
fn snap_window(app: AppHandle, zone: String) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;
    if zone == "maximize" {
        if window.is_maximized().unwrap_or(false) {
            window.unmaximize().map_err(|e| e.to_string())?;
        } else {
            window.maximize().map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    let monitor = app
        .primary_monitor()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "No primary monitor available".to_string())?;
    let work = monitor.work_area();
    if window.is_maximized().unwrap_or(false) {
        window.unmaximize().map_err(|e| e.to_string())?;
    }
    let (x, y, width, height) =
        snap_rect(&zone, work).ok_or_else(|| format!("Unknown snap zone: {zone}"))?;
    if width == 0 || height == 0 {
        return Err("Monitor work area is too small to snap".to_string());
    }
    window
        .set_position(Position::Physical(PhysicalPosition::new(x, y)))
        .map_err(|e| e.to_string())?;
    window
        .set_size(Size::Physical(PhysicalSize::new(width, height)))
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn run() {
    let initial_launch = parse_env_launch_args();

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            let cwd_path = PathBuf::from(&cwd);
            let target = parse_launch_args(&argv, &cwd_path);
            if let (Some(path), Some(assets)) = (
                target.path.as_deref(),
                app.try_state::<AssetRootState>(),
            ) {
                assets.register_parent(app, Path::new(path));
            }
            let is_quick_look = target.kind == launch::LaunchKind::QuickLook;
            let result = if is_quick_look {
                quicklook::maybe_open_from_launch(app, &target)
            } else {
                Ok(())
            };
            let quick_look_failed = result.is_err();
            let target = match result {
                Ok(()) => target,
                Err(err) => failed_launch_target(&target, &err),
            };
            // Always persist and emit the target, including failures: the user
            // may have launched from a second instance before listeners attach.
            if let Some(state) = app.try_state::<LaunchState>() {
                state.set_target(target.clone());
            }
            // A successful Quick Look launch hides the editor; keep it hidden.
            if !is_quick_look || quick_look_failed {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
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
        .manage(AssetRootState::default())
        .setup(move |app| {
            let handle = app.handle().clone();
            if let (Ok(resource_dir), Some(assets)) = (
                handle.path().resource_dir(),
                handle.try_state::<AssetRootState>(),
            ) {
                let _ = assets.register(&handle, &resource_dir);
            }
            error_log::init_error_log(&handle);
            fit_main_window_to_work_area(&handle);
            if let Err(err) = quicklook::maybe_open_from_launch(&handle, &initial_launch) {
                // The frontend is not listening yet during setup; it reads the
                // stored target on mount and shows the failure notice then.
                if let Some(state) = handle.try_state::<LaunchState>() {
                    state.set_target(failed_launch_target(&initial_launch, &err));
                }
            }
            let _ = quicklook::setup_tray(&handle);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            render_markdown,
            register_asset_roots,
            resolve_asset_url,
            read_file,
            write_file,
            create_file,
            list_workspace_files,
            watch_open_files,
            snap_window,
            print_document,
            get_launch_target,
            settings::load_settings,
            settings::save_settings,
            updates::check_for_updates,
            quicklook::show_quick_look,
            quicklook::quick_look_document,
            quicklook::close_quick_look,
            quicklook::promote_quick_look_to_editor,
            quicklook::probe_explorer_markdown_selection,
            os_integration::set_launch_at_login,
            os_integration::set_markdown_file_association,
            os_integration::register_recent_document,
            error_log::log_webview_error,
            error_log::get_diagnostics
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::{
        collect_entries, effectively_read_only, read_only_for, save_error, snap_rect,
        write_file_inner, WorkspaceEntry,
    };
    use std::fs;
    use std::io;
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

    #[cfg(unix)]
    #[test]
    fn read_only_badge_detects_mode_0444() {
        use std::os::unix::fs::PermissionsExt;
        let path = temp_path("badge.md");
        fs::write(&path, "x").expect("create file");
        fs::set_permissions(&path, fs::Permissions::from_mode(0o444)).expect("chmod 0444");
        let metadata = fs::metadata(&path).expect("metadata");
        assert!(
            read_only_for(Path::new(&path), &metadata),
            "a 0o444 file must badge as read-only"
        );

        fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).expect("chmod 0644");
        let metadata = fs::metadata(&path).expect("metadata");
        assert!(
            !read_only_for(Path::new(&path), &metadata),
            "a 0o644 file must badge as writable"
        );
        let _ = fs::remove_file(path);
    }

    #[test]
    fn read_only_probe_ignores_missing_files() {
        let missing = temp_path("never-created.md");
        assert!(
            !effectively_read_only(Path::new(&missing)),
            "a missing file is not a permission denial"
        );
    }

    #[test]
    fn save_error_messages_are_actionable() {
        let denied = save_error(
            "/docs/note.md",
            &io::Error::new(io::ErrorKind::PermissionDenied, "denied"),
        );
        assert!(denied.contains("read-only"), "{denied}");
        assert!(denied.contains("ACL"), "{denied}");
        assert!(denied.contains("Save As"), "{denied}");

        let missing = save_error("/docs/note.md", &io::Error::from(io::ErrorKind::NotFound));
        assert!(missing.contains("folder"), "{missing}");

        let collision = save_error(
            "/docs/note.md",
            &io::Error::from(io::ErrorKind::AlreadyExists),
        );
        assert!(collision.contains("temporary"), "{collision}");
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
    fn snap_zones_cover_the_work_area_without_gaps() {
        use tauri::PhysicalRect;
        let work = PhysicalRect {
            position: tauri::PhysicalPosition::new(100, 50),
            size: tauri::PhysicalSize::new(1600, 900),
        };
        assert_eq!(snap_rect("left", &work), Some((100, 50, 800, 900)));
        assert_eq!(snap_rect("right", &work), Some((900, 50, 800, 900)));
        assert_eq!(snap_rect("top-left", &work), Some((100, 50, 800, 450)));
        assert_eq!(snap_rect("bottom-right", &work), Some((900, 500, 800, 450)));
        assert_eq!(snap_rect("maximize", &work), None);
        assert_eq!(snap_rect("unknown", &work), None);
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
