//! Runtime allow-list for Tauri's `asset://` protocol.
//!
//! The compile-time scope in `tauri.conf.json` is deliberately empty. Directories
//! are added here as documents, workspaces and resources are opened, so a hostile
//! Markdown document cannot turn an absolute image path into a local file read.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

#[derive(Default)]
pub struct AssetRootState {
    pub(crate) roots: Mutex<Vec<PathBuf>>,
}

impl AssetRootState {
    /// Register a directory (recursively) with both our allow-list and Tauri's
    /// asset protocol scope. Returns an error for missing or non-directory paths.
    pub fn register(&self, app: &AppHandle, path: &Path) -> Result<(), String> {
        let canonical = path.canonicalize().map_err(|err| {
            format!(
                "Could not register asset root {}: {err}",
                path.display()
            )
        })?;
        if !canonical.is_dir() {
            return Err(format!(
                "Asset root {} is not a directory",
                canonical.display()
            ));
        }
        let mut roots = self.roots.lock().unwrap_or_else(|err| err.into_inner());
        if roots.iter().any(|root| root == &canonical) {
            return Ok(());
        }
        app.asset_protocol_scope()
            .allow_directory(&canonical, true)
            .map_err(|err| {
                format!(
                    "Could not allow asset root {}: {err}",
                    canonical.display()
                )
            })?;
        roots.push(canonical);
        Ok(())
    }

    /// Register the parent directory of an opened document. Virtual paths and
    /// documents without a directory are ignored.
    pub fn register_parent(&self, app: &AppHandle, file: &Path) {
        if let Some(parent) = file.parent().filter(|p| !p.as_os_str().is_empty()) {
            let _ = self.register(app, parent);
        }
    }

    /// Only canonical paths contained in a registered root are allowed.
    /// Canonicalization collapses `..`, `.` and symlinks, so escapes are denied.
    pub fn is_allowed(&self, candidate: &Path) -> bool {
        let Ok(canonical) = candidate.canonicalize() else {
            return false; // fail closed for missing or unresolvable paths
        };
        self.roots
            .lock()
            .unwrap_or_else(|err| err.into_inner())
            .iter()
            .any(|root| canonical.starts_with(root))
    }
}

#[cfg(test)]
mod tests {
    use super::AssetRootState;
    use std::fs;
    use std::path::Path;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("rmd-asset-scope-{name}-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn only_registered_roots_are_allowed() {
        let state = AssetRootState::default();
        let root = temp_dir("root");
        let sibling = temp_dir("sibling");
        let inside = root.join("notes/img.png");
        fs::create_dir_all(inside.parent().unwrap()).unwrap();
        fs::write(&inside, b"png").unwrap();
        let outside = sibling.join("secret.png");
        fs::write(&outside, b"png").unwrap();

        assert!(!state.is_allowed(&inside), "nothing is allowed by default");
        state
            .roots
            .lock()
            .unwrap()
            .push(root.canonicalize().unwrap());
        assert!(state.is_allowed(&inside));
        assert!(state.is_allowed(&root));
        assert!(!state.is_allowed(&outside));
        assert!(!state.is_allowed(Path::new("/etc/passwd")));

        let _ = fs::remove_dir_all(root);
        let _ = fs::remove_dir_all(sibling);
    }

    #[cfg(unix)]
    #[test]
    fn symlink_escape_is_rejected() {
        use std::os::unix::fs::symlink;

        let state = AssetRootState::default();
        let root = temp_dir("symlink-root");
        let sibling = temp_dir("symlink-outside");
        let secret = sibling.join("secret.png");
        fs::write(&secret, b"png").unwrap();
        let link = root.join("escape");
        symlink(&sibling, &link).unwrap();
        state
            .roots
            .lock()
            .unwrap()
            .push(root.canonicalize().unwrap());

        assert!(!state.is_allowed(&link.join("secret.png")));

        let _ = fs::remove_dir_all(root);
        let _ = fs::remove_dir_all(sibling);
    }
}
