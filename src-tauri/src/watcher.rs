use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::path::Path;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
pub struct FileChangedPayload {
    pub path: String,
}

pub struct FileWatcherState {
    watcher: Mutex<Option<RecommendedWatcher>>,
}

impl Default for FileWatcherState {
    fn default() -> Self {
        Self {
            watcher: Mutex::new(None),
        }
    }
}

/// Start watching a single file path and emit `rmd://file-changed` events to the frontend.
/// TODO(issue): Add debouncing, self-write suppression after save/autosave, and reload conflict UI.
pub fn watch_single_file(
    app: AppHandle,
    state: &FileWatcherState,
    file_path: &str,
) -> Result<(), String> {
    let target = file_path.to_string();
    let mut watcher = notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
        if let Ok(event) = res {
            if event.kind.is_modify() || event.kind.is_create() {
                let _ = app.emit(
                    "rmd://file-changed",
                    FileChangedPayload {
                        path: target.clone(),
                    },
                );
            }
        }
    })
    .map_err(|err| format!("Failed to initialize file watcher: {err}"))?;

    watcher
        .watch(Path::new(file_path), RecursiveMode::NonRecursive)
        .map_err(|err| format!("Failed to watch {file_path}: {err}"))?;

    let mut guard = state
        .watcher
        .lock()
        .map_err(|_| "File watcher lock poisoned".to_string())?;
    *guard = Some(watcher);

    Ok(())
}
