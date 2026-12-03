use serde::Serialize;
use std::env;
use std::path::{Path, PathBuf};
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

/// Parse CLI args like `rmd file.md`, `rmd ./docs`, `rmd --quick-look file.md`.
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
        positional = Some(arg.clone());
        break;
    }

    let Some(raw) = positional else {
        return LaunchTarget::none();
    };

    let path = resolve_path(&raw, cwd);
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

fn resolve_path(raw: &str, cwd: &Path) -> PathBuf {
    let candidate = PathBuf::from(raw);
    if candidate.is_absolute() {
        candidate
    } else {
        cwd.join(candidate)
    }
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
