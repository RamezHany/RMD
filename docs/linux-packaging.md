# Linux packaging notes

## Published packages
Release tags attach two Linux assets (built on Ubuntu 22.04 for a wider glibc baseline):

- `RMD_<version>_amd64.deb` — Debian/Ubuntu installer (`sudo dpkg -i …`)
- `RMD_<version>_amd64.AppImage` — portable binary (`chmod +x` then run)

The release workflow job `linux-installer` in `.github/workflows/release-windows.yml` builds
`--bundles deb,appimage` and uploads both files to the same GitHub Release as the Windows NSIS
installer. Optional local override: `src-tauri/tauri.linux.conf.json`.

## Runtime deps
The `.deb` depends on WebKitGTK 4.1 / GTK packages that Tauri’s bundler records automatically.
AppImage bundles more of the runtime and is the fallback when a distro package set differs.

## Verification
1. On the release page, confirm both Linux assets have nonzero size.
2. Install the `.deb` on Ubuntu 22.04+ or Debian 12+, or run the AppImage after `chmod +x`.
3. Open a `.md` file and confirm Read / Split / About links work offline.
