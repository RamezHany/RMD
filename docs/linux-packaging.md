# Linux packaging notes

## Published packages
Pushing a `vX.Y.Z` tag runs `.github/workflows/release-windows.yml`, which builds the Windows NSIS installer and uploads it as an artifact. Its completion triggers `.github/workflows/release-linux.yml`, whose `linux-installer` job builds the Linux packages below and whose single `publish` job attaches **every** asset to the same GitHub release in one creation: the Windows installer, the two Linux packages, `SHA256SUMS`, and (when signing secrets are configured) `SHA256SUMS.sig` plus `RMD-release-public-key.asc`. For a manual release, dispatch `release-windows.yml` with the tag. The Linux packages are built on Ubuntu 22.04 for a wider glibc baseline:

- `RMD_<version>_amd64.deb` — Debian/Ubuntu installer (`sudo dpkg -i …`)
- `RMD_<version>_amd64.AppImage` — portable binary (`chmod +x` then run)

The `linux-installer` job in `.github/workflows/release-linux.yml` builds `--bundles deb,appimage` and uploads `linux-packages` as an artifact. The single `publish` job downloads the `windows-installer` and `linux-packages` artifacts into `dist`, generates `SHA256SUMS` there, optionally signs it, and creates the GitHub release exactly once. `src-tauri/tauri.linux.conf.json` is the optional local override and registers both `text/markdown` and `text/x-markdown` so Markdown files open with RMD.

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
1. On the release page, confirm the Windows `*-setup.exe`, both Linux assets, and `SHA256SUMS` have nonzero size.
2. Download the `.deb`, the `.AppImage` and `SHA256SUMS` into the same directory, then check the checksums:

   ```sh
   sha256sum -c SHA256SUMS
   ```

   Each line must end in `OK`. `SHA256SUMS` uses bare filenames, so this works from the directory holding the downloaded assets.
3. If `SHA256SUMS.sig` and `RMD-release-public-key.asc` are present, verify the signature before trusting the checksums:

   ```sh
   gpg --import RMD-release-public-key.asc
   gpg --verify SHA256SUMS.sig SHA256SUMS
   ```

   Compare the fingerprint printed by `gpg --verify` with the fingerprint in the `Publish release once` job summary. If the signature is absent, the release was published without configured GPG secrets; `SHA256SUMS` is still valid for detecting accidental corruption, but it cannot authenticate the publisher.
4. Install the `.deb` on Ubuntu 22.04+ or Debian 12+, or run the AppImage after `chmod +x`.
5. Open a `.md` file and confirm Read / Split / About links work offline.
6. CI (`.github/workflows/ci.yml`, `tauri-package` job) inspects the `.deb` with `dpkg-deb -I`/`-c`,
   asserts the desktop entry fields, and launches the AppImage under Xvfb — broken metadata or a
   binary that fails to start fails the build.

### Tamper test (optional)
Confirm the checks actually fail on modified files, then restore the originals:

```sh
# Checksum failure: append a byte to a downloaded asset.
cp RMD_<version>_amd64.AppImage RMD_<version>_amd64.AppImage.bak
printf 'x' >> RMD_<version>_amd64.AppImage
sha256sum -c SHA256SUMS          # expect "FAILED" for the AppImage
mv RMD_<version>_amd64.AppImage.bak RMD_<version>_amd64.AppImage
sha256sum -c SHA256SUMS          # expect "OK" again

# Signature failure (only when SHA256SUMS.sig was published): edit the checksums.
cp SHA256SUMS SHA256SUMS.bak
sed -i '1s/./0/' SHA256SUMS
gpg --verify SHA256SUMS.sig SHA256SUMS   # expect "BAD signature"
mv SHA256SUMS.bak SHA256SUMS
gpg --verify SHA256SUMS.sig SHA256SUMS   # expect "Good signature"
```
