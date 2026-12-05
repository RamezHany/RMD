//! The only module in RMD that opens a network connection. It does so only
//! when the persisted "Check for updates automatically" setting is on, and it
//! contacts exactly one endpoint. The webview keeps `connect-src 'none'`; the
//! request is made here, outside the webview.

use crate::settings::{load_settings_from_path, settings_file_path};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::time::Duration;
use tauri::{AppHandle, Manager};

/// The single endpoint RMD contacts, and only while update checks are enabled.
pub const RELEASES_URL: &str = "https://api.github.com/repos/RamezHany/RMD/releases/latest";
const RELEASE_PAGE_PREFIX: &str = "https://github.com/RamezHany/RMD/releases/";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(8);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub release_url: String,
    pub notes: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GitHubRelease {
    tag_name: String,
    html_url: String,
    body: Option<String>,
    draft: bool,
}

/// The Rust-side gate. Even if a caller bypasses the UI, no socket is opened
/// while the persisted setting is off.
fn updates_enabled(settings_path: &Path) -> bool {
    load_settings_from_path(settings_path).check_for_updates
}

fn has_suffix(version: &str) -> bool {
    version.trim().chars().any(|c| c == '-' || c == '+')
}

fn numeric_parts(version: &str) -> Vec<u64> {
    let core = version.trim().trim_start_matches(|c| c == 'v' || c == 'V');
    let core = core.split(|c| c == '-' || c == '+').next().unwrap_or("");
    core.split('.')
        .map(|part| part.parse::<u64>().unwrap_or(0))
        .collect()
}

/// Pure version comparison, kept separate so the update logic can be tested
/// without any network access.
pub fn is_newer(remote: &str, local: &str) -> bool {
    let remote_parts = numeric_parts(remote);
    let local_parts = numeric_parts(local);
    for i in 0..remote_parts.len().max(local_parts.len()) {
        let remote_part = remote_parts.get(i).copied().unwrap_or(0);
        let local_part = local_parts.get(i).copied().unwrap_or(0);
        if remote_part != local_part {
            return remote_part > local_part;
        }
    }
    // Same numeric version: a stable release supersedes a local prerelease,
    // but a remote prerelease is not an update to a stable local build.
    has_suffix(local) && !has_suffix(remote)
}

fn fetch_latest_release() -> Result<Option<UpdateInfo>, String> {
    let agent = ureq::AgentBuilder::new()
        .https_only(true)
        .timeout(REQUEST_TIMEOUT)
        .user_agent(&format!("RMD/{}", env!("CARGO_PKG_VERSION")))
        .build();
    let response = agent
        .get(RELEASES_URL)
        .set("Accept", "application/vnd.github+json")
        .call()
        .map_err(|err| format!("Could not reach the update endpoint: {err}"))?;
    let release: GitHubRelease = response
        .into_json()
        .map_err(|err| format!("Could not read the update response: {err}"))?;

    // Never hand an unexpected URL to the OS opener from the UI.
    if !release.html_url.starts_with(RELEASE_PAGE_PREFIX) {
        return Err("Update endpoint returned an unexpected release URL".to_string());
    }
    if release.draft || !is_newer(&release.tag_name, env!("CARGO_PKG_VERSION")) {
        return Ok(None);
    }

    Ok(Some(UpdateInfo {
        version: release
            .tag_name
            .trim()
            .trim_start_matches(|c| c == 'v' || c == 'V')
            .to_string(),
        release_url: release.html_url,
        notes: release.body,
    }))
}

#[tauri::command]
pub fn check_for_updates(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|err| format!("Could not resolve app config directory: {err}"))?;
    let settings_path = settings_file_path(&config_dir);
    if !updates_enabled(&settings_path) {
        return Ok(None);
    }
    fetch_latest_release()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn newer_release_is_detected() {
        assert!(is_newer("v0.3.0", "0.2.5"));
        assert!(is_newer("0.2.6", "v0.2.5"));
        assert!(is_newer("v1.0.0-beta.1", "0.2.5"));
    }

    #[test]
    fn same_or_older_release_is_not_an_update() {
        assert!(!is_newer("v0.2.5", "0.2.5"));
        assert!(!is_newer("0.2.4", "v0.2.5"));
        assert!(!is_newer("v0.2", "0.2.5"));
    }

    #[test]
    fn prereleases_do_not_downgrade_a_stable_build() {
        assert!(!is_newer("v0.2.6-beta.1", "0.2.6"));
        assert!(is_newer("0.2.6", "v0.2.6-beta.1"));
    }
}
