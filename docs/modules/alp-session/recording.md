# `alp-session::recording`

## Purpose

Live input recording for the desktop app, over the engine's existing capture path (`alp_engine::start_recording`, chunked spool + recovery ledger). One take at a time; the UI starts/stops it, polls meters, and lists finished takes from real files in the project.

## Public API

- `RecordingController::new()` — idle controller.
- `start(path, device, monitor)` — begin capture (`device` is an exact input-device name, `None` = system default; `monitor` copies input to output). Refuses when already recording or the path is blank.
- `stop() -> RecordingReportDto` — finalize the WAV via the engine writer thread.
- `state() -> RecordingStateDto` — recording flag, path, elapsed, lock-free peak/RMS meters, rate/channels.
- `captures_dir_for_project(root)` — `<project>/media/captures`; `resolve_captures_dir(project_root)` falls back to `<data>/recordings` when no project is open and creates the dir.
- `next_capture_path(dir)` — collision-free `take-<unix>.wav`.
- `list_captures(dir) -> Vec<CaptureFileDto>` — decoded durations, newest first; undecodable files skipped.
- `delete_capture(dir, path)` — confined to `dir` by canonical-parent check.
- `recover_captures_in(dir) -> Vec<RecordingReportDto>` — finalize takes interrupted by a forced kill (engine `recover_capture`, committed frames only).

## Data flow

1. UI calls `recording_start` (desktop stops preview playback first); the controller starts the engine capture to a fresh `take-<unix>.wav` in the captures dir.
2. UI polls `recording_state` (~5 Hz) for the timer and input meter.
3. `recording_stop` joins the engine writer, finalizes the WAV, and the UI imports it to the timeline (`timeline_import_audio`) and refreshes `captures_list`.
4. At desktop startup, `recover_captures_in` finalizes any spool/manifest a forced kill left behind, so interrupted takes survive.

## Allowed dependencies

`alp-engine` (`CaptureConfig`, `Recording`, `start_recording`, `recover_capture`), `alp-core` (`AppDirs` fallback dir), `alp-media` (decode for listings), `serde`. No Tauri.

## Threading / real-time notes

The input callback and disk writer are engine-owned (SPSC ring + writer thread); the controller only holds the `Recording` handle behind the desktop `Mutex`. `stop()` joins the writer, so it runs on the IPC command thread, never an audio thread.

## Error handling

No-device, unknown-device and unfinished-spool failures surface from the engine as typed strings in the UI notice. Deletes outside the captures dir and deleting the in-progress take are refused. Recovery skips unrecoverable leftovers rather than deleting them.

## Testing

`recording::tests` cover idle/stop-without-start, blank-path refusal, capture-path collisions, real-file listing (corrupt files skipped), delete confinement, and kill recovery from a fabricated spool+manifest.

## Known limits

- Single take at a time, no punch-in/overwrite (the old fake toggle was removed).
- Monitor copies the raw input to the output; no per-track monitoring mix yet.
- The device choice applies per take; there is no persisted device preference.
