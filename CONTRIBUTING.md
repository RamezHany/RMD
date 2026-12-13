# Contributing to RMD

Thanks for your interest. RMD ships as a **v0.2.7 beta** for Windows and Linux. Contributions to the editor, preview, docs and packaging are welcome.

## How work flows here

1. **Issues first.** Open an issue describing the problem or idea before writing code.
2. **One branch per issue** (`fix/...`, `feat/...`, `docs/...`). Never commit directly to `main`.
3. **Conventional Commits** — `fix: ...`, `feat: ...`, `docs: ...`, `chore: ...`.
4. **Pull requests with evidence.** Link the issue (`Closes #N`) and show how you verified the change.
5. **Pull requests stay open until reviewed** by the maintainer; never force-push after a review starts.

## Development setup

- Rust (stable) — https://rustup.rs
- Node.js 20+
- Tauri 2 prerequisites for your OS — https://tauri.app/start/prerequisites/

```bash
git clone https://github.com/RamezHany/RMD.git
cd RMD
npm ci
npm run tauri dev
```

## Checks before opening a pull request

CI runs these on Linux, Windows and macOS (see `.github/workflows/ci.yml`):

```bash
npm run lint
npx tsc --noEmit
npm test
npm run build
cd src-tauri && cargo test
```

A Tauri release build (`npm run tauri build -- --ci`) is also checked in CI.

## Ground rules

- RMD is **offline by default**. Contributions must not add runtime network calls; the webview keeps `connect-src 'none'`. Optional update checks are the only exception.
- Current releases ship **no AI features**. The offline assistant is roadmap-only (issues #13–#15); no model weights (`*.gguf`) are committed.
- Performance is a feature: opening a 1 MB Markdown file must stay under one second.
- Keep the Sponsor/Star buttons and `.github/FUNDING.yml` intact on the README and Pages site.
