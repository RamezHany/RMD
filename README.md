<p align="center">
  <img src="assets/banner.svg" width="100%" alt="RMD — Markdown, designed."/>
</p>

<p align="center">
  <a href="https://github.com/sponsors/RamezHany"><img src="https://img.shields.io/badge/Sponsor-My%20open%20source-%23EA4AAA?style=for-the-badge&logo=githubsponsors&logoColor=white" alt="GitHub Sponsors"/></a>
  <a href="https://github.com/RamezHany/RMD"><img src="https://img.shields.io/badge/Star-on%20GitHub-181717?style=for-the-badge&logo=github&logoColor=white" alt="Star on GitHub"/></a>
</p>

**A Markdown editor & viewer with taste — built for READMEs.**

RMD is a fast, lightweight Markdown editor and viewer for people who just want to *look* at a `.md` file — rendered properly, GitHub-faithful — and edit it when they need to, without opening a heavy editor or uploading it somewhere.

> ✅ **Latest release: [v0.2.6 beta](https://github.com/RamezHany/RMD/releases/tag/v0.2.6)** — security hardening, file-handling and Quick Look fixes, and cross-platform packaging and CI improvements. See [CHANGELOG.md](CHANGELOG.md).
>
> 🌐 **Website & docs: [ramezhany.github.io/RMD](https://ramezhany.github.io/RMD/)**
>
> 🤖 **Release note:** current releases ship **without the AI assistant**. The built-in offline model is on the roadmap (phases 3–4, issues #13–#15) — it will propose changes one section at a time, as a diff you accept or reject. It will never rewrite your whole file, and it runs 100% locally.

## Download

- **Windows:** download `RMD_0.2.6_x64-setup.exe` from the [v0.2.6 beta release](https://github.com/RamezHany/RMD/releases/tag/v0.2.6) (or grab the newest from [Releases](https://github.com/RamezHany/RMD/releases)). The installer registers RMD as a `.md` / `.markdown` handler and lists it in Default apps and Open With, so double-clicking a Markdown file opens it in RMD. Windows 10/11 already ship WebView2, so setup is normally offline: nothing is downloaded. On a machine without WebView2, the installer downloads it during setup (internet needed once); the installer itself stays a few MB. SmartScreen may still show Unknown publisher until code signing is purchased (#75).
- **Linux:** download `RMD_0.2.6_amd64.deb` or `RMD_0.2.6_amd64.AppImage` from the same [v0.2.6 beta release](https://github.com/RamezHany/RMD/releases/tag/v0.2.6). Install the `.deb` with `sudo dpkg -i …`, or `chmod +x` the AppImage and run it. See [docs/linux-packaging.md](docs/linux-packaging.md).
- **macOS:** build from source for now (see [Build](#build)).

## The story

AI made Markdown my daily reality — specs, docs, and notes all land as `.md` files. And I kept hitting the same small friction: I just wanted to *look* at a file. Not open a heavy editor. Not upload it to GitHub just to see it rendered.

I use Obsidian every day for my organized notes — but when I'm browsing files in Explorer and want a quick peek at one file, opening Obsidian breaks the flow.

There was a polished Windows app that did exactly this: fast, light, pixel-faithful. It wasn't free, and for a while I ran a cracked copy. Then I decided to stop using cracked software — entirely. I searched open source for something with the same power *and* the same ease, and found nothing.

So I'm building it myself.

## Features (shipped)

- **Four modes** — **Code** (CodeMirror 6), **Write** (rich text, TipTap), **Split** (edit + live preview), **Read** (clean reading view).
- **Quick Look** — press your Quick Look shortcut on a file in RMD's sidebar or editor, or run `rmd --quick-look file.md`: the rendered page opens instantly in a dedicated window. Large files are previewed in bounded chunks, with a hint when the view is partial.
- **GitHub-faithful preview** — what you see is what GitHub renders: tables, alerts, task lists, SVG badges and shields, relative images, syntax highlighting.
- **Made for opening files fast** — double-click a `.md` file when RMD is the registered default (Windows), run `rmd file.md`, or pass `--quick-look`. The Windows NSIS installer adds its install directory to your user PATH, so `rmd` works in new terminals (open a fresh one after installing). A second launch forwards the file into the already-running window (single instance).
- **Windows integration** — Default apps / Open With registration, taskbar jump list of recent documents, an Open Recent menu, Snap Layouts and complete file/version metadata.
- **Print and export** — Ctrl+P prints the rendered document or saves it as PDF; export standalone HTML with the active theme.
- **Autosave** with an external-change conflict banner — if the file changes on disk while you edit, RMD tells you instead of silently overwriting. Closing with unsaved edits asks first, and read-only save failures offer Save As.
- **Reading comforts** — table of contents, light/dark/System themes, collapsible sidebar, tab-size control, customizable keyboard shortcuts, in-editor find.
- **Local-only error reporting** — panics and WebView errors go to a local log; a friendly error screen can copy diagnostics. Nothing is sent anywhere.
- **Offline by default** — no accounts, no cloud, no telemetry. With update checks off (the default), the app makes **no runtime network calls**; the webview always enforces CSP `connect-src 'none'`. Your files never leave your machine. Local images render through a runtime allow-list: only folders you open as a workspace or document may be read, so a Markdown file cannot expose arbitrary files or reach UNC shares.
- **Fast and small** — a Rust core with a native webview; a 1 MB Markdown file opens and renders in under a second.

## Privacy and updates

RMD is **fully offline by default**. The only way it can use the network is the
**Check for updates automatically** switch in Settings → General, which starts
**off**. When you turn it on, the Rust core sends one unauthenticated `GET` to
`https://api.github.com/repos/RamezHany/RMD/releases/latest` at launch and every
6 hours. It sends no files, paths, tokens, telemetry, or user data — only the
ordinary metadata of an HTTPS request. The check runs outside the webview, so
`connect-src 'none'` stays in force. Turning the switch off restores zero app
network requests. Details and a verification checklist are in
[docs/network-policy.md](docs/network-policy.md).

## Stack

| Layer | Choice |
|---|---|
| App shell | Tauri 2 (Rust) |
| UI | TypeScript · React · CodeMirror 6 · TipTap |
| Rendering | pulldown-cmark + ammonia (sanitized HTML) |
| File watching | notify |
| AI model *(roadmap)* | llama.cpp · Qwen2.5-Coder-1.5B (GGUF, Q4) — LoRA fine-tuned on README design pairs |

## Roadmap

- [x] **Design — done:** the complete UI/UX in Figma — app screens, Quick Look, landing page and docs (see [Design](#design) below)
- [x] **Phase 0** — Tauri scaffold; open a file from the terminal: `rmd file.md`
- [x] **Phase 1** — Viewer: GitHub-style rendering, table of contents, light/dark themes
- [x] **Phase 2** — Editor: split live preview, autosave → **v0.1.0 (editor & viewer — no AI)**
- [x] **v0.2.x** — Windows installer + default `.md` handler (v0.2.0) · metadata, sidebar, Quick Look fixes, landing page & docs (v0.2.1) · QA-hardening, Windows integration, themes, print/export (v0.2.2) · Windows follow-up bugs + Linux packages (v0.2.3) · UX polish beta (v0.2.4) · editor-state and bidi fixes (v0.2.5)
- [ ] **Phase 3** — *(post-v0.1)* Local model: section-level suggestions with a diff view
- [ ] **Phase 4** — *(post-v0.1)* LoRA fine-tune + model evaluation

Full details: [docs/SPEC.md](docs/SPEC.md)

## Build

```bash
npm install
npm run tauri dev     # development
npm run tauri build   # production build
```

## Design

The full UI/UX is designed in Figma, in the RH brand (navy, silver, blue):

**[RMD — App UI Design (Figma)](https://www.figma.com/design/kWLJEE0qfOL4nXtrFwrmHD)**

- **App** — Welcome, the editor (Code · Write · Split · Read modes), the viewer, **Quick Look** (select a .md file and press Ctrl+Space, or run `rmd --quick-look file.md` — the rendered page opens instantly), first-run setup, and settings.
- **Web** — the landing page, and the documentation site design (the docs cover both the product and the project's code structure).

The current screens ship without the AI assistant, exactly as the release note above says.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Short version: open an issue first, branch per issue, Conventional Commits, and pull requests stay unmerged until reviewed.

## License

[Apache-2.0](LICENSE) © [Ramez Hany](https://ramez-hany.com) · [GitHub](https://github.com/RamezHany) · [LinkedIn](https://www.linkedin.com/in/rramez-hany)

