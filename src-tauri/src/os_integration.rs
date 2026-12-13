#[cfg(target_os = "linux")]
use std::ffi::OsString;
#[cfg(target_os = "linux")]
use std::fs;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
#[cfg(target_os = "linux")]
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Must match the desktop file name Tauri installs for packaged builds so the
/// user-level entry and the packaged entry are one and the same application.
#[cfg(target_os = "linux")]
const DESKTOP_ID: &str = "RMD.desktop";

/// Both Markdown MIME names advertised by the packaged desktop entry
/// (see `tauri.linux.conf.json`).
#[cfg(target_os = "linux")]
const MD_MIME_TYPES: [&str; 2] = ["text/markdown", "text/x-markdown"];

#[tauri::command]
pub fn set_launch_at_login(enabled: bool) -> Result<(), String> {
    // Frontend also drives tauri-plugin-autostart; this command is a Rust-side mirror
    // for platforms that need extra registration (kept for file-association pairing).
    let _ = enabled;
    Ok(())
}

#[tauri::command]
pub fn set_markdown_file_association(enabled: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        return if enabled {
            windows_register_md()
        } else {
            windows_unregister_md()
        };
    }

    #[cfg(target_os = "linux")]
    {
        return if enabled {
            linux_register_md()
        } else {
            linux_unregister_md()
        };
    }

    #[cfg(target_os = "macos")]
    {
        // File associations on macOS are primarily Info.plist / Launch Services;
        // installer metadata covers this for packaged builds.
        let _ = enabled;
        return Ok(());
    }

    #[allow(unreachable_code)]
    Ok(())
}

/// Tell Windows about an opened document so it appears in the taskbar jump
/// list's Recent category. This is a local shell call, not a network request.
#[tauri::command]
pub fn register_recent_document(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let mut script = String::from(
            r#"
$ErrorActionPreference = 'Stop'
if (-not ("RmdRecentDocs" -as [type])) {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class RmdRecentDocs {
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  public static extern void SHAddToRecentDocs(uint flags, string path);
}
"@
}
"#,
        );
        script.push_str(&format!(
            "[RmdRecentDocs]::SHAddToRecentDocs(2, {})\n",
            ps_quote(&path)
        ));
        return run_powershell(&script, "register recent document");
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = path;
        Ok(())
    }
}

/// Quote a value for a PowerShell single-quoted string (only `'` needs doubling).
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn ps_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

/// The PowerShell argument list shared by every local shell call.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn powershell_args(script: &str) -> [&str; 4] {
    ["-NoProfile", "-NonInteractive", "-Command", script]
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn run_powershell(script: &str, action: &str) -> Result<(), String> {
    let mut command = Command::new("powershell");
    command.args(powershell_args(script));
    #[cfg(windows)]
    {
        // Match quicklook.rs: never flash a console window for local shell calls.
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let output = command
        .output()
        .map_err(|e| format!("Could not {action}: {e}"))?;
    if !output.status.success() {
        return Err(format!(
            "Could not {action}: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn windows_register_md() -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let exe = ps_quote(&exe.to_string_lossy());
    let script = format!(
        r#"
$ErrorActionPreference = 'Stop'
$exe = {exe}
$classes = 'HKCU:\Software\Classes'
foreach ($ext in '.md', '.markdown') {{
  New-Item -Path "$classes\$ext" -Force | Out-Null
  Set-ItemProperty -Path "$classes\$ext" -Name '(default)' -Value 'RMD.Markdown'
}}
New-Item -Path "$classes\RMD.Markdown" -Force | Out-Null
Set-ItemProperty -Path "$classes\RMD.Markdown" -Name '(default)' -Value 'Markdown Document'
New-Item -Path "$classes\RMD.Markdown\DefaultIcon" -Force | Out-Null
Set-ItemProperty -Path "$classes\RMD.Markdown\DefaultIcon" -Name '(default)' -Value "$exe,0"
New-Item -Path "$classes\RMD.Markdown\shell\open\command" -Force | Out-Null
Set-ItemProperty -Path "$classes\RMD.Markdown\shell\open\command" -Name '(default)' -Value "`"$exe`" `"%1`""
$app = "$classes\Applications\rmd.exe"
New-Item -Path "$app\shell\open\command" -Force | Out-Null
Set-ItemProperty -Path "$app\shell\open\command" -Name '(default)' -Value "`"$exe`" `"%1`""
New-Item -Path "$app\SupportedTypes" -Force | Out-Null
New-ItemProperty -Path "$app\SupportedTypes" -Name '.md' -Value '' -PropertyType String -Force | Out-Null
New-ItemProperty -Path "$app\SupportedTypes" -Name '.markdown' -Value '' -PropertyType String -Force | Out-Null
New-Item -Path "$app\Capabilities" -Force | Out-Null
New-Item -Path "$app\Capabilities\FileAssociations" -Force | Out-Null
Set-ItemProperty -Path "$app\Capabilities" -Name 'ApplicationName' -Value 'RMD'
Set-ItemProperty -Path "$app\Capabilities" -Name 'ApplicationDescription' -Value 'RMD is a fast, private Markdown editor and viewer.'
Set-ItemProperty -Path "$app\Capabilities\FileAssociations" -Name '.md' -Value 'RMD.Markdown'
Set-ItemProperty -Path "$app\Capabilities\FileAssociations" -Name '.markdown' -Value 'RMD.Markdown'
New-Item -Path 'HKCU:\Software\RegisteredApplications' -Force | Out-Null
Set-ItemProperty -Path 'HKCU:\Software\RegisteredApplications' -Name 'RMD' -Value 'Software\Classes\Applications\rmd.exe\Capabilities'
"#
    );
    run_powershell(&script, "register .md association")
}

#[cfg(target_os = "windows")]
fn windows_unregister_md() -> Result<(), String> {
    let script = r#"
$ErrorActionPreference = 'SilentlyContinue'
$classes = 'HKCU:\Software\Classes'
foreach ($ext in '.md', '.markdown') {
  $current = (Get-Item -Path "$classes\$ext").GetValue('')
  if ($current -eq 'RMD.Markdown') {
    Remove-ItemProperty -Path "$classes\$ext" -Name '(default)' -Force
  }
}
Remove-Item -Path "$classes\RMD.Markdown" -Recurse -Force
Remove-Item -Path "$classes\Applications\rmd.exe" -Recurse -Force
Remove-ItemProperty -Path 'HKCU:\Software\RegisteredApplications' -Name 'RMD' -Force
"#;
    run_powershell(script, "remove .md association")
}

/// Resolve an XDG base directory. An absolute override in `var` wins; empty,
/// relative or unset values fall back to `$HOME/<fallback_leaf>` (the XDG spec
/// requires overrides to be absolute). `get_env` is injected so this is testable.
#[cfg(target_os = "linux")]
pub(crate) fn xdg_home<F>(var: &str, get_env: F, fallback_leaf: &str) -> PathBuf
where
    F: Fn(&str) -> Option<OsString>,
{
    if let Some(value) = get_env(var) {
        let path = PathBuf::from(&value);
        if path.is_absolute() {
            return path;
        }
    }
    get_env("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
        .join(fallback_leaf)
}

#[cfg(target_os = "linux")]
fn xdg_data_home() -> PathBuf {
    xdg_home("XDG_DATA_HOME", |key| std::env::var_os(key), ".local/share")
}

#[cfg(target_os = "linux")]
fn xdg_config_home() -> PathBuf {
    xdg_home("XDG_CONFIG_HOME", |key| std::env::var_os(key), ".config")
}

/// Mirror the packaged desktop entry field-for-field, including both MIME
/// names, so the user-level entry installed by the toggle is interchangeable
/// with the one shipped in the deb/AppImage (one consistent menu entry).
#[cfg(target_os = "linux")]
fn desktop_entry_contents(exe: &Path) -> String {
    format!(
        "[Desktop Entry]\nCategories=Development;\nComment=Markdown editor & viewer\nExec=\"{}\" %F\nIcon=rmd\nMimeType={}\nName=RMD\nStartupWMClass=rmd\nTerminal=false\nType=Application\n",
        exe.display(),
        MD_MIME_TYPES.join(";")
    )
}

#[cfg(target_os = "linux")]
fn xdg_mime_query(mime: &str) -> Option<String> {
    let output = Command::new("xdg-mime")
        .args(["query", "default", mime])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let value = String::from_utf8_lossy(&output.stdout).trim().to_string();
    (!value.is_empty()).then_some(value)
}

/// Strip our desktop ID from a mimeapps.list line whose key is one of our
/// MIME types. Other handlers on the same line are preserved. Returns `None`
/// for untouched lines, `Some(None)` to drop the line, and `Some(Some(_))` for
/// a rewritten line.
#[cfg(target_os = "linux")]
fn strip_ours_from_line(line: &str) -> Option<Option<String>> {
    let (key, value) = line.split_once('=')?;
    let mime = key.trim();
    if !MD_MIME_TYPES.contains(&mime) {
        return None;
    }
    let trailing = value.trim_end().ends_with(';');
    let mut ids: Vec<&str> = value
        .split(';')
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .collect();
    if !ids.iter().any(|id| *id == DESKTOP_ID) {
        return None;
    }
    ids.retain(|id| *id != DESKTOP_ID);
    if ids.is_empty() {
        return Some(None);
    }
    let mut rewritten = format!("{mime}=");
    for (index, id) in ids.iter().enumerate() {
        if index > 0 {
            rewritten.push(';');
        }
        rewritten.push_str(id);
    }
    if trailing {
        rewritten.push(';');
    }
    Some(Some(rewritten))
}

/// Remove stale references to our entry from wherever xdg-mime writes user
/// defaults. Defaults changed by the user after enabling never contain our
/// desktop ID, so they are left alone.
#[cfg(target_os = "linux")]
fn strip_ours_from_mimeapps(path: &Path) {
    let Ok(raw) = fs::read_to_string(path) else {
        return;
    };
    let mut kept: Vec<String> = Vec::new();
    let mut changed = false;
    for line in raw.lines() {
        match strip_ours_from_line(line) {
            Some(None) => changed = true,
            Some(Some(replacement)) => {
                changed = true;
                kept.push(replacement);
            }
            None => kept.push(line.to_string()),
        }
    }
    if changed {
        let _ = fs::write(path, format!("{}\n", kept.join("\n")));
    }
}

#[cfg(target_os = "linux")]
fn linux_register_md() -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let apps = xdg_data_home().join("applications");
    fs::create_dir_all(&apps).map_err(|e| format!("Could not create {}: {e}", apps.display()))?;
    let desktop = apps.join(DESKTOP_ID);
    fs::write(&desktop, desktop_entry_contents(&exe))
        .map_err(|e| format!("Could not write {}: {e}", desktop.display()))?;

    let _ = Command::new("update-desktop-database").arg(&apps).status();
    for mime in MD_MIME_TYPES {
        let _ = Command::new("xdg-mime")
            .args(["default", DESKTOP_ID, mime])
            .status();
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn linux_unregister_md() -> Result<(), String> {
    let apps = xdg_data_home().join("applications");

    // Capture the user's text/plain handler before touching anything. Only
    // defaults still pointing at us are reset; a choice made after enabling
    // belongs to the user and must not be clobbered.
    let fallback = xdg_mime_query("text/plain");
    for mime in MD_MIME_TYPES {
        if xdg_mime_query(mime).as_deref() != Some(DESKTOP_ID) {
            continue;
        }
        if let Some(handler) = fallback.as_deref() {
            if handler != DESKTOP_ID {
                let _ = Command::new("xdg-mime")
                    .args(["default", handler, mime])
                    .status();
            }
        }
        // With no usable text/plain handler, stripping our lines below simply
        // clears the default instead of substituting an arbitrary application.
    }

    let _ = fs::remove_file(apps.join(DESKTOP_ID));

    strip_ours_from_mimeapps(&xdg_config_home().join("mimeapps.list"));
    strip_ours_from_mimeapps(&apps.join("mimeapps.list"));

    let _ = Command::new("update-desktop-database").arg(&apps).status();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::powershell_args;
    use super::ps_quote;
    #[cfg(target_os = "windows")]
    use super::CREATE_NO_WINDOW;

    #[test]
    fn powershell_paths_are_quoted_without_breaking_out() {
        assert_eq!(ps_quote("C:\\Program Files\\RMD\\rmd.exe"), "'C:\\Program Files\\RMD\\rmd.exe'");
        assert_eq!(ps_quote("O'Brien.md"), "'O''Brien.md'");
    }

    #[test]
    fn powershell_arguments_are_unchanged() {
        assert_eq!(
            powershell_args("Write-Output 1"),
            ["-NoProfile", "-NonInteractive", "-Command", "Write-Output 1"]
        );
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn powershell_creation_flags_hide_console_window() {
        assert_eq!(CREATE_NO_WINDOW, 0x0800_0000);
    }
}

#[cfg(all(test, target_os = "linux"))]
mod linux_tests {
    use super::{desktop_entry_contents, strip_ours_from_line, xdg_home, MD_MIME_TYPES};
    use std::ffi::OsString;
    use std::path::{Path, PathBuf};

    fn getter<'a>(values: &'a [(&'a str, &'a str)]) -> impl Fn(&str) -> Option<OsString> + 'a {
        move |key| {
            values
                .iter()
                .find(|(name, _)| *name == key)
                .map(|(_, value)| OsString::from(value))
        }
    }

    #[test]
    fn xdg_home_honors_absolute_override() {
        let get = getter(&[
            ("XDG_DATA_HOME", "/srv/user-data"),
            ("XDG_CONFIG_HOME", "/srv/user-config"),
            ("HOME", "/home/tester"),
        ]);
        assert_eq!(
            xdg_home("XDG_DATA_HOME", &get, ".local/share"),
            PathBuf::from("/srv/user-data")
        );
        assert_eq!(
            xdg_home("XDG_CONFIG_HOME", &get, ".config"),
            PathBuf::from("/srv/user-config")
        );
    }

    #[test]
    fn xdg_home_falls_back_for_empty_relative_and_unset_overrides() {
        let get = getter(&[
            ("XDG_DATA_HOME", ""),
            ("XDG_CONFIG_HOME", "relative/path"),
            ("HOME", "/home/tester"),
        ]);
        assert_eq!(
            xdg_home("XDG_DATA_HOME", &get, ".local/share"),
            PathBuf::from("/home/tester/.local/share")
        );
        assert_eq!(
            xdg_home("XDG_CONFIG_HOME", &get, ".config"),
            PathBuf::from("/home/tester/.config")
        );

        let no_home = getter(&[]);
        assert_eq!(
            xdg_home("XDG_DATA_HOME", &no_home, ".local/share"),
            PathBuf::from("./.local/share")
        );
    }

    #[test]
    fn desktop_entry_contents_matches_the_packaged_fields() {
        let contents = desktop_entry_contents(Path::new("/usr/bin/rmd"));
        for expected in [
            "[Desktop Entry]",
            "Categories=Development;",
            "Comment=Markdown editor & viewer",
            "Exec=\"/usr/bin/rmd\" %F",
            "Icon=rmd",
            "Name=RMD",
            "StartupWMClass=rmd",
            "Terminal=false",
            "Type=Application",
            "MimeType=text/markdown;text/x-markdown",
        ] {
            assert!(
                contents.lines().any(|line| line == expected),
                "missing {expected:?} in:\n{contents}"
            );
        }
        assert_eq!(contents.matches("[Desktop Entry]").count(), 1);
        assert!(!contents.contains("rmd.desktop"));
        assert_eq!(MD_MIME_TYPES, ["text/markdown", "text/x-markdown"]);
    }

    #[test]
    fn strip_ours_from_line_only_removes_our_desktop_id() {
        assert_eq!(
            strip_ours_from_line("text/markdown=RMD.desktop"),
            Some(None)
        );
        assert_eq!(
            strip_ours_from_line("text/x-markdown=RMD.desktop;other.desktop;"),
            Some(Some("text/x-markdown=other.desktop;".to_string()))
        );
        // A handler chosen by the user after enabling is not ours to touch.
        assert_eq!(strip_ours_from_line("text/markdown=other.desktop"), None);
        assert_eq!(strip_ours_from_line("text/plain=RMD.desktop"), None);
    }
}
