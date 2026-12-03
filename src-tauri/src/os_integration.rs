use std::fs;
use std::path::PathBuf;
use std::process::Command;

#[tauri::command]
pub fn set_launch_at_login(enabled: bool) -> Result<(), String> {
    // Frontend also drives tauri-plugin-autostart; this command is a Rust-side mirror
    // for platforms that need extra registration (kept for file-association pairing).
    let _ = enabled;
    Ok(())
}

#[tauri::command]
pub fn set_markdown_file_association(enabled: bool) -> Result<(), String> {
    if !enabled {
        return Ok(());
    }

    #[cfg(target_os = "windows")]
    {
        return windows_register_md();
    }

    #[cfg(target_os = "linux")]
    {
        return linux_register_md();
    }

    #[cfg(target_os = "macos")]
    {
        // File associations on macOS are primarily Info.plist / Launch Services;
        // installer metadata covers this for packaged builds.
        return Ok(());
    }

    #[allow(unreachable_code)]
    Ok(())
}

#[cfg(target_os = "windows")]
fn windows_register_md() -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let exe_str = exe.to_string_lossy().replace('\'', "''");
    let script = format!(
        r#"
$exe = '{exe_str}'
$classes = 'HKCU:\Software\Classes'
New-Item -Path "$classes\.md" -Force | Out-Null
Set-ItemProperty -Path "$classes\.md" -Name '(default)' -Value 'RMD.Markdown'
New-Item -Path "$classes\.markdown" -Force | Out-Null
Set-ItemProperty -Path "$classes\.markdown" -Name '(default)' -Value 'RMD.Markdown'
New-Item -Path "$classes\RMD.Markdown" -Force | Out-Null
Set-ItemProperty -Path "$classes\RMD.Markdown" -Name '(default)' -Value 'Markdown Document'
New-Item -Path "$classes\RMD.Markdown\shell\open\command" -Force | Out-Null
Set-ItemProperty -Path "$classes\RMD.Markdown\shell\open\command" -Name '(default)' -Value "`"$exe`" `"%1`""
"#
    );
    let output = Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .output()
        .map_err(|e| format!("Could not register .md association: {e}"))?;
    if !output.status.success() {
        return Err(format!(
            "Could not register .md association: {}",
            String::from_utf8_lossy(&output.stderr)
        ));
    }
    Ok(())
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
    fs::write(&desktop, contents).map_err(|e| e.to_string())?;
    let _ = Command::new("xdg-mime")
        .args([
            "default",
            "rmd.desktop",
            "text/markdown",
        ])
        .status();
    let _ = Command::new("update-desktop-database")
        .arg(apps)
        .status();
    Ok(())
}

fn dirs_fallback() -> PathBuf {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}
