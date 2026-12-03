fn main() {
    tauri_build::build();

    // tauri-build writes the standard VersionInfo strings, but does not expose
    // fields such as OriginalFilename. On Windows targets compile the same
    // resource once more, now with every standard field filled, so the linked
    // rmd.exe resource is the complete one.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        complete_version_info();
    }
}

fn complete_version_info() {
    use tauri_winres::{VersionInfo, WindowsResource};

    let version = std::env::var("CARGO_PKG_VERSION").unwrap_or_else(|_| "0.0.0".into());
    let parts: Vec<u64> = version
        .split('.')
        .map(|part| part.parse::<u64>().unwrap_or(0))
        .collect();
    let packed = (parts.first().copied().unwrap_or(0) << 48)
        | (parts.get(1).copied().unwrap_or(0) << 32)
        | (parts.get(2).copied().unwrap_or(0) << 16);

    let mut res = WindowsResource::new();
    res.set_version_info(VersionInfo::FILEVERSION, packed);
    res.set_version_info(VersionInfo::PRODUCTVERSION, packed);
    res.set("FileVersion", &version);
    res.set("ProductVersion", &version);
    res.set("ProductName", "RMD");
    res.set("CompanyName", "Ramez Hany (Syncode)");
    res.set(
        "FileDescription",
        "RMD — A Markdown editor & viewer with taste, built for READMEs.",
    );
    res.set(
        "LegalCopyright",
        "Copyright © 2026 Ramez Hany (Syncode). Licensed under Apache-2.0.",
    );
    res.set("OriginalFilename", "rmd.exe");
    res.set("InternalName", "RMD");
    res.set("Comments", "Offline Markdown editor and viewer. No AI, no telemetry.");
    res.set("LegalTrademarks", "RMD is a trademark of Ramez Hany (Syncode).");
    res.set("LegalTrademark", "RMD is a trademark of Ramez Hany (Syncode).");
    res.set_manifest_file("windows/windows-app-manifest.xml");
    res.set_icon_with_id("icons/icon.ico", "32512");
    res.compile_for_everything()
        .expect("failed to compile complete Windows VersionInfo resource");
}
