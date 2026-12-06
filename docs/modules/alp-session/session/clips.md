# `alp-session` / `session/clips`

## Purpose

Clip-level editing operations for `EditSession`: crossfades, dip, envelope reset, trim, split, duplicate, normalize, reverse/invert, gain and fades. Split out of `session/operations.rs` (2026-12-06); every method stays on `EditSession`, so the public API is unchanged.

## Public API

Extends `EditSession` with: `move_selected_clip_to_next_track`, `move_selected_clip_to_prev_track`, `crossfade_selected`, `dip_selection`, `reset_envelope`, `trim`, `split`, `split_clip_at`, `duplicate`, `normalize`, `toggle_reverse`, `toggle_invert`, `set_gain`, `set_fades`.

## Data flow

UI timeline/inspector calls these methods; each builds one or more `alp-core` commands, executes them on the command stack through `EditSession::after_change`, and only then updates selection, status and the revision counter.

## Allowed dependencies

`alp-core` commands (`CrossfadeClips`, `SplitClip`, `TrimClip`, `NormalizeClip`, `SetClipFades`, …), `crate::session` internals (`NORMALIZE_TARGET`). No new crate dependency.

## Threading / real-time notes

UI-thread only; no audio decoding here.

## Error handling

Validation failures return `false`/no-op and leave the last status message describing the rejection; the undo stack is never left half-applied.

## Testing

Covered by the transferred `session::tests` suite (`cargo test -p alp-session`), unchanged by the split.

## Known limits

- `split_clip_at` takes a string clip id because the UI passes ids as text.
- Envelope editing uses one envelope-point edit per call; no multi-point batching.