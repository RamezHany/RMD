//! Local-only error logging. Nothing here sends data anywhere.
//!
//! File paths are intentionally recorded in this local log: they are the
//! primary diagnostic for a failed save or a webview error on a user's machine.
//! The log never leaves the device and `get_diagnostics` only reads it back to
//! the local frontend. Because the messages can contain arbitrary frontend
//! strings and panic payloads, every line is sanitized and length-capped
//! before it is written.

use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

const MAX_LOG_BYTES: u64 = 1_000_000;
const MAX_LINE_BYTES: usize = 512;

static LOG_PATH: OnceLock<PathBuf> = OnceLock::new();
/// Serializes the read-modify-write cycle used for appends and rotation.
static LOG_LOCK: Mutex<()> = Mutex::new(());
static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Install the panic hook and point it at
/// `%APPDATA%\com.ramezhany.rmd\logs\rmd-error.log` on Windows (the Tauri bundle
/// identifier, not `%APPDATA%\RMD`) and at
/// `$XDG_CONFIG_HOME/com.ramezhany.rmd/logs/rmd-error.log` on Linux
/// (`~/.config/com.ramezhany.rmd/logs/rmd-error.log` when XDG_CONFIG_HOME is unset);
/// other platforms use their app config directory.
pub fn init_error_log(app: &AppHandle) {
    let config_dir = app
        .path()
        .app_config_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("rmd-error-fallback"));
    let path = config_dir.join("logs").join("rmd-error.log");
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let _ = LOG_PATH.set(path);

    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let location = info
            .location()
            .map(|loc| format!("{}:{}:{}", loc.file(), loc.line(), loc.column()))
            .unwrap_or_else(|| "unknown location".to_string());
        let payload = info
            .payload()
            .downcast_ref::<String>()
            .cloned()
            .or_else(|| info.payload().downcast_ref::<&str>().map(|s| (*s).to_string()))
            .unwrap_or_else(|| "panic".to_string());
        append(&format!("PANIC {location}: {payload}"));
        previous(info);
    }));
}

#[tauri::command]
pub fn log_webview_error(message: String, source: Option<String>) -> Result<(), String> {
    let detail = source
        .filter(|value| !value.trim().is_empty())
        .map(|value| format!(" ({value})"))
        .unwrap_or_default();
    append(&format!("WEBVIEW {message}{detail}"));
    Ok(())
}

#[tauri::command]
pub fn get_diagnostics() -> Result<String, String> {
    let Some(path) = LOG_PATH.get() else {
        return Ok("Error log is not initialised yet.".to_string());
    };
    // Show the active location so users can find the log on Windows, Linux
    // (XDG) and the temporary-directory fallback alike.
    let location = format!("Error log: {}", path.display());
    if !path.exists() {
        return Ok(format!("{location}\nNo errors logged yet."));
    }
    let raw = fs::read_to_string(path).map_err(|err| format!("Could not read error log: {err}"))?;
    let tail: Vec<&str> = raw.lines().rev().take(100).collect();
    if tail.is_empty() {
        return Ok(format!("{location}\nNo errors logged yet."));
    }
    Ok(format!(
        "{location}\n{}",
        tail.into_iter().rev().collect::<Vec<_>>().join("\n")
    ))
}

fn append(line: &str) {
    let Some(path) = LOG_PATH.get() else {
        return;
    };
    let stamped = format!("{} {}", format_timestamp(current_secs()), sanitize_line(line));
    let _ = append_to(path, &stamped);
}

/// Replace control characters (including newlines) with spaces and truncate
/// by bytes so a hostile frontend message cannot forge log lines or inflate
/// the file. Truncation never splits a multi-byte character.
fn sanitize_line(line: &str) -> String {
    let mut out = String::with_capacity(MAX_LINE_BYTES.min(line.len()));
    for ch in line.chars() {
        let replacement = if ch.is_control() { ' ' } else { ch };
        if out.len() + replacement.len_utf8() > MAX_LINE_BYTES {
            break;
        }
        out.push(replacement);
    }
    out
}

/// Append one already-sanitized line atomically. The mutex makes the
/// read-modify-write safe when the panic hook fires from several threads.
fn append_to(path: &Path, line: &str) -> io::Result<()> {
    let _guard = LOG_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut content = fs::read_to_string(path).unwrap_or_default();
    if !content.is_empty() && !content.ends_with('\n') {
        content.push('\n');
    }
    content.push_str(line);
    content.push('\n');
    atomic_write(path, content.as_bytes())?;
    rotate_if_needed(path)
}

/// If the log grew past its cap, rewrite it with only the newest lines,
/// keeping at most half the cap so a single append does not immediately
/// re-trigger rotation.
fn rotate_if_needed(path: &Path) -> io::Result<()> {
    let len = fs::metadata(path).map(|meta| meta.len()).unwrap_or(0);
    if len <= MAX_LOG_BYTES {
        return Ok(());
    }
    let raw = fs::read_to_string(path)?;
    let budget = (MAX_LOG_BYTES / 2) as usize;
    let mut kept: Vec<&str> = Vec::new();
    let mut used = 0usize;
    for line in raw.lines().rev() {
        let cost = line.len() + 1; // line plus its newline
        if used.saturating_add(cost) > budget {
            break;
        }
        used += cost;
        kept.push(line);
    }
    kept.reverse();
    let mut out = kept.join("\n");
    if !out.is_empty() {
        out.push('\n');
    }
    atomic_write(path, out.as_bytes())
}

/// Write through an unpredictable, freshly created temp file and rename it
/// into place. `create_new` refuses a pre-planted file or symlink, and the
/// temp file is removed on every failure path.
fn atomic_write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let temp = temp_path_for(path);
    let mut file = OpenOptions::new().write(true).create_new(true).open(&temp)?;
    let result = (|| -> io::Result<()> {
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

fn temp_path_for(path: &Path) -> PathBuf {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("rmd-error.log");
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_nanos())
        .unwrap_or(0);
    let counter = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    parent.join(format!(
        ".{name}.rmd-tmp-{}-{nanos}-{counter}",
        std::process::id()
    ))
}

fn current_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

/// UTC timestamp without pulling in a date/time dependency.
fn format_timestamp(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let (year, month, day) = civil_from_days(days);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60
    )
}

/// Days since 1970-01-01 to a Gregorian calendar date (Howard Hinnant's algorithm).
fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    (year + if month <= 2 { 1 } else { 0 }, month, day)
}

#[cfg(test)]
mod tests {
    use super::{append_to, civil_from_days, format_timestamp, sanitize_line, MAX_LINE_BYTES, MAX_LOG_BYTES};
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("rmd-log-{nanos}-{label}"));
        fs::create_dir_all(&dir).expect("test directory");
        dir
    }

    fn assert_no_temps(dir: &Path) {
        let leftovers: Vec<PathBuf> = fs::read_dir(dir)
            .expect("read directory")
            .filter_map(|entry| entry.ok())
            .map(|entry| entry.path())
            .filter(|path| {
                path.file_name()
                    .and_then(|name| name.to_str())
                    .map(|name| name.contains(".rmd-tmp-"))
                    .unwrap_or(false)
            })
            .collect();
        assert!(leftovers.is_empty(), "temp files left behind: {leftovers:?}");
    }

    #[test]
    fn timestamps_are_utc_readable() {
        assert_eq!(format_timestamp(0), "1970-01-01T00:00:00Z");
        assert_eq!(format_timestamp(1_767_139_200), "2025-12-31T00:00:00Z");
        assert_eq!(civil_from_days(0), (1970, 1, 1));
    }

    #[test]
    fn sanitize_line_replaces_controls_and_truncates_by_bytes() {
        let dirty = format!("first\nsecond\tthird\r{}", "x".repeat(MAX_LINE_BYTES * 2));
        let clean = sanitize_line(&dirty);
        assert!(clean.len() <= MAX_LINE_BYTES, "len = {}", clean.len());
        assert!(!clean.chars().any(char::is_control), "control char survived");
        assert!(clean.starts_with("first second third "), "unexpected prefix: {clean}");

        // A multi-byte character must never be split at the byte cap.
        let wide = "é".repeat(MAX_LINE_BYTES); // 2 bytes per char
        let cut = sanitize_line(&wide);
        assert_eq!(cut.len(), MAX_LINE_BYTES);
        assert!(cut.ends_with('é'));
    }

    #[test]
    fn rotation_keeps_the_tail_under_cap_with_no_leftovers() {
        let dir = test_dir("rotate");
        let path = dir.join("rmd-error.log");
        let mut raw = String::new();
        for i in 0..4000 {
            raw.push_str(&format!("line-{i:04}-{}", "z".repeat(300)));
            raw.push('\n');
        }
        assert!(raw.len() as u64 > MAX_LOG_BYTES, "fixture too small");
        fs::write(&path, &raw).expect("seed log");

        append_to(&path, "LAST-LINE").expect("append");

        let after = fs::read_to_string(&path).expect("read log");
        assert!(after.len() as u64 <= MAX_LOG_BYTES, "size = {}", after.len());
        assert!(after.ends_with("LAST-LINE\n"), "new line was lost");
        assert!(!after.contains("line-0000-"), "old head should have been rotated out");
        assert_no_temps(&dir);
        fs::remove_dir_all(&dir).expect("clean up");
    }

    #[test]
    fn concurrent_appends_keep_every_line() {
        let dir = test_dir("concurrent");
        let path = dir.join("rmd-error.log");
        let handles: Vec<_> = (0..8)
            .map(|thread| {
                let path = path.clone();
                std::thread::spawn(move || {
                    for i in 0..25 {
                        append_to(&path, &format!("t{thread}-{i}")).expect("append");
                    }
                })
            })
            .collect();
        for handle in handles {
            handle.join().expect("thread");
        }

        let raw = fs::read_to_string(&path).expect("read log");
        assert_eq!(raw.lines().count(), 200, "lost or duplicated lines");
        for thread in 0..8 {
            for i in 0..25 {
                assert!(raw.contains(&format!("t{thread}-{i}")), "missing entry");
            }
        }
        assert_no_temps(&dir);
        fs::remove_dir_all(&dir).expect("clean up");
    }
}
