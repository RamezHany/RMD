fn main() {
    // One Windows resource only. A second tauri-winres compile (as in #71) links a
    // duplicate VERSION resource and fails MSVC with CVT1100 / LNK1123.
    // Extra VersionInfo strings live in [package.metadata.tauri-winres] (Cargo.toml);
    // tauri-build's WindowsResource::new() reads them before applying tauri.conf fields.
    // Docs: https://docs.rs/tauri-winres/latest/tauri_winres/struct.WindowsResource.html
    let windows = tauri_build::WindowsAttributes::new()
        .app_manifest(include_str!("windows/windows-app-manifest.xml"));
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("failed to run tauri-build");
}
