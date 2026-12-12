//! Shared atomic file writer used by the document and settings writers.
//!
//! The temp file gets an unpredictable name (time + pid + counter) so a
//! pre-planted symlink cannot redirect the write, is created with `create_new`
//! so an existing symlink/file at that path is rejected, and inherits the
//! target's metadata before being renamed into place.

use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

#[cfg(windows)]
const FILE_ATTRIBUTE_READONLY: u32 = 0x1;

/// Removes the temp file on every error path. The guard is only constructed
/// after `create_new` succeeds, so it never deletes a file (or symlink) that
/// was planted at the temp path by someone else.
struct TempGuard {
    path: PathBuf,
    keep: bool,
}

impl Drop for TempGuard {
    fn drop(&mut self) {
        if self.keep {
            return;
        }
        #[cfg(windows)]
        {
            // A read-only attribute copied from the target would otherwise
            // prevent deletion here.
            if let Ok(metadata) = fs::symlink_metadata(&self.path) {
                let mut permissions = metadata.permissions();
                permissions.set_readonly(false);
                let _ = fs::set_permissions(&self.path, permissions);
            }
        }
        // Never follows a symlink: remove_file unlinks the directory entry.
        let _ = fs::remove_file(&self.path);
    }
}

fn temp_path_for(target: &Path) -> PathBuf {
    let name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("untitled");
    let parent = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_nanos())
        .unwrap_or(0);
    let counter = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    parent.join(format!(
        ".{name}.rmd-{}-{nanos}-{counter}.tmp",
        std::process::id()
    ))
}

/// Atomically writes `bytes` to `target`.
///
/// Returns a human-readable error on any failure; the temp file is always
/// cleaned up unless `fs::rename` succeeded.
pub fn write(target: &Path, bytes: &[u8]) -> Result<(), String> {
    write_with_temp(target, bytes, temp_path_for(target))
}

/// Same as [`write`], but with an explicit temp path. Used by the tests to
/// plant a symlink or file at the exact path the writer will use.
fn write_with_temp(target: &Path, bytes: &[u8], temp: PathBuf) -> Result<(), String> {
    let display = target.display().to_string();
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);

    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        // Let the umask decide the initial mode; the target's exact mode is
        // copied over before the rename below.
        options.mode(0o666);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
        const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
        const FILE_ATTRIBUTE_SYSTEM: u32 = 0x4;
        // On Windows hidden/system are creation-time attributes, so apply them
        // when the temp file is created (read-only is handled after writing).
        if let Ok(metadata) = fs::symlink_metadata(target) {
            options.custom_flags(
                metadata.file_attributes() & (FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM),
            );
        }
    }

    // create_new (O_EXCL|O_CREAT) fails on a pre-planted symlink or file, so
    // nothing outside the target can be opened or truncated here.
    let mut file = options
        .open(&temp)
        .map_err(|err| format!("Could not create temp file for {display}: {err}"))?;
    let mut guard = TempGuard {
        path: temp.clone(),
        keep: false,
    };

    let temp_meta = fs::symlink_metadata(&temp)
        .map_err(|err| format!("Could not inspect temp file for {display}: {err}"))?;
    if !temp_meta.file_type().is_file() {
        return Err(format!(
            "Refusing to write through non-regular temp file {}",
            temp.display()
        ));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        // Detect a swap between opening the file and checking the path.
        let opened = file
            .metadata()
            .map(|meta| (meta.dev(), meta.ino()))
            .map_err(|err| format!("Could not inspect temp file for {display}: {err}"))?;
        if opened != (temp_meta.dev(), temp_meta.ino()) {
            return Err(format!("Temp file for {display} was replaced while writing"));
        }
    }

    file.write_all(bytes)
        .map_err(|err| format!("Could not write temp file for {display}: {err}"))?;

    // symlink_metadata (not metadata) deliberately does not follow a symlink
    // at the target: we replace the link itself rather than its destination.
    let target_meta = match fs::symlink_metadata(target) {
        Ok(metadata) => Some(metadata),
        Err(err) if err.kind() == io::ErrorKind::NotFound => None,
        Err(err) => return Err(format!("Could not inspect {display}: {err}")),
    };

    if let Some(metadata) = &target_meta {
        if let Ok(modified) = metadata.modified() {
            file.set_modified(modified)
                .map_err(|err| format!("Could not preserve modification time for {display}: {err}"))?;
        }
    }
    file.sync_all()
        .map_err(|err| format!("Could not sync temp file for {display}: {err}"))?;
    drop(file);

    if let Some(metadata) = &target_meta {
        copy_permissions(metadata, &temp)?;
    }

    // Windows refuses to rename over a file with the read-only attribute.
    // Clear it on the destination just for the swap; the temp file already
    // carries the copied attribute and becomes the new destination.
    #[cfg(windows)]
    let target_was_readonly = {
        use std::os::windows::fs::MetadataExt;
        match &target_meta {
            Some(metadata) if metadata.file_attributes() & FILE_ATTRIBUTE_READONLY != 0 => {
                let mut permissions = metadata.permissions();
                permissions.set_readonly(false);
                fs::set_permissions(target, permissions)
                    .map_err(|err| format!("Could not prepare {display} for write: {err}"))?;
                true
            }
            _ => false,
        }
    };

    let renamed = fs::rename(&temp, target);
    #[cfg(windows)]
    if renamed.is_err() && target_was_readonly {
        // Best-effort restore so a failed save leaves the original protected.
        if let Ok(metadata) = fs::symlink_metadata(target) {
            let mut permissions = metadata.permissions();
            permissions.set_readonly(true);
            let _ = fs::set_permissions(target, permissions);
        }
    }
    renamed.map_err(|err| format!("Could not finalize write to {display}: {err}"))?;
    guard.keep = true;
    Ok(())
}

fn copy_permissions(target_meta: &fs::Metadata, temp: &Path) -> Result<(), String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        // Include setuid/setgid/sticky bits (0o7777), not just 0o777.
        let mode = target_meta.permissions().mode() & 0o7777;
        fs::set_permissions(temp, fs::Permissions::from_mode(mode))
            .map_err(|err| format!("Could not copy permissions to temp file: {err}"))?;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_READONLY: u32 = 0x1;
        let metadata = fs::symlink_metadata(temp)
            .map_err(|err| format!("Could not inspect temp file: {err}"))?;
        let mut permissions = metadata.permissions();
        permissions.set_readonly(target_meta.file_attributes() & FILE_ATTRIBUTE_READONLY != 0);
        fs::set_permissions(temp, permissions)
            .map_err(|err| format!("Could not copy permissions to temp file: {err}"))?;
        // Hidden/system attributes were applied when the temp was created.
    }
    // NOTE: ownership (uid/gid on Unix, owner SID on Windows) is not
    // preserved. Doing so requires libc/windows-sys calls and elevated
    // privileges in the general case, and this crate has no such dependency;
    // the replacement keeps the process owner, as with the old fs::write.
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn test_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("rmd-atomic-{nanos}-{label}"));
        fs::create_dir_all(&dir).expect("test directory");
        dir
    }

    fn assert_no_temp_files(dir: &Path) {
        let leftovers: Vec<PathBuf> = fs::read_dir(dir)
            .expect("read test directory")
            .filter_map(|entry| entry.ok())
            .map(|entry| entry.path())
            .filter(|path| {
                path.file_name()
                    .and_then(|name| name.to_str())
                    .map(|name| name.contains(".rmd-"))
                    .unwrap_or(false)
            })
            .collect();
        assert!(leftovers.is_empty(), "temp files left behind: {leftovers:?}");
    }

    #[cfg(unix)]
    #[test]
    fn planted_symlink_at_temp_path_is_not_followed_or_touched() {
        use std::os::unix::fs::symlink;

        let dir = test_dir("planted-symlink");
        let target = dir.join("doc.md");
        let sentinel = dir.join("sentinel.txt");
        fs::write(&sentinel, b"do not touch").expect("sentinel");
        let temp = temp_path_for(&target);
        symlink(&sentinel, &temp).expect("plant symlink at temp path");

        let error = write_with_temp(&target, b"malicious", temp.clone())
            .expect_err("create_new must reject a planted symlink");
        assert!(error.contains("Could not create temp file"), "{error}");
        assert_eq!(fs::read(&sentinel).expect("sentinel intact"), b"do not touch");
        assert_eq!(fs::read_link(&temp).expect("symlink intact"), sentinel);
        assert!(!target.exists(), "target must not be created");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn planted_regular_file_at_temp_path_is_not_overwritten() {
        let dir = test_dir("planted-file");
        let target = dir.join("doc.md");
        let temp = temp_path_for(&target);
        fs::write(&temp, b"pre-existing").expect("plant file");

        let error = write_with_temp(&target, b"malicious", temp.clone())
            .expect_err("create_new must reject a planted file");
        assert!(error.contains("Could not create temp file"), "{error}");
        assert_eq!(fs::read(&temp).expect("planted file intact"), b"pre-existing");
        assert!(!target.exists(), "target must not be created");
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    fn mode_is_preserved(mode: u32) {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};

        let dir = test_dir(&format!("mode-{mode:o}"));
        let target = dir.join("doc.md");
        fs::write(&target, b"old").expect("create target");
        fs::set_permissions(&target, fs::Permissions::from_mode(mode)).expect("set mode");

        write(&target, b"new").expect("write");
        assert_eq!(fs::read(&target).expect("read back"), b"new");
        let actual = fs::symlink_metadata(&target)
            .expect("metadata")
            .mode()
            & 0o7777;
        assert_eq!(actual, mode, "mode was not preserved");
        assert_no_temp_files(&dir);
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn preserves_0600_permissions() {
        mode_is_preserved(0o600);
    }

    #[cfg(unix)]
    #[test]
    fn preserves_0640_permissions() {
        mode_is_preserved(0o640);
    }

    #[test]
    fn preserves_modification_time() {
        let dir = test_dir("mtime");
        let target = dir.join("doc.md");
        fs::write(&target, b"old").expect("create target");
        let past = SystemTime::now() - Duration::from_secs(86_400);
        std::fs::File::options()
            .write(true)
            .open(&target)
            .expect("open target")
            .set_modified(past)
            .expect("set mtime");
        let before = fs::symlink_metadata(&target)
            .expect("metadata")
            .modified()
            .expect("mtime");

        write(&target, b"new").expect("write");
        let after = fs::symlink_metadata(&target)
            .expect("metadata")
            .modified()
            .expect("mtime");
        let drift = before
            .duration_since(after)
            .or_else(|_| after.duration_since(before))
            .expect("mtime drift");
        assert!(drift < Duration::from_secs(2), "mtime changed by {drift:?}");
        assert_no_temp_files(&dir);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn failed_rename_leaves_no_temp_files() {
        let dir = test_dir("failed-rename");
        let target = dir.join("directory-target");
        fs::create_dir(&target).expect("directory at target path");

        let error = write(&target, b"data").expect_err("rename over a directory must fail");
        assert!(error.contains("Could not finalize write"), "{error}");
        assert!(target.is_dir(), "target directory must be untouched");
        assert_no_temp_files(&dir);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn normal_write_creates_and_replaces_file() {
        let dir = test_dir("normal-write");
        let target = dir.join("doc.md");

        write(&target, b"first").expect("create");
        assert_eq!(fs::read(&target).expect("read back"), b"first");
        write(&target, b"second").expect("replace");
        assert_eq!(fs::read(&target).expect("read back"), b"second");
        assert_no_temp_files(&dir);
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn windows_readonly_attribute_round_trips() {
        let dir = test_dir("windows-readonly");
        let target = dir.join("doc.md");
        fs::write(&target, b"old").expect("create target");
        let mut permissions = fs::symlink_metadata(&target)
            .expect("metadata")
            .permissions();
        permissions.set_readonly(true);
        fs::set_permissions(&target, permissions).expect("set read-only");

        write(&target, b"new").expect("write");
        assert!(
            fs::symlink_metadata(&target)
                .expect("metadata")
                .permissions()
                .readonly(),
            "read-only attribute was not preserved"
        );
        assert_eq!(fs::read(&target).expect("read back"), b"new");
        assert_no_temp_files(&dir);

        let mut permissions = fs::symlink_metadata(&target)
            .expect("metadata")
            .permissions();
        permissions.set_readonly(false);
        fs::set_permissions(&target, permissions).expect("restore writable");
        let _ = fs::remove_dir_all(&dir);
    }
}
