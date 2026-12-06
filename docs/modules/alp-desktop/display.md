# `alp-desktop::display`

## Purpose

Window display inspection for the Tauri 2 desktop shell. The shell ships a strictly solid, opaque Linear-style surface (`transparent: false`, zero compositor blur); this module only reports which windowing session and display handles the native window received. It replaces the former `glass` module, deleted on 2026-12-06 together with its `GlassMode` blur/tint selection and `#[allow(dead_code)]` persistence helpers.

## Public API

- `DisplayReport { session, desktop, handle, detail }` — serializable inspection DTO.
- `DisplayReport::pending()` — safe pre-window fallback.
- `DisplayReport::badge()` — always `"Surface: opaque solid"`.
- `probe(window)` — inspect a `HasWindowHandle + HasDisplayHandle` window; never requests blur.
- Command surface: `get_display_report` (renamed from `get_glass_report`).

## Data flow

1. `alp-desktop/src/main.rs` runs `probe` once after the window is created and stores the report in `AppState::display`.
2. The React frontend calls `getDisplayReport()` (`frontend/src/ipc/client.ts`) and renders `desktop`, `session` and `detail` in Preferences ("Window & Surface").
3. `resolve`/`should_attempt_x11_blur` and all tint/blur selection helpers were deleted with the glass system.

## Allowed dependencies

`raw-window-handle` (safe handle inspection only), `serde`, `std::env`, `std::fmt`. No X11 protocol calls; zero `unsafe` (enforced by `scripts/check-deps.sh`).

## Threading / real-time notes

Pure inspection run once on the UI thread during window setup. No audio-thread involvement.

## Error handling

`probe` degrades to `"unknown"`/`"unsupported"` strings instead of failing; the report always describes an opaque surface.

## Testing

`cargo test -p alp-desktop` covers `DisplayReport::pending` and the `Display` rendering. There is no blur path left to test.

## Known limits

- Wayland/X11 blur and the tint fallback no longer exist; ADRs 0003/0012 glass invariants do not apply (superseded by ADR 0030).
- `DisplayReport` cannot observe compositor effects; it only reports the session and handle kinds.