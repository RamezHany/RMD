# Network policy

RMD is an offline editor. The application makes **no runtime network calls**: no
telemetry, analytics, update polling, or API requests. There is no `fetch`,
`XMLHttpRequest`, WebSocket, or HTTP client in `src/` or `src-tauri/src/`.
The WebView content security policy also sets `connect-src 'none'`.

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

## WebView2 HTTPS connections observed during QA

The QA report saw two established HTTPS connections from the Edge WebView2 process
to `40.101.113.79:443` (a Microsoft address range). Source inspection found no code
path in RMD that opens a socket, so these are WebView2/Chromium platform connections
(component updates, Safe Browsing/SmartScreen reputation, or runtime telemetry), not
application traffic. WebView2 ships as a separately installed Microsoft runtime and
manages those checks itself; the RMD build does not enable any telemetry or API calls.

Owners who want to block such platform traffic at the machine level can use standard
Windows network controls for the WebView2 runtime / `msedgewebview2.exe`. RMD itself
never needs network access to open, edit, render, or save local Markdown files.

## Verification checklist (Windows)

1. In Read mode, click an `https://` link: a confirmation appears; cancelling does
   nothing, confirming opens the system browser.
2. With RMD idle and no link clicked, review WebView2 connections in Resource Monitor.
   Any connections belong to WebView2/Edge platform services, not RMD code.
3. Confirm no network requests originate from the RMD process itself.
