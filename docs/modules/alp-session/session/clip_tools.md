# `alp-session` / `session/clip_tools`

## Purpose

Per-clip and per-track editing tools addressed by identifier: move, trim, fades, envelopes, pan envelopes, slip, track view mode and spectral selection, plus the per-clip spectrogram computation used by the inspector. Split out of `session/operations.rs` (2026-12-06).

## Public API

Extends `EditSession` with: `move_clip_by_id`, `trim_clip_by_id`, `set_clip_fades_by_id`, `set_clip_envelope_by_id`, `set_track_view_mode_by_id`, `set_spectral_selection_by_id`, `set_clip_pan_envelope_by_id`, `slip_clip_by_id`, `compute_clip_spectrogram_by_id`.

## Data flow

1. Resolve the clip/track by id string through `short_id` prefixes and the live project.
2. Build the matching `alp-core` command (`MoveClip`, `TrimClip`, `SetClipFades`, `SetClipEnvelope`).
3. Execute through the command stack; view-mode and spectral-selection writes update session-owned track maps outside the undo stack.
4. `compute_clip_spectrogram_by_id` renders a `SpectrogramData` from the decoded source audio via `alp-dsp`.

## Allowed dependencies

`alp-core`, `alp-dsp` (spectrogram engine/config), `crate::timeline` DTOs (`SpectralSelectionDto`, `TimelinePanPointDto`, `TrackViewMode`), `crate::session` helpers.

## Threading / real-time notes

Spectrogram computation is CPU work on the caller (UI) thread; it reads decoded source audio already in memory and never touches the audio engine.

## Error handling

Bad ids or invalid ranges return a descriptive `Err(String)`/`false`; no partial command is executed.

## Testing

Covered by the `session::tests` suite plus UI-level round trips through `timeline_dto`.

## Known limits

- Spectrogram output is bounded by the configured window size, not the full clip length.
- Track view modes and spectral selections are session state, not undoable project edits.