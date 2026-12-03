//! Local-only error logging. Nothing here sends data anywhere.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

const MAX_LOG_BYTES: u64 = 1_000_000;
const KEEP_LINES: usize = 500;

static LOG_PATH: OnceLock<PathBuf> = OnceLock::new();

/// Install the panic hook and point it at `%APPDATA%\RMD\logs\rmd-error.log`
/// (or the platform's app config directory on non-Windows systems).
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
    if !path.exists() {
        return Ok("No errors logged yet.".to_string());
    }
    let raw = fs::read_to_string(path).map_err(|err| format!("Could not read error log: {err}"))?;
    let tail: Vec<&str> = raw.lines().rev().take(100).collect();
    if tail.is_empty() {
        return Ok("No errors logged yet.".to_string());
    }
    Ok(tail.into_iter().rev().collect::<Vec<_>>().join("\n"))
}

fn append(line: &str) {
    let Some(path) = LOG_PATH.get() else {
        return;
    };
    if let Ok(metadata) = fs::metadata(path) {
        if metadata.len() > MAX_LOG_BYTES {
            if let Ok(raw) = fs::read_to_string(path) {
                let tail: Vec<&str> = raw.lines().rev().take(KEEP_LINES).collect();
                let kept = tail.into_iter().rev().collect::<Vec<_>>().join("\n");
                let _ = fs::write(path, format!("{kept}\n"));
            }
        }
    }
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(mut file) = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(Path::new(path))
    {
        let _ = writeln!(file, "{} {line}", format_timestamp(current_secs()));
    }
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
    use super::{civil_from_days, format_timestamp};

    #[test]
    fn timestamps_are_utc_readable() {
        assert_eq!(format_timestamp(0), "1970-01-01T00:00:00Z");
        assert_eq!(format_timestamp(1_767_139_200), "2025-12-31T00:00:00Z");
        assert_eq!(civil_from_days(0), (1970, 1, 1));
    }
}
