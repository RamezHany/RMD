# Dependency advisories

This document records the Rust advisory findings that are deliberately **accepted**, rather than fixed, and the one advisory that was fixed by upgrading a direct dependency. It is the owner/risk-acceptance record referenced by the advisory gate in [`.github/workflows/ci.yml`](../.github/workflows/ci.yml).

**Owner:** Ramez Hany (Syncode) — `ramzh06@gmail.com`.
**Policy:** actionability is triaged at every dependency refresh. An advisory with a patched version reachable through a direct dependency is fixed; informational `unmaintained` notices on transitive-only crates are recorded here and ignored in CI until a review trigger below fires.

## Fixed advisory

| Advisory | Crate | Version before → after | How it was fixed |
| --- | --- | --- | --- |
| RUSTSEC-2026-0649, RUSTSEC-2026-0650, RUSTSEC-2026-0659 | `serde_json` | 1.0.154 → 1.0.157 | Direct dependency pinned to `serde_json = "1.0.157"` in `src-tauri/Cargo.toml`; `Cargo.lock` refreshed with `cargo update -p serde_json --precise 1.0.157`. 1.0.156 fixes RUSTSEC-2026-0659; 1.0.157 fixes RUSTSEC-2026-0649 and RUSTSEC-2026-0650. |

## Accepted advisories (informational, transitive-only)

| Advisory ID | Crate | Version | Reverse-dependency path | Reason for acceptance | Upstream replacement | Review trigger |
| --- | --- | --- | --- | --- | --- | --- |
| RUSTSEC-2025-0141 | `bincode` | 1.3.3 | `rmd` → `syntect` → `bincode` | Informational `unmaintained` notice. The bincode team considers 1.3.3 complete and permanently ceased development. Reached only through syntect's internal serialization; no patched 1.x release exists. | `wincode`, `postcard`, `bitcode`, or `rkyv` — requires a syntect upstream change. | syntect releases a version using a maintained codec, or RMD stops using syntect. |
| RUSTSEC-2026-0543 | `chrono` | 0.4.45 | `rmd` → `tauri` / `tauri-utils` → `serde_with` → `chrono` (lockfile entry; no longer in the resolved target tree on current Tauri 2.x) | Informational `unmaintained` notice affecting all versions. Transitive-only and currently lockfile-resident; no patched release exists. | `jiff` or `time` — requires a Tauri upstream change. | Tauri migrates off `chrono`, or `chrono` gains a maintained fork/adoption that RMD can select. |
| RUSTSEC-2024-0320 | `yaml-rust` | 0.4.5 | `rmd` → `syntect` → `yaml-rust` | Informational `unmaintained` notice; maintainer unreachable. Used only for syntect's theme/syntax YAML loading, with no RMD-controlled YAML parsing of untrusted input. | `yaml-rust2` (maintained fork) — requires a syntect upstream change. | syntect switches to `yaml-rust2`, or RMD parses YAML itself. |
| RUSTSEC-2026-0371 | `zbus_names` | 4.3.5 | `rmd` → `tauri-plugin-opener` / `tauri-plugin-single-instance` → `zbus` 5 → `zbus_names` | Informational `unmaintained` notice. Reached only on Linux through Tauri plugins' D-Bus integration; no patched standalone release exists. | Merged into `zbus` 6 `names` module — requires a Tauri plugin upstream bump to zbus 6. | Tauri plugins upgrade to zbus 6, or RMD replaces those plugins. |
| RUSTSEC-2026-0370 | `zvariant` | 5.15.1 | `rmd` → `tauri-plugin-opener` / `tauri-plugin-single-instance` → `zbus` 5 → `zvariant` (also via `zbus_names`) | Informational `unmaintained` notice. Transitive-only D-Bus wire format crate; no patched standalone release exists. | Merged into `zbus` 6 `wire` module — requires a Tauri plugin upstream bump to zbus 6. | Tauri plugins upgrade to zbus 6, or RMD replaces those plugins. |
| RUSTSEC-2026-0372 | `zvariant_derive` | 5.15.1 | `rmd` → `tauri-plugin-opener` / `tauri-plugin-single-instance` → `zbus` 5 → `zvariant` → `zvariant_derive` | Informational `unmaintained` notice. Proc-macro dependency of `zvariant`; no patched standalone release exists. | Derive macros provided by `zbus` 6 — requires a Tauri plugin upstream bump to zbus 6. | Tauri plugins upgrade to zbus 6, or RMD replaces those plugins. |

## Risk statement

None of the accepted advisories has a patched release or a practical in-repo fix: every one lives behind a direct dependency (`syntect`, `tauri`, or the Tauri plugins) and would require a breaking upstream migration. They are `informational = "unmaintained"` notices, not exploitable vulnerabilities with a known fix in the version RMD ships. We accept the risk of continued use of these pinned transitive versions, and re-evaluate at each weekly dependency refresh or when any review trigger above is met. The CI advisory gate ignores **only** these six IDs; all other advisories fail the build.

The ignore list is maintained in one place: the `ignore:` entry of the `advisory-check` job in CI. If an advisory is resolved upstream, remove its ID from that list and delete its row from the table above in the same change.
