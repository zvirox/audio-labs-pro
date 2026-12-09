# `alp-session::preview`

## Purpose

Backend preview player for single audio files (voice auditions, rendered takes). It is deliberately independent of the project `TransportController`: previewing never mutates the project, and the desktop commands stop project playback when a preview starts (and vice versa).

## Public API

- `PreviewController::new()` — empty player.
- `load(path)` — decode a file on the caller's thread and hold it; errors on missing/undecodable/empty files.
- `play() / pause() / stop() / seek(secs) / clear() / state()` — transport controls returning `PreviewStateDto`.
- `set_volume(f32)` — gain clamped to `0.0..=1.5`, applied as scene clip gain.
- `PreviewStateDto` — loaded flag, path/name, playing, position/duration, sample rate, channels, volume, peaks.

## Data flow

1. UI (voice audition, takes list) calls `preview_load`, then `preview_play`.
2. `load` decodes with `alp_media::decode` into `SourceAudio` (off the audio thread).
3. `play` builds a one-clip `MixScene` from the seek offset and starts `alp_engine::play_scene_live`; without a device it falls back to a virtual clock, mirroring `TransportController`.
4. The docked player polls `preview_state` and shows a source chip with a clear (×) action while a preview is loaded.

## Allowed dependencies

`alp-engine` (`MixScene`, `SceneClip`, `play_scene_live`), `alp-media` (decode), `serde`. No Tauri, no locks held across playback.

## Threading / real-time notes

Decoding happens on the IPC command thread. Playback runs on the engine's own stream thread; no allocation or locking in the audio callback (engine-owned).

## Error handling

Missing files, decode failures and play-before-load return typed `Err(String)` surfaced to the user as a notice. Nothing is faked when no device exists — the virtual clock still advances state honestly.

## Testing

`preview::tests` cover load/play/pause/seek/clear transitions and missing-file refusal using a generated WAV fixture.

## Known limits

- Single file at a time; no playlist or queue.
- Volume changes apply on the next play/seek restart, not mid-stream.
- Position during live playback comes from the engine frame counter; the virtual clock is used only when no output device answers.
