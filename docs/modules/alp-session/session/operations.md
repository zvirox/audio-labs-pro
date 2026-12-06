# `alp-session` / `session/operations`

## Purpose

Track, selection, clipboard, history and `timeline_dto` operations for
`EditSession`, executed as undoable commands through the command stack. Clip
editing, markers/loop and id-addressed clip tools live in sibling modules.

## Public API

Extends `EditSession` with:
- Track controls: `track_count`, `tracks`, `master_gain`, `set_master_gain`, `set_track_gain`, `set_track_pan`, `toggle_track_mute`, `toggle_track_solo`, `toggle_track_arm`.
- Track controls: `add_track`.
- Selection and editing: `select_clip`, `set_selection`, `copy`, `cut`, `paste`, `delete`, `delete_range`, `silence`.
- Timeline DTO: `timeline_dto`.
- History controls: `undo`, `redo`.

Split 2026-12-06 to clear the file-length guard; the clip edit methods moved to
[`session/clips`](clips.md), markers/loop to [`session/markers`](markers.md)
and the id-addressed clip tools to [`session/clip_tools`](clip_tools.md).

## Data flow

UI views and inspector buttons invoke these methods directly. Every method constructs
a concrete `Command` from `alp-core`, executes it on `CommandStack`, verifies the project
state, and marks the session dirty for autosave.

## Allowed dependencies

The parent `session` module, `alp-core` commands, types and math helpers.

## Threading / real-time notes

All operations run synchronously on the UI thread. Because commands mutate project
metadata in memory without file I/O or DSP rendering, operations are sub-millisecond.

## Error handling

Failed commands leave project state untouched and report descriptive error messages
in `session.status()`.

## Testing

Covered in `session/tests.rs` across clip selection, range edits, undo/redo, trims,
envelope dips, and marker management.

## Known limits

- Interactive mouse drag of clips across track boundaries on the waveform canvas is planned for Phase 5.
