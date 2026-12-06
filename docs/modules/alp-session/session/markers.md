# `alp-session` / `session/markers`

## Purpose

Loop range and marker operations for `EditSession`, split out of `session/operations.rs` (2026-12-06). `EditSession` methods keep their names and signatures.

## Public API

Extends `EditSession` with: `set_loop_range`, `clear_loop_range`, `loop_range`, `markers`, `add_marker`, `remove_marker`.

## Data flow

Loop edits build `SetLoopRange` commands through the undo stack; markers build `AddMarker`/`RemoveMarker` commands. Reads (`loop_range`, `markers`) return snapshots of the live project state for the UI and MCP `project_info`.

## Allowed dependencies

`alp-core` (`AddMarker`, `RemoveMarker`, `SetLoopRange`, `Marker`, `MarkerId`, `FrameRange`), `crate::session`.

## Threading / real-time notes

UI-thread only; no audio work.

## Error handling

Empty or inverted loop ranges and out-of-order marker times return `false` without touching the undo stack.

## Testing

Covered by the transferred `session::tests` suite (`cargo test -p alp-session`).

## Known limits

- Marker labels are free text with no length or character validation beyond the project schema.
- Loop range edits report `false` when the range is rejected by `alp-core` validation.