# Changelog

## v0.2.7 — 2026-12-13

Compact Windows installer beta: the small bootstrapper replaces the embedded offline WebView2 runtime, and Linux packages are published with the release again.

### Added
- Linux `.deb` and `.AppImage` are attached to the v0.2.7 release again; the publish job flattens the artifact subfolders before generating checksums and fails if any of the three expected assets is missing (#303)
- A manual `workflow_dispatch` release path can fetch the Windows installer from the existing release and publish a complete set of assets (#303)

### Changed
- Windows 10/11 already ship WebView2, so the NSIS installer now uses the small `embedBootstrapper` instead of embedding the full offline runtime. The installer is back to a few MB; on a machine without WebView2 the bootstrapper downloads it during setup (internet needed once) (#178)
- CI verifies that the installer is built with `embedBootstrapper` and is no larger than 30 MB so the offline runtime cannot be embedded again (#178)
- Release notes and docs describe the compact installer and the one-time WebView2 download (#178)

### Fixed
- Linux release assets are no longer missed by `SHA256SUMS`: the publish job collects `.deb` and `.AppImage` from the artifact's `deb/` and `appimage/` subfolders (#303)

### Security
- No new security changes in this beta; the app remains offline by default with no runtime network calls and no AI features.

### Guarantees
- No AI features, no runtime network calls, no design changes beyond the issues listed above
- GitHub releases stay marked as beta prereleases
- Code signing / SmartScreen Unknown publisher remains an owner decision (#75)

## v0.2.6 — 2026-12-13

Beta hardening release: security, file handling, Quick Look, OS integration, packaging and CI.

### Added
- Opt-in automatic update checks, off by default; the app stays fully offline with the default settings (#162)
- Machine-readable identity, FAQ JSON-LD and AI-crawler policy, plus complete Pages head metadata, social cards and crawl files (#261, #262)
- Vitest and node:test suites and ESLint in CI, including the round-trip guard (#150, #163, #260)
- GPG-signed Linux release checksums (SHA256SUMS) and a single publish job for all release assets (#248)
- Dedicated `release-linux.yml` workflow alongside the Windows release job (#251)

### Changed
- WebView2 runtime embedded in the Windows NSIS installer so setup needs no internet (#178)
- Published product copy refreshed to current facts and screenshots regenerated (#249)
- Windows release publishing consolidated into one job per tag, and Linux packaging CI hardened with desktop-entry assertions and a headless AppImage smoke test (#248, #251)
- Dependency advisories resolved (serde_json 1.0.157), lockfiles refreshed and an advisory check added to CI (#263)
- Changelog asset ids deduplicated and unused SVG assets removed (#264)
- Rust and frontend modules split for maintainability (#160, #261, #262)

### Fixed
- Browser preview no longer hangs on fenced code blocks with info strings or four-backtick fences (#168)
- Closing the app with "Run in background" off now exits the process (#167)
- Undo after tab switches and watcher reloads no longer corrupts edits; partial watcher failures no longer stop file watching (#246)
- Quick Look launch chain: tray action no longer deadlocks, failed launches show an actionable error, and `--quick-look` works after the file path (#253)
- Quick Look reads large files in bounded chunks, traps focus, uses native path separators, reads from disk on fallback and shows platform-correct hints (#254)
- Windows `.md` association restores the prior handler on uninstall and leaves a single ProgId; NSIS PATH registration is guarded and removable (#247, #258)
- Linux `.md` association writes one consistent desktop entry, honours `XDG_DATA_HOME`, sets both MIME defaults and can be disabled (#250)
- Recent-document registration no longer flashes a PowerShell console on Windows (#198)
- Error log lines are capped and rotated atomically; effective write access is probed so ACL-protected files show a read-only badge (#204, #205)
- Conflict "Close tab" no longer asks twice and all external links follow one confirmation policy (#207)
- Shortcuts no longer record unwanted actions and render live labels; keyboard access, bidi isolation, preview contrast and fallback link escaping corrected (#252, #255, #256, #259)
- Editor render state, Write-mode outline navigation and incremental code-block highlighting corrected (#257, #171)
- Pages deploys retry transient failures and report failures on the commit (#260)

### Security
- Asset protocol scope replaced with runtime-registered roots; absolute paths, `..` escapes and UNC paths outside those roots are rejected (#166)
- All file commands now canonicalize paths and reject escapes from the workspace and opened documents (#173)
- Atomic saves use randomized temp files and `create_new` so pre-planted symlinks cannot redirect writes, and preserve file permissions (#245)
- Remote images remain blocked and single-letter drive paths stay valid through the sanitizer (#151)

### Guarantees
- No AI features, no runtime network calls, no design changes beyond the issues listed above
- GitHub releases stay marked as beta prereleases
- Code signing / SmartScreen Unknown publisher remains an owner decision (#75)

## v0.2.5 — 2026-12-05

Beta follow-up: toolbar cleanup, editor-state fixes and mixed-direction text.

### Changed
- Quick Look eye icon removed from the title bar; Ctrl+Space still opens Quick Look (#141)
- Sidebar toggle moved into the sidebar header in place of the X (#142)

### Fixed
- Live preview now re-renders as you type; Read mode shows current unsaved text (#143)
- Ctrl+S saves the active document and opens Save As for untitled files (#144)
- Mode switching after typing in Write mode keeps content and applies immediately (#145)
- Mixed Arabic/English text uses per-block direction in Quick Look and previews (#146)
- Windows CI image-path test unblocked by keeping local drive paths through the sanitizer (#147)

### Guarantees
- No AI features, no runtime network calls, no design changes beyond the issues listed above
- GitHub releases stay marked as beta prereleases
- Code signing / SmartScreen Unknown publisher remains an owner decision (#75)

## v0.2.4 — 2026-12-04

Beta follow-up after v0.2.3: five small Windows UX fixes.

### Added
- Loading indicator while file content is opening (#125)
- Edge arrow to reopen the sidebar when it is closed (#126)

### Changed
- Snap Layouts flyout dismisses when the pointer leaves the maximize control (#127)

### Fixed
- Title-bar Quick Look icon is clickable again (#128)
- Closing Quick Look no longer leaves the main window looking crashed (#129)

### Guarantees
- No AI features, no runtime network calls, no design changes beyond the issues listed above
- GitHub releases stay marked as beta prereleases
- Code signing / SmartScreen Unknown publisher remains an owner decision (#75)

## v0.2.3 — 2026-12-04

Windows QA follow-up plus the first published Linux install packages.

### Added
- Linux release packages: `.deb` and AppImage attached beside the Windows NSIS installer (#119)
- Explicit sidebar close (X) control, with clearer open/close title-bar labeling (#117)

### Changed
- Quick Look default shortcut is now Ctrl+Space; plain Space migrates off the old default (#118)
- About screen shows the logo mark and version pill only — no repeated RMD heading (#115)
- Welcome pills drop programming jargon (stack names / WYSIWYG) (#113)
- README and release docs cover Windows and Linux download assets

### Fixed
- About GitHub / Documentation / Report links open in the system browser (`opener:allow-default-urls`) (#116)
- Read ↔ Split and tab switches no longer remount CodeMirror and the preview on every click (#114)
- Autosave writes the latest dirty content, skips read-only tabs, and flushes on blur / hide (#39)

### Guarantees
- No AI features, no runtime network calls, no design changes beyond the issues listed above
- Code signing / SmartScreen Unknown publisher remains an owner decision (#75, #112) — no certificate purchased in this release

## v0.2.2 — 2026-12-03

QA-hardening release: all 31 issues from the Grok Build QA report on v0.2.0 are fixed, plus the release-process work in #99.

### Added
- Windows file association with `RMD.Markdown` ProgId, friendly icon, SupportedTypes and a RegisteredApplications capability for Default apps / Open With (#69)
- Taskbar jump-list recent documents and a File-style Open Recent menu (#72)
- System theme option that follows the Windows light/dark setting live (#73)
- Local error log at `%APPDATA%\RMD\logs\rmd-error.log`, friendly error screen and Copy diagnostics (#74)
- Print / Save as PDF (Ctrl+P) and standalone HTML export using the active theme (#76)
- Snap Layouts flyout for the frameless title bar and a tab-size editor setting (#70)
- Complete standard VersionInfo fields on `rmd.exe` and `uninstall.exe` (#71)
- Generated changelog page on the docs site plus a required changelog/README release checklist (#99)

### Changed
- Tables default to start alignment and honour centred columns in Read and Split previews (#64, #65)
- Folder tree walks beyond three levels and tab strips scroll to reveal the active tab (#66, #60)
- Caption buttons expose accessible names and states; Arabic filenames and bidi meta lines are isolated (#67, #68)
- Title-bar badge, About, footer and status bar all show the installed version; the fake update check is gone (#41, #63)
- CHANGELOG backfilled with the missing v0.2.1 entry (#99)

### Fixed
- Space types a space instead of opening Quick Look (#37)
- Closing the window asks before discarding unsaved changes (#55), and read-only save failures are reported with a Save As option (#56)
- Arabic content renders with correct direction in Read mode (#38)
- FILES panel shows the real workspace folder (#40); closing hides to tray when Run in background is enabled (#45)
- Relative local images render on Windows (#54); large files open without a sample flash, typing lag or memory blow-up (#57)
- No false "removed or renamed on disk" banner after RMD's own save, and conflicts stay with their tab (#58)
- Split preview follows editor scroll (#59); shortcut recordings use physical keys on Arabic layouts (#61)
- Clicked links open in the system browser only after explicit confirmation; no unexplained HTTPS calls (#62)
- Write mode keeps code highlighting and task items on one line (#42), only says "edited" for real unsaved changes (#43), and preserves soft line breaks on save (#53)
- Reading progress reaches 100% on short documents (#44); the window fits inside the monitor work area (#46)

### Guarantees
- No AI features, no runtime network calls, no design changes beyond the issues listed above

## v0.2.1 — 2026-12-03

Polish release after the first Windows installer.

### Added
- Collapsible sidebar with `Ctrl+B` and persisted open/closed state
- Product landing page and documentation site on GitHub Pages
- Complete NSIS/binary metadata: publisher, copyright, descriptions, category, icons and start menu folder

### Changed
- Removed the `rmd` wordmark next to the logo in the title bar; the logo mark stands alone
- Documentation updated to describe the shipped v0.2.1 behaviour

### Fixed
- Quick Look opened a blank white panel and blocked the app
- Write mode rendered two file trees
- User-facing version strings no longer disagree with the installed build

### Guarantees
- No AI features, no runtime network calls, no design changes beyond these fixes

## v0.2.0 — 2026-12-03

Windows installer release for issue #30.

### Added
- Explicit Windows NSIS build target and `RMD_0.2.0_*_setup.exe` release asset
- Per-user `.md` / `.markdown` file-association registration in the installer
- Open-on-launch from argv (same CLI path as `rmd file.md`), including a first-run cold start
- Single-instance forwarding of a second file launch into the running window
- Windows release workflow that builds and attaches the installer

### Guarantees
- No AI features, no runtime network calls, no design changes

## v0.1.0 — 2026-12-03

First public editor & viewer release (no AI).

### Added
- Tauri 2 desktop shell with React + CodeMirror 6 + TipTap Write mode
- Native open/save/folder flows, CLI launch (`rmd file.md`, `--quick-look`)
- GitHub-faithful Markdown rendering (tables, alerts, task lists, syntect highlighting, relative images)
- Settings persistence + first-run Setup
- Autosave and external file-change conflict banner
- Customizable keyboard shortcuts and in-editor find
- Dedicated Quick Look window, tray icon, OS autostart / `.md` association hooks
- Cross-platform CI workflow

### Guarantees
- Zero AI features in v0.1
- Runtime CSP `connect-src 'none'` (no outbound network from the app webview)
- 1 MB Markdown open+render under 1 second (`cargo test --release --test perf_1mb`)
