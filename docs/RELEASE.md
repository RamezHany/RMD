# RMD release checklist

A release is not complete until every item below is done. The release workflow refuses to build a tag whose version has no CHANGELOG entry.

1. **CHANGELOG.md** — add an entry for the new version with the `Added`, `Changed`, `Fixed` and `Guarantees` sections used by the earlier entries. Include every user-visible change in that release.
2. **README.md** — update the latest-release line, download filenames and links (Windows `.exe` plus Linux `.deb` / `.AppImage`), the shipped feature list, and the roadmap checkboxes so they describe what actually shipped. Do not rewrite unrelated sections.
3. **GitHub Pages changelog** — run `node scripts/generate-changelog.mjs` from the repository root and commit the generated `docs/changelog/index.html`. The Pages workflow regenerates it from `CHANGELOG.md` on every push to `main`, so the site cannot drift from the repository.
4. **Gates** — `npm run build`, `npx tsc --noEmit` and `cargo check` must pass.
5. **Version** — bump `tauri.conf.json`, `Cargo.toml` and `package.json` together; commit and merge to `main`.
6. **Release** — push the `vX.Y.Z` tag (or dispatch `release-windows.yml` and `release-linux.yml` with that tag). The Windows workflow builds the NSIS installer and the Linux workflow builds the `.deb` + AppImage; both attach their assets to the same GitHub release.
7. **Verify** — open the release page and confirm the `.exe`, `.deb`, and `.AppImage` assets are listed with nonzero size.

Guarantees to restate in every changelog entry: no AI features, no runtime network calls, and no design changes outside the release scope.

Code signing / SmartScreen remains an owner decision (#75). Releases may still show Unknown publisher until a certificate is purchased.
