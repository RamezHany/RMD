# Windows packaging notes (v0.1)

## Configured in-repo
- Official RH Navy icons under `src-tauri/icons/` (`icon.ico`, `icon.icns`, PNG sizes)
- Bundle metadata, `.md`/`.markdown` file associations, NSIS current-user installer, WiX language
- Release profile: LTO + strip + size optimization (`src-tauri/Cargo.toml`)

## PATH registration
Tauri NSIS/MSI current-user installs place the binary under the user install directory.
v0.1 relies on the installer Start Menu shortcut plus file associations; agents should verify
`%LOCALAPPDATA%\\RMD` (or the published install dir) is on PATH after a clean Windows install
and document measured installer/binary sizes in the GitHub Release notes.

## Verification status
`npm run tauri build` for Windows was not executed on the Linux packaging agent. Run on a
Windows runner / machine before cutting the public installer artifacts.
