# Changelog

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
