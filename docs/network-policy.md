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

## WebView2 HTTPS connections observed during QA

The QA report saw two established HTTPS connections from the Edge WebView2 process
to `40.101.113.79:443` (a Microsoft address range). Source inspection found no code
path in RMD that opens a socket for these: they are WebView2/Chromium platform
connections (component updates, Safe Browsing/SmartScreen reputation, or runtime
telemetry), not application traffic. They are independent of the update-check
toggle. WebView2 ships as a separately installed Microsoft runtime and manages
those checks itself; the RMD build does not enable any telemetry or API calls.

Owners who want to block such platform traffic at the machine level can use standard
Windows network controls for the WebView2 runtime / `msedgewebview2.exe`. RMD itself
never needs network access to open, edit, render, or save local Markdown files.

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

