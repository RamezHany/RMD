use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecentFileEntry {
    pub path: String,
    pub name: String,
    pub display_path: String,
    pub opened_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub user_name: String,
    pub workspace_folder: String,
    pub default_view: String,
    pub quick_look_shortcut: String,
    pub set_default_app_for_md: bool,
    pub run_in_background: bool,
    pub launch_at_login: bool,
    pub preview_theme: String,
    #[serde(default = "default_sidebar_open")]
    pub sidebar_open: bool,
    pub editor_font_size: u32,
    pub tab_size: u32,
    pub word_wrap: bool,
    pub line_numbers: bool,
    pub autosave: bool,
    #[serde(default)]
    pub shortcuts: HashMap<String, String>,
    /// Opt-in automatic update check. Off by default so RMD is fully offline
    /// until the user explicitly allows the single update endpoint request.
    #[serde(default)]
    pub check_for_updates: bool,
    pub setup_completed: bool,
    pub recent_files: Vec<RecentFileEntry>,
}

fn default_sidebar_open() -> bool {
    true
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            user_name: "Ramez Hany".into(),
            workspace_folder: String::new(),
            default_view: "read".into(),
            quick_look_shortcut: "Ctrl+Space".into(),
            set_default_app_for_md: true,
            run_in_background: true,
            launch_at_login: false,
            preview_theme: "light".into(),
            sidebar_open: true,
            editor_font_size: 13,
            tab_size: 2,
            word_wrap: true,
            line_numbers: true,
            autosave: true,
            shortcuts: HashMap::new(),
            check_for_updates: false,
            setup_completed: false,
            recent_files: Vec::new(),
        }
    }
}

pub fn settings_file_path(config_dir: &Path) -> PathBuf {
    config_dir.join("settings.json")
}

pub fn load_settings_from_path(path: &Path) -> AppSettings {
    match fs::read_to_string(path) {
        Ok(raw) => match serde_json::from_str::<AppSettings>(&raw) {
            Ok(settings) => normalize_settings(settings),
            Err(_) => AppSettings::default(),
        },
        Err(_) => AppSettings::default(),
    }
}

pub fn save_settings_to_path(path: &Path, settings: &AppSettings) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            fs::create_dir_all(parent)
                .map_err(|err| format!("Could not create settings directory: {err}"))?;
        }
    }
    let normalized = normalize_settings(settings.clone());
    let json = serde_json::to_string_pretty(&normalized)
        .map_err(|err| format!("Could not serialize settings: {err}"))?;
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("settings.json");
    let dir = path.parent().unwrap_or_else(|| Path::new("."));
    let temp_path = dir.join(format!(".{file_name}.rmd-tmp"));
    fs::write(&temp_path, &json)
        .map_err(|err| format!("Could not write settings temp file: {err}"))?;
    fs::rename(&temp_path, path).map_err(|err| {
        let _ = fs::remove_file(&temp_path);
        format!("Could not finalize settings write: {err}")
    })?;
    Ok(())
}

fn normalize_settings(mut settings: AppSettings) -> AppSettings {
    let allowed_views = ["code", "write", "split", "read"];
    if !allowed_views.contains(&settings.default_view.as_str()) {
        settings.default_view = "read".into();
    }
    if !matches!(settings.preview_theme.as_str(), "light" | "dark" | "system") {
        settings.preview_theme = "light".into();
    }
    if settings.editor_font_size < 10 || settings.editor_font_size > 24 {
        settings.editor_font_size = 13;
    }
    if settings.tab_size == 0 || settings.tab_size > 8 {
        settings.tab_size = 2;
    }
    if settings.quick_look_shortcut.trim().is_empty() {
        settings.quick_look_shortcut = "Ctrl+Space".into();
    }
    // Migrate the old plain-Space default so typing Space never opens Quick Look.
    if settings.quick_look_shortcut.trim().eq_ignore_ascii_case("space") {
        settings.quick_look_shortcut = "Ctrl+Space".into();
    }
    if settings
        .shortcuts
        .get("quickLook")
        .map(|v| v.trim().eq_ignore_ascii_case("space"))
        .unwrap_or(false)
    {
        settings
            .shortcuts
            .insert("quickLook".into(), "Ctrl+Space".into());
    }
    settings.recent_files.truncate(8);
    settings
}

fn resolve_config_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map_err(|err| format!("Could not resolve app config directory: {err}"))
}

#[tauri::command]
pub fn load_settings(app: AppHandle) -> Result<AppSettings, String> {
    let dir = resolve_config_dir(&app)?;
    Ok(load_settings_from_path(&settings_file_path(&dir)))
}

#[tauri::command]
pub fn save_settings(app: AppHandle, settings: AppSettings) -> Result<(), String> {
    let dir = resolve_config_dir(&app)?;
    save_settings_to_path(&settings_file_path(&dir), &settings)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_settings_path(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        std::env::temp_dir().join(format!("rmd-settings-{nanos}-{label}.json"))
    }

    #[test]
    fn missing_settings_file_falls_back_to_defaults() {
        let path = temp_settings_path("missing");
        let _ = fs::remove_file(&path);
        let loaded = load_settings_from_path(&path);
        assert_eq!(loaded, AppSettings::default());
        assert!(!loaded.setup_completed);
    }

    #[test]
    fn corrupt_settings_file_falls_back_to_defaults() {
        let path = temp_settings_path("corrupt");
        fs::write(&path, "{not-json").expect("write corrupt");
        let loaded = load_settings_from_path(&path);
        assert_eq!(loaded, AppSettings::default());
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn save_and_load_round_trip() {
        let path = temp_settings_path("roundtrip");
        let mut settings = AppSettings::default();
        settings.setup_completed = true;
        settings.user_name = "Ada".into();
        settings.default_view = "split".into();
        settings.preview_theme = "dark".into();
        settings.editor_font_size = 15;
        settings.workspace_folder = "/tmp/docs".into();
        settings.recent_files = vec![RecentFileEntry {
            path: "/tmp/docs/readme.md".into(),
            name: "readme.md".into(),
            display_path: "/tmp/docs".into(),
            opened_at: 42,
        }];
        save_settings_to_path(&path, &settings).expect("save");
        let loaded = load_settings_from_path(&path);
        assert_eq!(loaded, settings);
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn system_theme_setting_round_trips() {
        let path = temp_settings_path("system-theme");
        let mut settings = AppSettings::default();
        settings.preview_theme = "system".into();
        save_settings_to_path(&path, &settings).expect("save");
        assert_eq!(load_settings_from_path(&path).preview_theme, "system");
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn sidebar_state_round_trips_and_defaults_to_open() {
        let path = temp_settings_path("sidebar");
        let mut settings = AppSettings::default();
        settings.sidebar_open = false;
        save_settings_to_path(&path, &settings).expect("save");
        assert!(!load_settings_from_path(&path).sidebar_open);

        let mut legacy: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&path).expect("read")).expect("parse");
        legacy.as_object_mut().expect("object").remove("sidebarOpen");
        fs::write(&path, serde_json::to_string(&legacy).expect("serialize")).expect("write legacy");
        assert!(load_settings_from_path(&path).sidebar_open);
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn update_check_defaults_off_and_survives_legacy_settings() {
        let path = temp_settings_path("update-check");
        assert!(!AppSettings::default().check_for_updates);

        let mut settings = AppSettings::default();
        settings.check_for_updates = true;
        save_settings_to_path(&path, &settings).expect("save");
        assert!(load_settings_from_path(&path).check_for_updates);

        let mut legacy: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&path).expect("read")).expect("parse");
        legacy
            .as_object_mut()
            .expect("object")
            .remove("checkForUpdates");
        fs::write(&path, serde_json::to_string(&legacy).expect("serialize")).expect("write legacy");
        assert!(!load_settings_from_path(&path).check_for_updates);
        let _ = fs::remove_file(&path);
    }
}
