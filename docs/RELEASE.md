# RMD release checklist

A release is not complete until every item below is done. The release workflow refuses to build a tag whose version has no CHANGELOG entry.

1. **CHANGELOG.md** — add an entry for the new version with the `Added`, `Changed`, `Fixed` and `Guarantees` sections used by the earlier entries. Include every user-visible change in that release.
2. **README.md** — update the latest-release line, download filenames and links (Windows `.exe` plus Linux `.deb` / `.AppImage`), the shipped feature list, and the roadmap checkboxes so they describe what actually shipped. Do not rewrite unrelated sections.
3. **GitHub Pages changelog** — run `node scripts/generate-changelog.mjs` from the repository root and commit the generated `docs/changelog/index.html`. The Pages workflow regenerates it from `CHANGELOG.md` on every push to `main`, so the site cannot drift from the repository.
4. **Gates** — `npm run build`, `npx tsc --noEmit` and `cargo check` must pass.
5. **Version** — bump `tauri.conf.json`, `Cargo.toml` and `package.json` together; commit and merge to `main`.
6. **Release** — push the `vX.Y.Z` tag (or dispatch `release-windows.yml` with that tag). `release-windows.yml` builds the NSIS installer and **uploads it as an artifact only**; its completion then runs `release-linux.yml`, whose `linux-installer` job builds the `.deb` + AppImage. A **single `publish` job** downloads both artifacts, creates `SHA256SUMS`, optionally signs it, and attaches **every asset in one release creation** so the release notes and asset list cannot be written twice. Exactly one GitHub release is created per tag.
7. **Verify** — open the release page and confirm these assets are listed with nonzero size:

   - the Windows NSIS `*-setup.exe`
   - `RMD_<version>_amd64.deb` and `RMD_<version>_amd64.AppImage`
   - `SHA256SUMS` (always published)
   - `SHA256SUMS.sig` and `RMD-release-public-key.asc` (published only when signing is configured)

   In the `Publish release once` job summary, record the GPG fingerprint and compare it with the fingerprint printed by `gpg --verify` on your machine (see [Linux packaging notes](linux-packaging.md)). If the `GPG_PRIVATE_KEY` / `GPG_PASSPHRASE` secrets are not configured, the job emits a warning and publishes the checksums unsigned; the release still succeeds.

Guarantees to restate in every changelog entry: no AI features, no runtime network calls, and no design changes outside the release scope.

Code signing / SmartScreen remains an owner decision (#75). Releases may still show Unknown publisher until a certificate is purchased. GPG signing of release checksums is independent of Windows code signing: configure the `GPG_PRIVATE_KEY` (the full ASCII-armored private key, including the `BEGIN`/`END` lines) and `GPG_PASSPHRASE` repository secrets to enable the detached ASCII-armored signature. If the key has no passphrase, set `GPG_PASSPHRASE` to an empty value.
