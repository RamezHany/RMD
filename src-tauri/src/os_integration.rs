use std::fs;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::Command;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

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
        return if enabled { linux_register_md() } else { Ok(()) };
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

#[cfg(target_os = "linux")]
fn linux_register_md() -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let home = dirs_fallback();
    let apps = home.join(".local/share/applications");
    fs::create_dir_all(&apps).map_err(|e| e.to_string())?;
    let desktop = apps.join("rmd.desktop");
    let contents = format!(
        "[Desktop Entry]\nType=Application\nName=RMD\nExec=\"{}\" %f\nMimeType=text/markdown;text/x-markdown;\nNoDisplay=false\nTerminal=false\nCategories=Office;TextEditor;\n",
        exe.display()
    );
    fs::write(&desktop, contents).map_err(|err| format!("Could not write settings: {err}"))?;
    let _ = Command::new("xdg-mime")
        .args(["default", "rmd.desktop", "text/markdown"])
        .status();
    let _ = Command::new("update-desktop-database").arg(apps).status();
    Ok(())
}

fn dirs_fallback() -> PathBuf {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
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
