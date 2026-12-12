use serde::Serialize;
use std::env;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum LaunchKind {
    None,
    File,
    Folder,
    QuickLook,
}

#[derive(Debug, Clone, Serialize)]
pub struct LaunchTarget {
    pub kind: LaunchKind,
    pub path: Option<String>,
    pub exists: bool,
    pub error: Option<String>,
    pub quick_look: bool,
}

impl LaunchTarget {
    pub fn none() -> Self {
        Self {
            kind: LaunchKind::None,
            path: None,
            exists: false,
            error: None,
            quick_look: false,
        }
    }
}

/// Attach a launch failure to the target so the frontend can read it from state
/// even if the `rmd://open-launch-target` event arrives before its listener.
pub fn failed_launch_target(target: &LaunchTarget, error: &str) -> LaunchTarget {
    LaunchTarget {
        error: Some(error.to_string()),
        ..target.clone()
    }
}

pub struct LaunchState {
    pub target: Mutex<LaunchTarget>,
}

impl LaunchState {
    pub fn new(target: LaunchTarget) -> Self {
        Self {
            target: Mutex::new(target),
        }
    }

    /// Keep the most recent launch target so the frontend can read it even if the
    /// `rmd://open-launch-target` event fires before its listener is attached.
    pub fn set_target(&self, target: LaunchTarget) {
        if let Ok(mut guard) = self.target.lock() {
            *guard = target;
        }
    }
}

/// Parse CLI args like `rmd file.md`, `rmd ./docs`, `rmd --quick-look file.md`,
/// or `rmd file.md --quick-look`. Flags after the first positional still apply.
pub fn parse_launch_args(args: &[String], cwd: &Path) -> LaunchTarget {
    let mut quick_look = false;
    let mut positional: Option<String> = None;

    for arg in args.iter().skip(1) {
        if arg == "--quick-look" || arg == "-q" {
            quick_look = true;
            continue;
        }
        if arg.starts_with('-') {
            continue;
        }
        if positional.is_none() {
            positional = Some(arg.clone());
        }
    }

    let Some(raw) = positional else {
        return LaunchTarget::none();
    };

    let path = match resolve_path(&raw, cwd) {
        Ok(path) => path,
        Err(error) => {
            return LaunchTarget {
                kind: if quick_look {
                    LaunchKind::QuickLook
                } else {
                    LaunchKind::File
                },
                path: Some(raw),
                exists: false,
                error: Some(error),
                quick_look,
            };
        }
    };
    let path_str = path.to_string_lossy().to_string();

    if !path.exists() {
        return LaunchTarget {
            kind: if quick_look {
                LaunchKind::QuickLook
            } else {
                LaunchKind::File
            },
            path: Some(path_str),
            exists: false,
            error: Some(format!("Path not found: {raw}")),
            quick_look,
        };
    }

    if path.is_dir() {
        return LaunchTarget {
            kind: LaunchKind::Folder,
            path: Some(path_str),
            exists: true,
            error: None,
            quick_look: false,
        };
    }

    LaunchTarget {
        kind: if quick_look {
            LaunchKind::QuickLook
        } else {
            LaunchKind::File
        },
        path: Some(path_str),
        exists: true,
        error: None,
        quick_look,
    }
}

pub fn parse_env_launch_args() -> LaunchTarget {
    let args: Vec<String> = env::args().collect();
    let cwd = env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    parse_launch_args(&args, &cwd)
}

/// Resolve a CLI path without ever climbing above its base directory. CLI
/// arguments are trusted as identifiers, but `../../secret` must still be
/// rejected rather than silently normalized into an unrelated location.
fn resolve_path(raw: &str, cwd: &Path) -> Result<PathBuf, String> {
    let candidate = PathBuf::from(raw);
    let absolute = candidate.is_absolute();
    let base = if absolute {
        PathBuf::new()
    } else {
        cwd.to_path_buf()
    };
    let mut resolved = base.clone();
    for component in candidate.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                if !resolved.pop() {
                    return Err(format!("Path escapes its base directory: {raw}"));
                }
                if !absolute && !resolved.starts_with(&base) {
                    return Err(format!("Path escapes the working directory: {raw}"));
                }
            }
            Component::Normal(part) => resolved.push(part),
            Component::RootDir | Component::Prefix(_) => resolved.push(component.as_os_str()),
        }
    }
    Ok(resolved)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn parses_file_argument() {
        let dir = std::env::temp_dir().join(format!(
            "rmd-launch-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("README.md");
        fs::write(&file, "# hi\n").unwrap();

        let args = vec!["rmd".into(), "README.md".into()];
        let target = parse_launch_args(&args, &dir);
        assert_eq!(target.kind, LaunchKind::File);
        assert_eq!(target.path.as_deref(), Some(file.to_str().unwrap()));
        assert!(target.exists);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn parses_folder_argument() {
        let dir = std::env::temp_dir().join(format!(
            "rmd-launch-dir-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        let args = vec!["rmd".into(), dir.to_string_lossy().into_owned()];
        let target = parse_launch_args(&args, Path::new("/"));
        assert_eq!(target.kind, LaunchKind::Folder);
        assert!(target.exists);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn parses_quick_look_and_missing_path() {
        let args = vec![
            "rmd".into(),
            "--quick-look".into(),
            "missing.md".into(),
        ];
        let target = parse_launch_args(&args, Path::new("/tmp"));
        assert_eq!(target.kind, LaunchKind::QuickLook);
        assert!(!target.exists);
        assert!(target.error.is_some());
        assert!(target.quick_look);
    }

    #[test]
    fn trailing_quick_look_flag_after_file_is_honored() {
        let dir = std::env::temp_dir().join(format!(
            "rmd-launch-trailing-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("README.md");
        fs::write(&file, "# hi\n").unwrap();

        for flag in ["--quick-look", "-q"] {
            let args = vec!["rmd".into(), "README.md".into(), flag.into()];
            let target = parse_launch_args(&args, &dir);
            assert_eq!(target.kind, LaunchKind::QuickLook, "flag: {flag}");
            assert!(target.quick_look, "flag: {flag}");
            assert!(target.exists, "flag: {flag}");
            assert_eq!(target.path.as_deref(), Some(file.to_str().unwrap()));
            assert!(target.error.is_none(), "flag: {flag}");
        }
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn second_positional_does_not_replace_first() {
        let dir = std::env::temp_dir().join(format!(
            "rmd-launch-two-files-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("first.md"), "# first\n").unwrap();
        fs::write(dir.join("second.md"), "# second\n").unwrap();

        let args = vec![
            "rmd".into(),
            "first.md".into(),
            "--quick-look".into(),
            "second.md".into(),
        ];
        let target = parse_launch_args(&args, &dir);
        assert_eq!(target.kind, LaunchKind::QuickLook);
        assert!(target.quick_look);
        assert_eq!(
            target.path.as_deref(),
            Some(dir.join("first.md").to_str().unwrap())
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn failed_launch_target_preserves_kind_and_path_and_sets_error() {
        let target = LaunchTarget {
            kind: LaunchKind::QuickLook,
            path: Some("/tmp/note.md".into()),
            exists: true,
            error: None,
            quick_look: true,
        };

        let failed = failed_launch_target(&target, "Could not open Quick Look");

        assert_eq!(failed.kind, LaunchKind::QuickLook);
        assert_eq!(failed.path.as_deref(), Some("/tmp/note.md"));
        assert!(failed.exists);
        assert_eq!(failed.error.as_deref(), Some("Could not open Quick Look"));
        assert!(failed.quick_look);
        assert!(target.error.is_none());
    }

    #[test]
    fn rejects_dotdot_escape_from_cwd() {
        let cwd = std::env::temp_dir().join(format!(
            "rmd-launch-cwd-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(cwd.join("docs")).unwrap();

        let args = vec!["rmd".into(), "../secret.md".into()];
        let target = parse_launch_args(&args, &cwd);
        assert!(!target.exists);
        assert!(target.error.as_deref().is_some_and(|e| e.contains("escapes")));

        // A `..` that stays inside the launch directory is still fine.
        let args = vec!["rmd".into(), "docs/../README.md".into()];
        let target = parse_launch_args(&args, &cwd);
        assert_eq!(target.path.as_deref(), Some(cwd.join("README.md").to_str().unwrap()));
        let _ = fs::remove_dir_all(cwd);
    }

    #[test]
    fn launch_state_replaces_target_on_forward() {
        let state = LaunchState::new(LaunchTarget::none());
        assert_eq!(state.target.lock().unwrap().kind, LaunchKind::None);

        state.set_target(LaunchTarget {
            kind: LaunchKind::File,
            path: Some("/tmp/forwarded.md".into()),
            exists: true,
            error: None,
            quick_look: false,
        });

        let stored = state.target.lock().unwrap().clone();
        assert_eq!(stored.kind, LaunchKind::File);
        assert_eq!(stored.path.as_deref(), Some("/tmp/forwarded.md"));
        assert!(stored.exists);
    }
}
