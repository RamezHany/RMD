use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const DEBOUNCE: Duration = Duration::from_millis(200);
const SELF_WRITE_SUPPRESS: Duration = Duration::from_millis(800);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "PascalCase")]
pub enum WatcherEventKind {
    Modified,
    Removed,
}

#[derive(Debug, Clone, Serialize)]
pub struct FileWatcherEvent {
    pub kind: WatcherEventKind,
    pub path: String,
}

#[derive(Default)]
struct WatcherShared {
    self_writes: Mutex<HashMap<String, Instant>>,
    last_emit: Mutex<HashMap<String, Instant>>,
}

fn normalize_watch_key(path: &str) -> String {
    path.replace('\\', "/").trim_end_matches('/').to_lowercase()
}

impl WatcherShared {
    fn note_self_write(&self, path: &str) {
        if let Ok(mut map) = self.self_writes.lock() {
            map.insert(
                normalize_watch_key(path),
                Instant::now() + SELF_WRITE_SUPPRESS,
            );
        }
    }

    fn should_suppress(&self, path: &str) -> bool {
        let Ok(mut map) = self.self_writes.lock() else {
            return false;
        };
        let now = Instant::now();
        map.retain(|_, until| *until > now);
        map.contains_key(&normalize_watch_key(path))
    }

    fn allow_emit(&self, key: &str) -> bool {
        let Ok(mut map) = self.last_emit.lock() else {
            return true;
        };
        let now = Instant::now();
        if let Some(prev) = map.get(key) {
            if now.duration_since(*prev) < DEBOUNCE {
                return false;
            }
        }
        map.insert(key.to_string(), now);
        true
    }
}

pub struct FileWatcherState {
    watcher: Mutex<Option<RecommendedWatcher>>,
    watched_paths: Mutex<HashSet<PathBuf>>,
    shared: Arc<WatcherShared>,
}

impl Default for FileWatcherState {
    fn default() -> Self {
        Self {
            watcher: Mutex::new(None),
            watched_paths: Mutex::new(HashSet::new()),
            shared: Arc::new(WatcherShared::default()),
        }
    }
}

impl FileWatcherState {
    pub fn note_self_write(&self, path: &str) {
        self.shared.note_self_write(path);
    }
}

fn emit_event(app: &AppHandle, shared: &WatcherShared, kind: WatcherEventKind, path: &Path) {
    let display = path.to_string_lossy().into_owned();
    let canonical = path
        .canonicalize()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|_| display.clone());

    // An atomic save is a delete of the old file plus a create of the new one.
    // Suppress every event kind for paths RMD just wrote, including Remove.
    if shared.should_suppress(&display) || shared.should_suppress(&canonical) {
        return;
    }

    let emit_key = format!("{kind:?}:{}", normalize_watch_key(&canonical));
    if !shared.allow_emit(&emit_key) {
        return;
    }

    let _ = app.emit(
        "rmd://file-watcher-event",
        FileWatcherEvent {
            kind,
            path: display,
        },
    );
}

/// Watch many open file paths at once. Replaces any previous watch set.
pub fn watch_files(
    app: AppHandle,
    state: &FileWatcherState,
    paths: Vec<String>,
) -> Result<(), String> {
    let unique: HashSet<PathBuf> = paths
        .into_iter()
        .filter(|p| !p.is_empty())
        .filter(|p| !p.starts_with("sample://") && !p.starts_with("untitled://"))
        .map(PathBuf::from)
        .filter(|p| p.exists())
        .collect();

    {
        let mut watched = state
            .watched_paths
            .lock()
            .map_err(|_| "File watcher lock poisoned".to_string())?;
        if *watched == unique {
            return Ok(());
        }
        *watched = unique.clone();
    }

    let app_for_cb = app.clone();
    let shared = Arc::clone(&state.shared);

    let mut watcher = notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
        let Ok(event) = res else {
            return;
        };
        match event.kind {
            EventKind::Remove(_) => {
                for path in event.paths {
                    emit_event(&app_for_cb, &shared, WatcherEventKind::Removed, &path);
                }
            }
            EventKind::Modify(_) | EventKind::Create(_) | EventKind::Any => {
                for path in event.paths {
                    if path.exists() {
                        emit_event(&app_for_cb, &shared, WatcherEventKind::Modified, &path);
                    } else {
                        emit_event(&app_for_cb, &shared, WatcherEventKind::Removed, &path);
                    }
                }
            }
            _ => {}
        }
    })
    .map_err(|err| format!("Failed to initialize file watcher: {err}"))?;

    for path in &unique {
        watcher
            .watch(path, RecursiveMode::NonRecursive)
            .map_err(|err| format!("Failed to watch {}: {err}", path.display()))?;
    }

    let mut guard = state
        .watcher
        .lock()
        .map_err(|_| "File watcher lock poisoned".to_string())?;
    *guard = Some(watcher);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn self_write_suppression_active_after_note() {
        let state = FileWatcherState::default();
        state.note_self_write("/tmp/demo.md");
        assert!(state.shared.should_suppress("/tmp/demo.md"));
    }

    #[test]
    fn self_write_suppression_matches_normalized_paths() {
        let state = FileWatcherState::default();
        state.note_self_write(r"C:\Users\Ramez\notes\demo.md");
        assert!(state.shared.should_suppress("C:/Users/Ramez/notes/demo.md"));
        assert!(!state.shared.should_suppress("C:/Users/Ramez/notes/other.md"));
    }

    #[test]
    fn debounce_blocks_rapid_emits() {
        let shared = WatcherShared::default();
        assert!(shared.allow_emit("Modified:/tmp/a.md"));
        assert!(!shared.allow_emit("Modified:/tmp/a.md"));
    }
}
