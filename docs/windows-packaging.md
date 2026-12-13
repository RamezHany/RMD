# Windows packaging notes (v0.1)

## Configured in-repo
- Official RH Navy icons under `src-tauri/icons/` (`icon.ico`, `icon.icns`, PNG sizes)
- Bundle metadata, `.md`/`.markdown` file associations in the base config (kept for
  Linux/macOS), NSIS current-user installer. Windows ships **NSIS only** — there is no
  WiX/MSI target in this repository.
- `tauri.windows.conf.json` makes NSIS the explicit Windows bundle target and sets
  `bundle.fileAssociations: null`; JSON merge-patch drops the base association on Windows so
  Tauri does not generate its generic `Markdown` ProgId. Other platforms keep the base
  associations from `tauri.conf.json`
- Release profile: LTO + strip + size optimization (`src-tauri/Cargo.toml`)

## WebView2 runtime and offline setup (#178)
- `bundle.windows.webviewInstallMode` is `{ "type": "offlineInstaller", "silent": true }` in
  `src-tauri/tauri.conf.json`. Tauri embeds the WebView2 **offline installer** in the setup
  executable, so setup installs the runtime on a clean Windows machine with **no internet
  connection**. Nothing is downloaded at install time — the runtime ships inside the `.exe`.
- Trade-off: the installer grows by roughly **130 MB** (Tauri's schema estimates ~127 MB for
  `offlineInstaller`; the app itself is small). CI enforces a minimum installer size of 120 MB so
  a regression to the default online `downloadBootstrapper` mode cannot slip through.
- Build-time cost: the **build agent** (CI or a release machine) needs internet access once to
  download the WebView2 offline installer, which Tauri then caches and embeds. This cost is paid
  only when building — never by end users installing RMD.
- `bundle.windows.minimumWebview2Version` is **intentionally left unset**. Setting it makes the
  installer check the installed runtime version and, if it is older, trigger Microsoft's **online**
  Edge updater — which would defeat offline installs. Leaving it unset keeps setup fully offline.
- The deprecated `nsis.minimumWebview2Version` is **not used** either. It has been superseded by
  `bundle.windows.minimumWebview2Version` (also unset) and would reintroduce the same online-update
  path.

## Windows `.exe` + `.md` handler (#30)
- `bundle.fileAssociations` registers `md` and `markdown` as "Markdown Document", role `Editor`,
  MIME type `text/markdown`.
- NSIS `installMode: currentUser` keeps the install per-user: no administrator prompt, and
  every association write goes to `HKCU\Software\Classes` (never `HKCR`).
- Setup saves the previous `.md`/`.markdown` defaults under
  `HKCU\Software\RamezHany\RMD\FileAssocBackup`. On uninstall, a default is restored only
  while it still points at `RMD.Markdown`; then the backup key, ProgId, Applications key,
  `RegisteredApplications` value and `OpenWithProgids` values are removed.
- The in-app **Set RMD as default for .md** switch is read from
  `%APPDATA%\com.ramezhany.rmd\settings.json` during setup: absent/`true` claims the default,
  explicit `false` leaves the current default alone. RMD appears in Open With / Default apps,
  but Windows Settings controls the final default: the hash-protected `UserChoice` value is
  never touched, so the user can change it back.
- A path in argv (what Explorer passes on double-click) is parsed by the same `parse_launch_args`
  function as `rmd file.md`. On a cold start the frontend reads that initial target from Rust
  and opens the file instead of the welcome screen.
- A second launch is intercepted by `tauri-plugin-single-instance`. The running instance stores
  the forwarded target in Rust state, restores/focuses the main window, and emits
  `rmd://open-launch-target` so the file opens in the existing window. Storing the target also
  covers the case where the event fires before the webview listener is attached.

## Close behaviour with "Run in background" (#45)
- The window close request is handled in the renderer (`onCloseRequested` in `src/App.tsx`).
  With `runInBackground: true` the final action hides the main window; the tray icon keeps
  `rmd.exe` alive and "Show RMD" / clicking the tray icon restores it. With the setting off
  the window is destroyed and the process exits.
- Unsaved changes are prompted first (Save / Don't save / Cancel) — see #55. The close guard is
  reset after each close so restoring from the tray and closing again works.
- Windows verification: enable "Run in the background", close the window with ✕, confirm the
  process remains in Task Manager, restore from the tray, and close again; then disable the
  setting and confirm ✕ exits the process.

## CLI / PATH registration (#258)
- The Windows installer is **NSIS** with `installMode: currentUser`: no administrator prompt,
  and with the default per-user install `$INSTDIR` is `%LOCALAPPDATA%\RMD`.
- In `POSTINSTALL` the installer appends `$INSTDIR` to `HKCU\Environment\Path` **only if that
  entry is not already there** (guarded with `StrStr`), so repairs and upgrades do not create
  duplicates. The value is written with `WriteRegExpandStr`, then a `WM_SETTINGCHANGE`
  broadcast (`SendMessageTimeoutW`) tells running processes to reload the environment.
- In `POSTUNINSTALL` the installer removes **exactly the `$INSTDIR` entry it added** (exact
  string matches only) and broadcasts `WM_SETTINGCHANGE` again. PATH entries belonging to
  other software are never touched.
- **Open a new terminal** after installing or upgrading: new shells inherit the updated PATH
  and `rmd file.md` resolves. Terminals that were already open keep their old environment —
  until you start a fresh one, use the full path, e.g. `%LOCALAPPDATA%\RMD\rmd.exe file.md`.

## Windows-only checks (manual; the build itself runs on CI)
1. `npm run tauri build` on Windows; confirm the NSIS output is
   `src-tauri/target/release/bundle/nsis/RMD_*_setup.exe`.
2. Run that installer as a standard user; confirm no admin/UAC elevation and a per-user install.
3. In Explorer, check the `.md` and `.markdown` type description is "Markdown Document" and
   RMD is offered in "Open with" (one RMD entry, no duplicate `Markdown` ProgId). After making
   RMD the default in Windows Settings, double-click a `.md` file and confirm it opens directly
   in the editor, not the welcome screen; with the in-app default switch off, confirm setup did
   not replace the previous default.
4. With RMD already running (including minimized or tray-only), double-click a second `.md` file;
   confirm no second window appears and the new file opens as a tab in the existing window.
5. Uninstall RMD and confirm its ProgId, backup key, Open With / Default apps entries and
   `OpenWithProgids` values are gone, and the previous default is restored when it still
   pointed at `RMD.Markdown`.

## SmartScreen / code signing (#75, #112)
The published NSIS installer is **not Authenticode-signed**. Windows Defender SmartScreen
therefore shows **Unknown publisher** until an owner-purchased certificate (for example Azure
Trusted Signing or an OV/EV code-signing cert) is wired into Tauri
(`certificateThumbprint` / timestamp server). **Do not buy a certificate in an agent loop** —
that stays an owner decision on #75. Users can continue with **More info → Run anyway**.

## Build / verification status
- Windows is built and guarded on CI: `.github/workflows/ci.yml` runs
  `npm run tauri build -- --ci` on `windows-latest` and checks the association config and
  installer hooks (no `WriteRegStr HKCR`). Tagged releases use
  `.github/workflows/release-windows.yml`, which builds the NSIS `*-setup.exe` from
  `src-tauri/target/release/bundle/nsis` and attaches it to the GitHub release.
- NSIS **cannot be compiled on Linux**, so the installer-hook changes here were reviewed but
  not run on this agent. The interactive steps above still need a manual pass on Windows
  (including a clean install, an upgrade, and an uninstall to check PATH dedupe/removal).
- Record measured installer/binary sizes in the GitHub Release notes.
