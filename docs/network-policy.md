# Network policy

RMD is **offline by default**. It sends no telemetry, analytics, document
content, or usage data. The webview content security policy always sets
`connect-src 'none'`, and there is no `fetch`, `XMLHttpRequest`, or WebSocket
call in `src/`.

## Automatic update checks (opt-in)

**Settings → General → "Check for updates automatically"** controls the only
network request RMD can ever make. It is **off by default**, so new and
existing installations remain fully offline until the user turns it on. The
setting is persisted in `settings.json` in the RMD configuration folder and is
restored on restart.

When the toggle is **on**:

- RMD checks for a newer release at launch and every 6 hours after that.
- The request is an unauthenticated `GET` to
  `https://api.github.com/repos/RamezHany/RMD/releases/latest`, with
  `Accept: application/vnd.github+json` and `User-Agent: RMD/<version>`.
- No account, token, document text, file path, telemetry identifier, or other
  user data is sent. As with any HTTPS request, GitHub can see ordinary
  connection metadata such as the machine's public IP address.
- The check runs in the Rust core (`src-tauri/src/updates.rs`), not in the
  webview, so the CSP stays `connect-src 'none'`. Draft releases are ignored;
  prereleases count, because RMD's published releases are beta prereleases.
  A release is only reported when its version is newer than the installed one.
- If a newer release exists, Settings and About show the version and a
  **View release** button. Clicking it hands a validated
  `https://github.com/RamezHany/RMD/releases/...` URL to the system browser;
  that is an explicit user action, not an application request.
- **Check now** in Settings performs the same single request on demand.

When the toggle is **off**:

- No check is scheduled and **Check now** is disabled. No code path in RMD
  opens a socket: the Rust command re-reads the persisted setting and returns
  before an HTTP client is even created, so bypassing the UI cannot trigger a
  request.
- RMD is fully offline for opening, editing, rendering, saving, printing, and
  Quick Look.

## Links in documents (#62)

A click on an `http:` or `https:` link in a preview is an explicit user action. RMD
asks for confirmation and then uses the Tauri `opener` plugin to hand the URL to the
system browser. That browser connection is outside the RMD process and happens only
after the user confirms. In-page `#anchor` links scroll the preview.

## Images in documents (#151)

Remote images are **blocked by default**; there is no setting to enable them. Both
preview paths use the same policy: the Rust renderer (`resolve_image_src` in
`src-tauri/src/markdown.rs`) and the browser fallback (`sanitizeImageSrc` in
`src/lib/bridge.ts`) only allow local relative/absolute paths and inline
`data:image/` payloads (plus Tauri's local `asset:`/`blob:` protocols in the Rust
path). `http:`, `https:`, protocol-relative `//`, `javascript:`, `file:`, `ftp:`
and other remote or executable schemes are replaced with the local badge `[alt]`
instead of an `<img>` tag. This prevents tracking pixels and keeps
the preview completely offline under CSP `connect-src 'none'`. Relative images
still resolve against the document's directory.

The Tauri `assetProtocol` scope starts **empty** in `tauri.conf.json`. Directories
are registered at runtime when a workspace or document is opened, and the Rust
renderer resolves every local image against that allow-list. Absolute paths outside
those roots, `..` escapes that leave them, and UNC paths (`\\host\share\...`) are
rejected and rendered as the local badge instead of becoming `asset:` URLs. Write
mode validates local images through the same allow-list before converting them.

## Native webview platform traffic

RMD itself opens no sockets other than the opt-in GitHub update check. The native
webview runtime may make its own platform connections, independent of RMD's update
toggle and code:

- **Windows (WebView2 / Edge Chromium):** QA observed two established HTTPS
  connections to `40.101.113.79:443` (a Microsoft address range) from
  `msedgewebview2.exe`. Source inspection found no RMD code path that opens these
  sockets. They are WebView2 component-update, Safe Browsing/SmartScreen or runtime
  connections, not application traffic.
- **Linux (WebKitGTK):** the same guarantee applies — RMD makes no application
  network calls besides the update check. WebKitGTK may perform platform-level
  work (for example, GStreamer or certificate-related lookups) through system
  libraries; RMD does not request or configure it.

RMD never needs network access to open, edit, render, or save local Markdown files.
To block platform traffic at machine level, use your OS firewall controls for the
`msedgewebview2.exe` process on Windows, or for the RMD process / WebKitGTK
libraries on Linux.

## Local error log

Panics and webview errors are written only to a local file; nothing is uploaded.
The active path is shown in the **Local diagnostics** section of the error screen:

- **Windows:** `%APPDATA%\com.ramezhany.rmd\logs\rmd-error.log` (the Tauri bundle
  identifier, not `%APPDATA%\RMD`).
- **Linux:** `$XDG_CONFIG_HOME/com.ramezhany.rmd/logs/rmd-error.log`, or
  `~/.config/com.ramezhany.rmd/logs/rmd-error.log` when `XDG_CONFIG_HOME` is unset.
- **Fallback:** if the configuration directory cannot be resolved (including on
  other platforms), the log is written to the system temporary directory as
  `rmd-error-fallback/logs/rmd-error.log`; the diagnostics output reports the
  active path so you can tell which location is in use.

`get_diagnostics()` reads the tail of that file back to the local frontend only.

## Verification checklist (Windows)

1. With the toggle **off** (the default), run RMD for a few minutes with files open.
   No connection to `api.github.com` originates from the RMD process, and
   **Check now** is disabled.
2. Turn the toggle **on**. One request to `api.github.com` happens at that moment
   (and at the next launch); no further requests occur for 6 hours.
3. In Read mode, click an `https://` link: a confirmation appears; cancelling does
   nothing, confirming opens the system browser.
4. Turn the toggle **off** again while a check might be in flight: no update result
   is shown afterwards and no further requests are made.
5. Restart RMD and confirm the toggle kept its state.
6. Trigger a local error and copy diagnostics from the error screen; confirm the
   displayed log path matches `%APPDATA%\com.ramezhany.rmd\logs\rmd-error.log`.

## Verification checklist (Linux)

1. With the toggle **off** (the default), run RMD for a few minutes with files open.
   No connection to `api.github.com` originates from the RMD process, and
   **Check now** is disabled.
2. Turn the toggle **on** and confirm exactly one request to `api.github.com`, with
   no further requests for 6 hours.
3. In Read mode, click an `https://` link: a confirmation appears; cancelling does
   nothing, confirming opens the system browser through `xdg-open`.
4. Turn the toggle **off** again; no update result is shown and no requests follow.
5. Restart RMD and confirm the toggle kept its state.
6. Trigger a local error and copy diagnostics from the error screen; confirm the
   displayed log path matches the XDG path (or the `/tmp` fallback) documented above.
