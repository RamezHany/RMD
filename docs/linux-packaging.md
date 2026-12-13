# Linux packaging notes

## Published packages
A `vX.Y.Z` tag triggers two release workflows: `.github/workflows/release-windows.yml` builds the
Windows NSIS installer and `.github/workflows/release-linux.yml` builds the Linux packages. Both
attach their assets to the same GitHub Release, so one tag produces the `.exe`, `.deb` and
`.AppImage`. Both workflows can also be dispatched manually with a `tag` input.

Two Linux assets are attached (built on Ubuntu 22.04 for a wider glibc baseline):

- `RMD_<version>_amd64.deb` — Debian/Ubuntu installer (`sudo dpkg -i …`)
- `RMD_<version>_amd64.AppImage` — portable binary (`chmod +x` then run)

The `linux-installer` job in `.github/workflows/release-linux.yml` builds `--bundles deb,appimage`.
`src-tauri/tauri.linux.conf.json` is the optional local override and registers both
`text/markdown` and `text/x-markdown` so Markdown files open with RMD.

## Runtime deps
The `.deb` depends on WebKitGTK 4.1 / GTK packages that Tauri’s bundler records automatically.
AppImage bundles more of the runtime and is the fallback when a distro package set differs.

## Support status
- **deb** — built on Linux CI runs and on release tags; the generated desktop entry is asserted in
  CI (`Name=RMD`, `Exec=rmd %F`, and a `MimeType` containing both `text/markdown` and
  `text/x-markdown`).
- **AppImage** — built on Linux CI runs and on release tags; smoke-tested headlessly with
  `xvfb-run` and the FUSE-free `--appimage-extract-and-run` flag.
- **rpm** — not built. The Linux bundle targets are limited to `deb` and `appimage`, so no `.rpm`
  asset is attached to releases.
- **Wayland** — optional / not CI-tested. The headless smoke test uses Xvfb (X11); running under a
  Wayland compositor is expected to work through GTK/WebKitGTK but is not verified by this
  pipeline and remains a manual check.

## Verification
1. On the release page, confirm the `.exe`, `.deb` and `.AppImage` assets have nonzero size.
2. Install the `.deb` on Ubuntu 22.04+ or Debian 12+, or run the AppImage after `chmod +x`.
3. Open a `.md` file and confirm Read / Split / About links work offline.
4. CI (`.github/workflows/ci.yml`, `tauri-package` job) inspects the `.deb` with `dpkg-deb -I`/`-c`,
   asserts the desktop entry fields, and launches the AppImage under Xvfb — broken metadata or a
   binary that fails to start fails the build.
