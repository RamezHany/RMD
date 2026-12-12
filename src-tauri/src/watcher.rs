use crate::path_policy::{resolve_existing, PathPolicyState};
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const DEBOUNCE: Duration = Duration::from_millis(200);
const SELF_WRITE_SUPPRESS: Duration = Duration::from_millis(800);
// Keep only recently-seen debounce keys so a long-running session with many
// different files does not grow last_emit without bound.
const LAST_EMIT_RETENTION: Duration = Duration::from_secs(10);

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
    let binding = path.replace('\\', "/");
    let normalized = binding.trim_end_matches('/');
    // Only case-insensitive filesystems need case folding. On Linux, folding
    // would make distinct files collide in the suppression/debounce maps.
    if cfg!(windows) || cfg!(target_os = "macos") {
        normalized.to_lowercase()
    } else {
        normalized.to_string()
    }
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
        // Drop keys that can no longer affect the debounce window.
        map.retain(|_, prev| now.duration_since(*prev) < LAST_EMIT_RETENTION);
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
    // Paths that could not be registered on the last attempt. Their presence
    // forces a retry even when the requested set matches watched_paths.
    failed_paths: Mutex<HashSet<PathBuf>>,
    shared: Arc<WatcherShared>,
}

impl Default for FileWatcherState {
    fn default() -> Self {
        Self {
            watcher: Mutex::new(None),
            watched_paths: Mutex::new(HashSet::new()),
            failed_paths: Mutex::new(HashSet::new()),
            shared: Arc::new(WatcherShared::default()),
        }
    }
}

impl FileWatcherState {
    pub fn note_self_write(&self, path: &str) {
        self.shared.note_self_write(path);
    }
}

/// Small abstraction over notify's watcher so partial registration can be
/// tested without touching the filesystem.
trait PathWatcher {
    fn watch_path(&mut self, path: &Path) -> Result<(), String>;
}

impl PathWatcher for RecommendedWatcher {
    fn watch_path(&mut self, path: &Path) -> Result<(), String> {
        Watcher::watch(self, path, RecursiveMode::NonRecursive).map_err(|err| err.to_string())
    }
}

/// Register every path, collecting successes and failures rather than aborting
/// on the first failure.
fn register_paths<W: PathWatcher>(
    watcher: &mut W,
    paths: &HashSet<PathBuf>,
) -> (HashSet<PathBuf>, Vec<(PathBuf, String)>) {
    let mut watched = HashSet::new();
    let mut failures = Vec::new();
    for path in paths {
        match watcher.watch_path(path) {
            Ok(()) => {
                watched.insert(path.clone());
            }
            Err(err) => failures.push((path.clone(), err)),
        }
    }
    (watched, failures)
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
    policy: &PathPolicyState,
    paths: Vec<String>,
) -> Result<(), String> {
    let unique: HashSet<PathBuf> = paths
        .into_iter()
        .filter(|p| !p.is_empty())
        .filter(|p| !p.starts_with("sample://") && !p.starts_with("untitled://"))
        .filter_map(|p| resolve_existing(&p, policy).ok())
        .collect();

    {
        let watched = state
            .watched_paths
            .lock()
            .map_err(|_| "File watcher lock poisoned".to_string())?;
        let failed = state
            .failed_paths
            .lock()
            .map_err(|_| "File watcher lock poisoned".to_string())?;
        // Only skip when the previous call fully succeeded. A partial failure
        // must be retried even if the requested paths are unchanged.
        if *watched == unique && failed.is_empty() {
            return Ok(());
        }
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

    // Register all paths before committing any state. A failure for one file
    // must not prevent the others from being watched, nor be remembered as if
    // it had succeeded.
    let (registered, failures) = register_paths(&mut watcher, &unique);

    let mut guard = state
        .watcher
        .lock()
        .map_err(|_| "File watcher lock poisoned".to_string())?;
    *guard = Some(watcher);
    drop(guard);

    let failed: HashSet<PathBuf> = failures.iter().map(|(path, _)| path.clone()).collect();
    {
        let mut watched = state
            .watched_paths
            .lock()
            .map_err(|_| "File watcher lock poisoned".to_string())?;
        *watched = registered;
    }
    {
        let mut previous_failures = state
            .failed_paths
            .lock()
            .map_err(|_| "File watcher lock poisoned".to_string())?;
        *previous_failures = failed;
    }

    if !failures.is_empty() {
        let details: Vec<String> = failures
            .iter()
            .map(|(path, err)| format!("{}: {}", path.display(), err))
            .collect();
        return Err(format!("Failed to watch: {}", details.join("; ")));
    }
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

    #[test]
    fn watch_key_case_folding_is_platform_specific() {
        let key = normalize_watch_key("/tmp/Notes/Demo.md");
        if cfg!(windows) || cfg!(target_os = "macos") {
            assert_eq!(key, "/tmp/notes/demo.md");
        } else {
            assert_eq!(key, "/tmp/Notes/Demo.md");
        }

        // Separators and trailing slashes are normalized on every platform.
        let windows_style = normalize_watch_key(r"C:\Notes\Demo.md\\");
        if cfg!(windows) || cfg!(target_os = "macos") {
            assert_eq!(windows_style, "c:/notes/demo.md");
        } else {
            assert_eq!(windows_style, "C:/Notes/Demo.md");
        }
    }

    #[cfg(not(any(windows, target_os = "macos")))]
    #[test]
    fn case_sensitive_paths_do_not_collide_on_linux() {
        let state = FileWatcherState::default();
        state.note_self_write("/tmp/notes/demo.md");
        assert!(!state.shared.should_suppress("/tmp/Notes/Demo.md"));
    }

    #[test]
    fn allow_emit_prunes_stale_keys() {
        let shared = WatcherShared::default();
        {
            let mut map = shared.last_emit.lock().unwrap();
            map.insert(
                "Modified:/tmp/stale.md".to_string(),
                Instant::now() - LAST_EMIT_RETENTION - Duration::from_secs(1),
            );
        }

        assert!(shared.allow_emit("Modified:/tmp/fresh.md"));
        let map = shared.last_emit.lock().unwrap();
        assert!(!map.contains_key("Modified:/tmp/stale.md"));
        assert!(map.contains_key("Modified:/tmp/fresh.md"));
    }

    #[derive(Default)]
    struct FakeWatcher {
        registered: Vec<PathBuf>,
        failing: HashSet<PathBuf>,
    }

    impl PathWatcher for FakeWatcher {
        fn watch_path(&mut self, path: &Path) -> Result<(), String> {
            if self.failing.contains(path) {
                return Err("simulated failure".to_string());
            }
            self.registered.push(path.to_path_buf());
            Ok(())
        }
    }

    #[test]
    fn partial_failure_registers_all_healthy_paths() {
        let good1 = PathBuf::from("/tmp/one.md");
        let good2 = PathBuf::from("/tmp/two.md");
        let bad1 = PathBuf::from("/tmp/missing1.md");
        let bad2 = PathBuf::from("/tmp/missing2.md");
        let paths: HashSet<PathBuf> = [good1.clone(), good2.clone(), bad1.clone(), bad2.clone()]
            .into_iter()
            .collect();
        let mut fake = FakeWatcher {
            failing: [bad1.clone(), bad2.clone()].into_iter().collect(),
            ..Default::default()
        };

        let (watched, failures) = register_paths(&mut fake, &paths);

        assert_eq!(watched, HashSet::from([good1.clone(), good2.clone()]));
        assert_eq!(failures.len(), 2);
        let failed_paths: HashSet<&PathBuf> = failures.iter().map(|(path, _)| path).collect();
        assert!(failed_paths.contains(&&bad1));
        assert!(failed_paths.contains(&&bad2));
        // Registration continues past failures instead of aborting early.
        assert_eq!(fake.registered.len(), 2);
        assert!(fake.registered.contains(&good1));
        assert!(fake.registered.contains(&good2));
    }
}
