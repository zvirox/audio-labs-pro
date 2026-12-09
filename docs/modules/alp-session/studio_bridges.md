# `alp-session` / `studio_bridges`

## Purpose

Headless desktop IPC bridge exposing real `alp-engine`, `alp-voice`, `alp-dsp`, and `alp-api` capabilities (audio device enumeration, plugin discovery, neural model verification, hardware probing, voice profile listing, TTS synthesis, lexicon preview, spectral repair, time stretching, loudness analysis, and transcription) to `alp-desktop`.

## Public API

- `list_audio_devices() -> Vec<AudioDeviceDto>`
- `list_model_catalogue() -> Vec<ModelCatalogueItemDto>`, `verify_model_integrity(model_id)`
- `probe_hardware_profile() -> HardwareProfileDto`
- `create_voice_profile(request) -> DesktopVoiceProfileDto`
- `accept_model_license(id)` / `download_model(id, cancel, progress)` (cooperative cancel, `.part` resumable) / `remove_model(id)` (refuses built-ins and daemon-loaded models, returns bytes freed) / `model_storage_info()` / `open_model_storage()`
- `model_is_offline() / model_set_offline(bool)` — persisted offline flag (`<storage>/offline.flag`, restored by `ModelManager`); the downloader refuses network fetches while on — persists a cloned profile with a validated consent record (server-side timestamp) in the real profile store; exposed to the UI as the `create_voice_profile` Tauri command
- `get_system_stats() -> SystemStatsDto` — live host snapshot for System Health: CPU load (`/proc/stat` delta, loadavg on first sample), RAM used (`/proc/meminfo` probe), CPU package temperature (hwmon `Package id 0`, `None` when no sensor), disk free/total (`fs4` on the data dir), GPU presence, and inference-daemon reachability (`InferClient::is_alive`). Polled at 1 Hz by the frontend; cheap `/proc`+`/sys` reads only.
- `discover_system_plugins() -> Result<Vec<DiscoveredPluginDto>, String>`
- `list_voice_profiles()`, `synthesize_tts_preview(voice_id, text, speed)`
- `delete_voice_profile(id)` / `rename_voice_profile(id, name)` — user profiles only; built-ins refused. `duplicate_voice_profile(id)` — copy with payload files; a duplicated built-in becomes `Designed`. `export_voice_profile(id, path)` / `import_voice_profile(path)` — `.alpvoice` bundles; imports never overwrite (id collisions and built-ins install under a fresh `-imported-` id, built-ins as `Designed`). `*_in_store` variants are the unit-testable cores. DTOs carry `is_builtin` for the Built-in/Yours split.
- `preview_lexicon_markup(rules, text)`
- `desktop_spectral_repair_file`, `desktop_time_stretch_file`, `analyze_file_loudness`, `desktop_transcribe_audio`

## Data flow

Constructs short-lived Export-tier `ApiSession`s, `ModelManager` instances, or pure DSP analyzers off the real-time audio thread and serializes DTOs that align cleanly with `frontend/src/ipc/types.ts`.

## Allowed dependencies

`alp-api`, `alp-core`, `alp-dsp`, `alp-engine`, `alp-media`, `alp-voice`, `serde`. No `tauri`, `iced`, `alp-infer`, or direct `alp-plugin` edge (`check-deps.sh`).

## Threading / real-time notes

All operations execute synchronously on Tauri worker threads off the audio callback.

## Error handling

Invalid paths, missing weights, unattached inference daemons, and codec failures return descriptive `Err(String)` diagnostics.

## Testing

Unit tests verify pronunciation dictionary + markup parsing, non-empty hardware/model telemetry including `demucs-4stem`, and explicit rejection of blank file paths.

## Known limits

- Offline file repair, loudness analysis, and transcription operate on sandboxed filesystem paths accessible to the desktop process.
- Live hardware audio playback uses `TransportController`; device selection displays live OS sinks/inputs.
