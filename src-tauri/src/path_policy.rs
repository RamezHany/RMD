//! Central path scoping for every command that touches the filesystem.
//!
//! Webview and CLI callers pass raw strings. Before any `std::fs` call we
//! canonicalize the path and verify that it resolves inside the configured
//! workspace root, or is an explicitly registered opened document. Because
//! canonicalization resolves `..` components and symlinks, escapes are caught
//! even when the raw string looks harmless.
//!
//! Trust anchors are CLI arguments and paths selected in a native OS picker
//! (registered by `register_opened_file`). Persisted settings are *not* an
//! anchor. Remaining limitation: the dialogs themselves are still invoked by
//! the webview, so a compromised frontend can call `register_opened_file`
//! directly. Moving the pickers into Rust commands that register the user's
//! selection before returning it would close that final gap; until then, all
//! other path commands are scoped by this policy.

use std::collections::HashSet;
use std::env;
use std::ffi::OsString;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

#[derive(Default)]
pub struct PathPolicyState {
    workspace_root: Mutex<Option<PathBuf>>,
    registered_files: Mutex<HashSet<PathBuf>>,
}

impl PathPolicyState {
    /// Canonicalize and install the workspace root. Every path under this root
    /// becomes readable/writable without individual registration.
    pub fn set_workspace_root(&self, root: impl AsRef<Path>) -> Result<PathBuf, String> {
        let canonical = canonicalize_existing(root.as_ref())?;
        let mut guard = self
            .workspace_root
            .lock()
            .map_err(|_| "Workspace root lock poisoned".to_string())?;
        *guard = Some(canonical.clone());
        Ok(canonical)
    }

    /// Canonicalize and remember a document that was opened through a trusted
    /// source (CLI argument, native dialog or persisted recent-files list).
    pub fn register_file(&self, path: impl AsRef<Path>) -> Result<PathBuf, String> {
        // Save As paths do not exist yet, so allow a missing tail here.
        let canonical = canonicalize_allow_missing(path.as_ref())?;
        let mut guard = self
            .registered_files
            .lock()
            .map_err(|_| "Registered files lock poisoned".to_string())?;
        guard.insert(canonical.clone());
        Ok(canonical)
    }

    /// True when the canonical path is inside the workspace root or is one of
    /// the registered documents. Callers must canonicalize before asking.
    pub fn allows(&self, canonical: &Path) -> bool {
        if let Ok(guard) = self.workspace_root.lock() {
            if guard
                .as_ref()
                .map_or(false, |root| canonical.starts_with(root))
            {
                return true;
            }
        }
        if let Ok(guard) = self.registered_files.lock() {
            if guard.contains(canonical) {
                return true;
            }
        }
        false
    }
}

fn current_dir() -> Result<PathBuf, String> {
    env::current_dir().map_err(|err| format!("Could not resolve current directory: {err}"))
}

/// Virtual documents have no backing disk path and must never reach `std::fs`.
fn reject_virtual(raw: &str) -> Result<(), String> {
    if raw.trim().is_empty() {
        return Err("Empty path".to_string());
    }
    let lower = raw.trim().to_ascii_lowercase();
    if lower.starts_with("sample://") || lower.starts_with("untitled://") {
        return Err(format!("Virtual document has no disk path: {raw}"));
    }
    Ok(())
}

fn absolute_from(raw: &str, cwd: &Path) -> Result<PathBuf, String> {
    reject_virtual(raw)?;
    let candidate = PathBuf::from(raw);
    if candidate.is_absolute() {
        Ok(candidate)
    } else {
        Ok(cwd.join(candidate))
    }
}

/// `std::fs::canonicalize` returns `\\?\C:\...` on Windows. Mirror the asset
/// path normalization in `markdown.rs` so scope comparisons use normal paths.
pub(crate) fn normalize_canonical(path: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let value = path.to_string_lossy();
        if let Some(rest) = value.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{rest}"));
        }
        if let Some(rest) = value.strip_prefix(r"\\?\") {
            return PathBuf::from(rest);
        }
    }
    path
}

fn canonicalize_existing(path: &Path) -> Result<PathBuf, String> {
    fs::canonicalize(path)
        .map(normalize_canonical)
        .map_err(|err| format!("Could not resolve {}: {err}", path.display()))
}

/// Canonicalize a path even when the target (or one of its parents) is missing.
///
/// Walk up to the deepest existing ancestor, canonicalize it (which resolves
/// interior `..` and symlinks), then replay the missing tail components. Any
/// `..` that appears after a missing component is rejected because it cannot
/// be resolved safely without re-introducing an escape.
fn canonicalize_allow_missing(path: &Path) -> Result<PathBuf, String> {
    let mut tail: Vec<OsString> = Vec::new();
    let mut cursor = path;

    loop {
        if let Ok(canonical) = fs::canonicalize(cursor) {
            let mut resolved = normalize_canonical(canonical);
            for component in tail.into_iter().rev() {
                // Only `Normal` components are ever pushed onto `tail`.
                resolved.push(component);
            }
            return Ok(resolved);
        }

        match cursor.components().next_back() {
            Some(Component::Normal(name)) => {
                tail.push(name.to_os_string());
                cursor = cursor.parent().unwrap_or_else(|| Path::new(""));
            }
            Some(Component::CurDir) | Some(Component::ParentDir) => {
                return Err(format!(
                    "Unsafe path component (unresolved '.' or '..'): {}",
                    path.display()
                ));
            }
            Some(Component::RootDir) | Some(Component::Prefix(_)) | None => {
                return Err(format!("Could not resolve path: {}", path.display()));
            }
        }
    }
}

/// The central policy used by every path-bearing command. Canonicalize first
/// (resolving symlinks and `..`), then require that the result stay inside the
/// workspace root or be an explicitly registered opened document.
/// `require_existing` distinguishes reads/watches from saves to a new file.
pub fn resolve_allowed_path(
    raw: &str,
    state: &PathPolicyState,
    require_existing: bool,
) -> Result<PathBuf, String> {
    reject_virtual(raw)?;
    let candidate = absolute_from(raw, &current_dir()?)?;
    let canonical = if require_existing {
        canonicalize_existing(&candidate)?
    } else {
        canonicalize_allow_missing(&candidate)?
    };
    if !state.allows(&canonical) {
        return Err(format!(
            "Refused to access {raw}: path is outside the workspace and opened documents"
        ));
    }
    Ok(canonical)
}

/// Resolve a webview-supplied path for reading. Both operations share the same
/// scope: the workspace root plus explicitly registered documents.
pub fn resolve_for_read(raw: &str, state: &PathPolicyState) -> Result<PathBuf, String> {
    resolve_allowed_path(raw, state, true)
}

pub fn resolve_for_write(raw: &str, state: &PathPolicyState) -> Result<PathBuf, String> {
    resolve_allowed_path(raw, state, false)
}

/// Alias used by read-only IPC commands: resolve an opened document for read.
pub fn resolve_opened_file(raw: &str, state: &PathPolicyState) -> Result<PathBuf, String> {
    resolve_for_read(raw, state)
}

/// Alias used by create-style IPC commands, where the target may not exist yet.
pub fn resolve_opened_for_write(raw: &str, state: &PathPolicyState) -> Result<PathBuf, String> {
    resolve_for_write(raw, state)
}

/// Resolve a path that must already exist (watcher, folder listings, Quick Look
/// handoffs). Uses the same scope check but does not fabricate missing tails.
pub fn resolve_existing(raw: &str, state: &PathPolicyState) -> Result<PathBuf, String> {
    resolve_allowed_path(raw, state, true)
}

/// Resolve a CLI/native-dialog path before it is used to *establish* scope.
///
/// Unlike `resolve_for_*` this deliberately does not consult the policy: these
/// paths are the trusted seeds the policy is built from (see `lib::run` setup
/// and the single-instance callback). Syntax, virtual schemes, `..` escapes and
/// symlinks are still canonicalized/rejected here.
pub fn resolve_for_launch(raw: &str, cwd: &Path) -> Result<PathBuf, String> {
    let candidate = absolute_from(raw, cwd)?;
    // Even a trusted picker/CLI path must not walk above its base via `..`.
    let mut depth = 0_i32;
    for component in Path::new(raw).components() {
        match component {
            Component::Normal(_) => depth += 1,
            Component::ParentDir => {
                depth -= 1;
                if depth < 0 {
                    return Err(format!("Path escapes its base directory: {raw}"));
                }
            }
            _ => {}
        }
    }
    canonicalize_allow_missing(&candidate)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    static NEXT_ID: AtomicU64 = AtomicU64::new(0);

    struct TestWorkspaces {
        base: PathBuf,
    }

    impl TestWorkspaces {
        fn new() -> Self {
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("time")
                .as_nanos();
            let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
            let base = env::temp_dir().join(format!("rmd-policy-{nanos}-{id}"));
            fs::create_dir_all(base.join("workspace/sub")).expect("create workspace");
            Self { base }
        }

        fn root(&self) -> PathBuf {
            self.base.join("workspace")
        }

        fn raw(&self, relative: &str) -> String {
            self.root().join(relative).to_string_lossy().into_owned()
        }
    }

    impl Drop for TestWorkspaces {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.base);
        }
    }

    fn policy_with_root(fixture: &TestWorkspaces) -> PathPolicyState {
        let state = PathPolicyState::default();
        state.set_workspace_root(fixture.root()).expect("set root");
        state
    }

    #[test]
    fn normal_file_under_root_is_allowed() {
        let fixture = TestWorkspaces::new();
        let file = fixture.root().join("note.md");
        fs::write(&file, "# note").expect("write note");
        let state = policy_with_root(&fixture);

        let resolved = resolve_for_read(&fixture.raw("note.md"), &state).expect("allowed read");
        assert_eq!(resolved, normalize_canonical(file.canonicalize().unwrap()));
        let resolved_write =
            resolve_for_write(&fixture.raw("note.md"), &state).expect("allowed write");
        assert_eq!(resolved_write, normalize_canonical(file.canonicalize().unwrap()));
    }

    #[test]
    #[cfg(unix)]
    fn absolute_outside_file_is_rejected() {
        let fixture = TestWorkspaces::new();
        let state = policy_with_root(&fixture);
        assert!(Path::new("/etc/passwd").exists());
        let error = resolve_for_read("/etc/passwd", &state).expect_err("outside path rejected");
        assert!(error.contains("outside"), "unexpected error: {error}");
        assert!(resolve_for_write("/etc/passwd", &state).is_err());
    }

    #[test]
    fn parent_directory_escape_is_rejected() {
        let fixture = TestWorkspaces::new();
        fs::write(fixture.base.join("secret.md"), "secret").expect("write secret");
        let state = policy_with_root(&fixture);

        // From `workspace/sub`, two levels up leaves the workspace root.
        let escape = fixture.root().join("sub/../../secret.md");
        assert!(resolve_for_read(&escape.to_string_lossy(), &state).is_err());
        assert!(resolve_for_write(&escape.to_string_lossy(), &state).is_err());
    }

    #[test]
    fn interior_parent_directory_stays_allowed() {
        let fixture = TestWorkspaces::new();
        let file = fixture.root().join("note.md");
        fs::write(&file, "# note").expect("write note");
        let state = policy_with_root(&fixture);

        let resolved = resolve_for_read(&fixture.raw("sub/../note.md"), &state)
            .expect("interior .. stays inside root");
        assert_eq!(resolved, normalize_canonical(file.canonicalize().unwrap()));
    }

    #[test]
    #[cfg(unix)]
    fn symlink_escape_is_rejected() {
        use std::os::unix::fs::symlink;

        let fixture = TestWorkspaces::new();
        let outside = fixture.base.join("outside.md");
        fs::write(&outside, "secret").expect("write outside");
        symlink(&outside, fixture.root().join("link.md")).expect("link file");
        symlink(&fixture.base, fixture.root().join("sub/linkdir")).expect("link dir");

        let state = policy_with_root(&fixture);
        assert!(resolve_for_read(&fixture.raw("link.md"), &state).is_err());
        assert!(resolve_for_read(&fixture.raw("sub/linkdir/outside.md"), &state).is_err());
        assert!(resolve_for_write(&fixture.raw("link.md"), &state).is_err());
    }

    #[test]
    fn missing_target_under_allowed_root_resolves() {
        let fixture = TestWorkspaces::new();
        let state = policy_with_root(&fixture);

        let resolved = resolve_for_write(&fixture.raw("newdir/note.md"), &state)
            .expect("missing target under root");
        // Neither the target nor `newdir` exists yet: canonicalize the root
        // and replay the remaining components, as the resolver does.
        let expected = normalize_canonical(fixture.root().canonicalize().unwrap().join("newdir/note.md"));
        assert_eq!(resolved, expected);
    }

    #[test]
    #[cfg(unix)]
    fn create_style_missing_parent_outside_root_is_rejected() {
        let fixture = TestWorkspaces::new();
        let state = policy_with_root(&fixture);

        let outside = fixture.base.join("outside/note.md");
        assert!(resolve_for_write(&outside.to_string_lossy(), &state).is_err());
        // A `..` after a missing component cannot be replayed safely.
        let unsafe_path = fixture.root().join("missing/../note.md");
        assert!(resolve_for_write(&unsafe_path.to_string_lossy(), &state).is_err());
    }

    #[test]
    fn central_policy_rejects_unregistered_absolute_path() {
        let fixture = TestWorkspaces::new();
        let state = policy_with_root(&fixture);
        let outside = fixture.base.join("secret.md");
        fs::write(&outside, "secret").expect("write secret");

        assert!(resolve_allowed_path(&outside.to_string_lossy(), &state, true).is_err());
        assert!(resolve_allowed_path(&fixture.raw("new/note.md"), &state, false).is_ok());
    }

    #[test]
    fn registers_missing_file_for_save_as() {
        let fixture = TestWorkspaces::new();
        let state = PathPolicyState::default();
        let target = fixture.base.join("save-as/new.md");
        state.register_file(&target).expect("register missing file");

        assert!(resolve_for_write(&target.to_string_lossy(), &state).is_ok());
    }

    #[test]
    fn launch_seed_rejects_dotdot_escape() {
        assert!(resolve_for_launch("../../secret.md", Path::new("/tmp/workspace")).is_err());
        assert!(resolve_for_launch("/../../etc/passwd", Path::new("/tmp")).is_err());
    }

    #[test]
    fn virtual_paths_are_rejected() {
        let state = PathPolicyState::default();
        assert!(resolve_for_read("sample://welcome", &state).is_err());
        assert!(resolve_for_write("untitled://42.md", &state).is_err());
    }

    #[test]
    fn registered_file_outside_root_is_allowed() {
        let fixture = TestWorkspaces::new();
        let file = fixture.base.join("opened.md");
        fs::write(&file, "opened").expect("write opened");
        let state = policy_with_root(&fixture);
        state.register_file(&file).expect("register");

        let resolved = resolve_for_read(&file.to_string_lossy(), &state).expect("registered read");
        assert_eq!(resolved, normalize_canonical(file.canonicalize().unwrap()));
    }
}
