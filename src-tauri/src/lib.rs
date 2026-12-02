mod markdown;
mod watcher;

use markdown::{render_markdown_to_html, RenderedMarkdown};
use serde::Serialize;
use std::fs;
use std::path::Path;
use tauri::{AppHandle, State};
use watcher::{watch_single_file, FileWatcherState};

#[derive(Debug, Serialize)]
pub struct FileDocument {
    pub path: String,
    pub name: String,
    pub content: String,
    pub size_bytes: u64,
}

#[derive(Debug, Serialize)]
pub struct WorkspaceEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub children: Vec<WorkspaceEntry>,
}

#[tauri::command]
fn render_markdown(source: String) -> RenderedMarkdown {
    render_markdown_to_html(&source)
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
    })
}

#[tauri::command]
fn write_file(path: String, content: String) -> Result<(), String> {
    // TODO(issue): Suppress watcher notification for self-writes and use atomic temp-file rename.
    fs::write(&path, content).map_err(|err| format!("Could not write {path}: {err}"))
}

fn collect_entries(dir: &Path, depth: usize) -> Vec<WorkspaceEntry> {
    if depth > 3 {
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
fn watch_file(
    app: AppHandle,
    state: State<'_, FileWatcherState>,
    path: String,
) -> Result<(), String> {
    watch_single_file(app, &state, &path)
}

pub fn run() {
    // TODO(issue): Parse CLI args (`rmd file.md`), load persisted settings from app config dir,
    // register Quick Look global shortcut / dedicated window, and handle OS file associations.
    tauri::Builder::default()
        .manage(FileWatcherState::default())
        .invoke_handler(tauri::generate_handler![
            render_markdown,
            read_file,
            write_file,
            list_workspace_files,
            watch_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
