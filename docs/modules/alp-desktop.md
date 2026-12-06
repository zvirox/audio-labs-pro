# `alp-desktop`

## Purpose

Tauri v2 desktop binary (`audio-labs-pro`) hosting the React 19 Linear UI frontend, window lifecycle (`1280x800` frameless opaque window, `1024x640` minimum), IPC command handlers, and background AI/session event pump.

## Public API

- Tauri application binary `audio-labs-pro` (`crates/alp-desktop/src/main.rs`)
- Exposed Tauri commands (`commands.rs`), shared `AppState` (`state.rs`), and window display inspector (`display.rs`)

## Data flow

Initializes `AppState` backed by `alp-session`, disables native window decorations in favor of the custom 40 px React `TitleBar`, streams live `session_revision` / transport / AI approval events to the WebView, and dispatches user mutations cleanly to `alp-session`.

## Allowed dependencies

- `alp-session`, `alp-api`, `alp-core`, `alp-engine`, `alp-voice`, `alp-mcp`
- `tauri`, `tokio`, `serde`, `serde_json`, `tracing`
- `raw-window-handle`, `x11rb`

## Threading / real-time notes

All Tauri command handlers execute asynchronously or on managed command pools outside the `alp-engine` real-time audio callback thread.

## Error handling

Structured IPC errors serialize cleanly via `IpcError` rather than panicking across the FFI boundary. Zero `unsafe` code is permitted (`#![forbid(unsafe_code)]`).

## Testing

Unit tests across `display.rs`, `commands.rs`, and `state.rs` execute via `cargo test -p alp-desktop`.

## Content Security Policy

`crates/alp-desktop/tauri.conf.json` sets a strict CSP (was `null` until
2026-12-06): `default-src 'self'`, `object-src 'none'`, `frame-src 'none'`,
`base-uri 'self'`, and no remote origins.

- `connect-src 'self' ipc: http://ipc.localhost` keeps Tauri 2 IPC working
  (`ipc:` on Linux/macOS, `http://ipc.localhost` on Windows/WebView2).
- `font-src 'self'` covers the self-hosted `InterVariable.ttf`; `img-src 'self'
  data:` covers same-origin icons and data-URI images.
- **No `style-src 'unsafe-inline'`:** the production build emits no `<style>`
  tags and no inline `style=` attributes (`frontend/dist/index.html`), and
  React `style` props are applied through CSSOM, which `style-src` does not
  restrict. Add `'unsafe-inline'` only if a runtime-injected style element
  ever appears.
- **Scripts stay strict:** `frontend/index.html` keeps one inline theme
  bootstrap script (it must run before React mounts to avoid a light/dark
  flash), so `script-src` pins that exact script with
  `'sha256-9plph2/caVsnV7ODlg/EBoQOgQdhExIDRGcwsFZICT0='` instead of
  `'unsafe-inline'`. If the bootstrap text changes, recompute the hash with
  `sha256` of the bytes between `<script>` and `</script>` in
  `frontend/dist/index.html`.
- **Runtime verification status:** `cargo check` and `npm run build` pass;
  the CSP has **not** been verified inside a running WebKitGTK window in this
  repository's CI (no GUI session in CI). Launch the app once manually and
  check the WebKit console for CSP violations before relying on it.

## Known limits

Native frameless drag, minimize, maximize, and close actions are active inside the Tauri runtime and safely no-op in standalone Vite browser previews.
