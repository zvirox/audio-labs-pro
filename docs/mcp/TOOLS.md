# Audio Labs Pro — MCP Tool Reference

All 88 tools exposed by `alp-mcp` (58 at `v0.0.1-alpha.5`; later phases add
profile/batch, audiobook, macro batch and Phase 19 studio tools). Tools are filtered by the session's
permission tier (`Observe` < `Edit` < `Export`), and every call is audited.

Conventions used below:

- **Handles** are opaque UUID strings returned by the tool that created the
  object (`track_id`, `clip_id`, `source_id`, `job_id`, `checkpoint_id`).
- **Times are seconds** (floats). Sample-accurate frame maths happens inside the
  session; reports always carry `sample_rate` and `channels` where relevant.
- **Every result** carries `structuredContent` plus a one-line text summary.
  Failures set `isError: true` and explain the cause and the next call to make.
- **Everything is undoable.** One tool call is one undo group, except
  `edit_batch`, `tts_script_generate` and `tts_regenerate`, which group their
  whole effect into a single step.
- **Every tool has a `title` and `annotations`** (`readOnlyHint`,
  `destructiveHint`, `idempotentHint`, `openWorldHint`) so clients can gate
  approval prompts; the hints are declared in one table in `tool_defs.rs`.
- **Concurrency:** any write tool accepts `expected_revision` (the `revision`
  from `project_info`). If the project has moved on, the call fails *before*
  changing anything with a concurrency conflict telling you to re-read; reads
  ignore the argument.
- **Pagination:** the five list tools (`project_list`, `track_list`,
  `media_list`, `history_list`, `plugin_list`) accept `limit` (default 50, max
  200) and `cursor`, and return `{ items, total, offset, next_cursor? }`
  instead of a bare array. `next_cursor` is opaque — pass it back verbatim;
  a malformed cursor is an error, not a silent restart. An offset past the end
  is an empty page with the real `total`.
- **Limits:** requests are rate-limited (default 600 per 60 s sliding window),
  request lines are capped (default 1 MiB), and each call has an advisory time
  budget (default 120 s). A call that overruns the budget still returns its
  real result with a note saying how long it took. Current headroom is
  published in `server/discover` (`limits.remainingInWindow`). All three are
  CLI-tunable (`--requests-per-window`, `--max-payload-bytes`,
  `--call-timeout-ms`).
- Behaviour limits are collected in [`AUDIT.md`](AUDIT.md).

---

## 1. Projects & history

| Tool | Tier | Inputs | Result |
|------|------|--------|--------|
| `project_list` | Observe | `limit?`, `cursor?` | `{ items: [ProjectListItem], total, offset, next_cursor? }` — projects found in the workspace |
| `project_info` | Observe | — | `{ id, name, revision, sample_rate, duration_secs, track_count, clip_count, undo_steps, redo_steps, is_dirty }` |
| `project_create` | Edit | `name` | `{ project_id, path }` |
| `project_open` | Edit | `path` | the opened project's summary |
| `project_save` | Edit | — | `{ saved: true }` |
| `project_close` | Edit | — | `{ closed: true }` — reverts to an empty draft |
| `history_list` | Observe | `limit?`, `cursor?` | `{ items: [HistoryEntry], total, offset, next_cursor? }` |
| `history_undo` | Edit | — | `{ undone: bool }` |
| `history_redo` | Edit | — | `{ redone: bool }` |
| `checkpoint_create` | Edit | `label` | `{ checkpoint_id }` |
| `checkpoint_restore` | Edit | `checkpoint_id` | `{ restored: true }` |
| `rollback_session` | Edit | — | `{ rolled_back: bool }` — restores the session-start checkpoint |

`undo_steps`/`redo_steps` in `project_info` are real counts and agree with
`history_list`'s `total`. Each `HistoryEntry` is
`{ index, description, is_undo }`, where `description` is the core command's
label (e.g. `"Rename track"`) — most recently applied first, then the redo
stack in re-application order.

## 2. Media

| Tool | Tier | Inputs | Result |
|------|------|--------|--------|
| `media_list` | Observe | `limit?`, `cursor?` | `{ items: [{ id, name, relative_path, sample_rate, channels, frames, duration_secs, peak, file_exists }], total, offset, next_cursor? }` |
| `media_import` | Edit | `path`, `name?` | `{ source_id, name, relative_path, path, duration_secs, sample_rate, channels, peak }` |

`media_import` decodes the file (proving it is audio), re-encodes it as Float32
WAV under a freshly generated name inside `media/`, and registers it as an
undoable source add. An import can never overwrite existing media.

## 3. Tracks & clips

| Tool | Tier | Inputs | Result |
|------|------|--------|--------|
| `track_list` | Observe | `limit?`, `cursor?` | `{ items: [TrackSummary], total, offset, next_cursor? }` — each `TrackSummary` is `id`, `name`, `index`, `gain`, `pan`, `muted`, `solo`, `clip_count`, … |
| `track_add` | Edit | `name` | `{ track_id }` |
| `track_update` | Edit | `track_id`, plus any of `name`, `gain`, `pan`, `muted`, `solo`, `armed` | `{ updated: true }` |
| `track_remove` | Edit | `track_id` | `{ removed: true }` |
| `clip_add` | Edit | `track_id`, `source_id`, `start_secs`, `duration_secs?`, `source_offset_secs?`, `gain?` | `{ clip_id, track_id, source_id, start_secs, duration_secs, source_offset_secs, gain }` |
| `clip_update` | Edit | `clip_id`, plus any of `start_secs`, `gain`, `fade_in_secs`, `fade_out_secs` | `{ updated: true }` |
| `clip_split` | Edit | `clip_id`, `split_secs` | `{ split: true, split_secs }` |
| `clip_remove` | Edit | `clip_id` | `{ removed: true }` |
| `range_delete` | Edit | `start_secs`, `end_secs` | `{ deleted: true }` — ripple-deletes on the first track |
| `marker_add` | Edit | `name`, `position_secs` | `{ marker_id }` |
| `marker_remove` (phase 19) | Edit | `marker_id` | `{ marker_id }` |
| `loop_range_set` (phase 19) | Edit | `start_secs?`, `end_secs?` | `{ start_secs, end_secs }` — omit both to clear |
| `clip_trim` (phase 19) | Edit | `clip_id`, `source_start_frame`, `source_end_frame`, `timeline_start_frame` | `{ clip_id, … }` |
| `edit_batch` | Edit | `label`, `operations[]` | `{ label, operations_applied, single_undo_step, status }` |

`clip_add` interprets `duration_secs`/`source_offset_secs` at the source's own
sample rate and `start_secs` at the project rate. Overlaps are legal — the mix
engine sums them, and the response carries the written range so a caller can
detect them.

### `edit_batch`

Applies an array of operations in order. Either every operation applies or none
do: a failure rolls the batch back and the error says `no changes were applied`.
A successful batch is exactly one undo entry.

```json
{
  "label": "intro cleanup",
  "operations": [
    { "op": "track_update", "track_id": "...", "name": "Narration", "gain": 0.8 },
    { "op": "clip_split", "clip_id": "...", "split_secs": 12.5 },
    { "op": "marker_add", "name": "Chapter 1", "position_secs": 12.5 }
  ]
}
```

Operation kinds: `track_update`, `clip_update`, `clip_remove`, `clip_split`,
`marker_add`, `range_delete`, `effect_apply`, `effect_remove`.

## 4. Effects

| Tool | Tier | Inputs | Result |
|------|------|--------|--------|
| `effect_catalog` | Observe | — | `{ effects: [EffectDescriptor], presets: [PresetDescriptor] }` |
| `effect_apply` | Edit | `track_id`, `effect_id`, `params?` | `{ effect_id }` (the chain entry handle) |
| `effect_update` | Edit | `track_id`, `effect_id`, `params` | `{ updated: true }` |
| `effect_remove` | Edit | `track_id`, `effect_id` | `{ removed: true }` |
| `preset_apply` | Edit | `track_id`, `preset` | `{ applied: true }` |
| `effects_response` (phase 19) | Observe | `bands[]`, `sample_rate`, `points?` | `{ frequencies_hz, magnitude_db, phase_deg }` |

`effect_apply` and `preset_apply` validate the id against the catalog and fail
with the known list. Presets available: `voice_cleanup`, `podcast_master`.
Note that the offline renderer does not yet process track effect chains, so a
chain change is a project change, not an audible one.

## 5. Smart edits

All four measure the render, edit the timeline with ripple-delete commands, then
re-render and report the measured before/after.

| Tool | Tier | Inputs | Result |
|------|------|--------|--------|
| `edit_trim_silence` | Edit | `track_id`, `threshold_db`, `min_silence_secs` | `{ silence_trimmed_secs, ranges_cut, before_secs, after_secs, threshold_dbfs, min_silence_secs }` |
| `edit_shorten_pauses` | Edit | `track_id`, `max_pause_secs`, `crossfade_ms?` | `{ pauses_processed, seconds_removed, before_secs, after_secs, max_pause_secs }` |
| `edit_remove_fillers` | Edit | `track_id`, `filler_word_ids?` | `{ fillers_removed, fillers_found, before_secs, after_secs, engine }` |
| `edit_match_loudness` | Edit | `target_lufs` | `{ target_lufs, before_lufs, actual_lufs, peak_dbfs, gain_db, limited_by_peak }` |

- `threshold_db` must be in `-96..=0`; `min_silence_secs` may be 0.
- `edit_shorten_pauses` keeps `max_pause_secs` of each long pause and cuts the
  excess from the end of the pause, so the next onset is preserved.
- `edit_remove_fillers` needs word-level timestamps. With the built-in
  segmenter (placeholder words only) it **refuses** with an explanation instead
  of cutting at invented positions. Defaults: `um, uh, er, uhm, hmm, mmm`.
- `edit_match_loudness` scales every track's gain, re-measures, and reduces the
  gain if the sample peak would pass −1 dBFS; `limited_by_peak` says when that
  happened. It refuses on a project that renders to digital silence.

## 6. Analysis

All analysis runs on a real render of the project through the engine.

| Tool | Tier | Inputs | Result |
|------|------|--------|--------|
| `analyze_loudness` | Observe | — | `{ duration_secs, integrated_lufs, peak_dbfs, noise_floor_dbfs, active_ratio, clipping_spikes, detected_hum_hz }` |
| `analyze_silence` | Observe | — | `{ duration_secs, silence_count, total_silence_secs, avg_silence_secs, max_silence_secs, threshold_dbfs, min_silence_secs }` |
| `analyze_quality` | Observe | — | `{ integrated_lufs, peak_dbfs, noise_floor_dbfs, clipping_spikes, detected_hum_hz, active_ratio }` |
| `analyze_spectrum` | Observe | — | `{ bins, magnitudes, magnitudes_dbfs, blocks, sample_rate }` |
| `render_waveform` | Observe | `width`, `height` | `{ ascii, width, height, peak, duration_secs }` |
| `render_spectrogram` | Observe | `width`, `height` | `{ ascii, width, height, band_centers_hz, range_db }` |
| `compare_renders` | Observe | `path_a`, `path_b` | `{ similarity, differences, recommendation }` |
| `acx_qa_analyze` (phase 19) | Observe | `chapters[{title, audio_path}]` | `{ chapters, compliant_count, total_count, all_compliant }` |

Field meaning:

- `peak_dbfs` is the **sample peak**. Inter-sample true peak is not measured.
- `noise_floor_dbfs` is the 10th-percentile 20 ms frame level.
- `active_ratio` is the fraction of 20 ms frames above −45 dBFS.
- `analyze_silence` uses −30 dBFS and ignores dips shorter than 100 ms.
- `analyze_spectrum` probes 16 log-spaced bands (Goertzel) averaged over up to
  64 blocks across the whole render — band energy, not an FFT bin dump.
- `detected_hum_hz` is `None`: narrowband mains detection is not implemented,
  and guessing would be worse than admitting it.

`render_waveform` returns the art in both the text summary and
`structuredContent.ascii`; rows are printed top-down, so the loudest cells sit
low in the picture. `render_spectrogram` prints low frequencies at the bottom
and maps −60 dB of range onto ` .:-=+*#%@`.

## 7. Voice, TTS & transcription

Engines run daemon-first and results always name what actually ran:
`daemon:<model>` when the `alp-infer` worker served the request,
`builtin-acoustic`/`builtin` for the in-process fallback.

| Tool | Tier | Inputs | Result |
|------|------|--------|--------|
| `tts_voices` | Observe | — | `{ voices, daemon_alive, daemon_active_model }` |
| `voice_profile_get` | Observe | `voice_id` | profile detail (no embedding; consent as a boolean) |
| `tts_generate` | Edit | `text`, `voice_id`, `speed?` | `{ path, duration_secs, engine, sample_rate, job_id }` |
| `tts_script_generate` | Edit | `script_json` | `{ track_id, clip_ids, engines, total_duration_secs, end_secs, single_undo_step, job_id }` |
| `tts_regenerate` | Edit | `clip_id`, `new_text`, `voice_id`, `speed?` | `{ clip_id, new_clip_id, new_text, engine, duration_secs, start_secs, single_undo_step }` |
| `voice_design` | Edit | `name`, `prompt`, `tags?` | a profile detail; `kind` is always `designed` |
| `voice_profile_update` (alpha.6) | Edit | `voice_id`, optional `name`, `tags`, `default_params{speed,pitch,energy,emotion}` | `VoiceProfileDetail` (includes the `locked` flag) |
| `voice_profile_lock` / `voice_profile_unlock` (alpha.6) | Edit | `voice_id` | `VoiceProfileDetail` (locked flag) |
| `tts_batch` (alpha.6) | Edit | `requests[{voice_id, text, speed?}]` | `{ results: [TtsGenerationReport] }` — one job per item |
| `transcribe` | Observe | `path`, `format?`, `out?` | `{ engine, duration_secs, text, segments, transcript_path, job_id }` |

- `tts_generate` writes a 16-bit WAV into the project `media/` directory and
  reports a `job_id` you can poll with `job_status`. Import it and `clip_add` to
  place it.
- `tts_script_generate` accepts `{"segments":[…]}` or a bare array of
  `{ text, voice_id, speed?, gap_secs? }`. It synthesizes each line, imports it,
  and lays clips out on the `Script` track with `gap_secs` (default 0.35)
  between them.
- `voice_profile_update` mutates a stored profile's name, tags and default
  parameters; kind, backend and consent records are never mutable, so cloning
  is never creatable through MCP. A locked profile refuses updates until
  `voice_profile_unlock` (the human GUI remains the enforcement surface for
  "locked" against other agents).
- `tts_batch` synthesizes a list of requests: one background job per item,
  sequential, cancellable via `job_cancel` (the batch stops at the next
  segment boundary); the first error fails that job and returns an error.
- `tts_regenerate` replaces the clip's audio at its existing timeline position
  and keeps the surrounding clips where they are.
- `voice_design` can only produce designed profiles. **Clone creation is
  human-only** (GUI, with a recorded consent) and no MCP tool can create,
  import or export a clone.
- `transcribe` writes `text`/`srt`/`vtt` when `out` is given. With the built-in
  segmenter the text is placeholder (`Speech segment N`) and `engine` says
  `builtin`.

## 8. Export

| Tool | Tier | Inputs | Result |
|------|------|--------|--------|
| `export_presets` | Observe | — | `{ presets: [{ id, label, description, sample_rate, bit_depth }] }` |
| `export_audio` | Export | `preset`, `output_path` | `{ exported_path, … }` |
| `audiobook_encode` (alpha.6) | Export | `script_json`, `output_path?` | `{ track_id, master_path, segment_count, total_duration_secs, job_id }` |
| `dsp_macro_execute` (phase 17) | Export | `input_dir`, `output_dir`, `steps`, `pattern?`, `overwrite?` | `{ job_id, report }` |
| `audiobook_export_m4b` (phase 19) | Export | `output_path`, `master_audio_path`, `chapters[]`, `cover_path?`, `metadata?` | `{ path, frames, duration_secs, chapter_count, has_cover }` |
| `export_stems` | Export | `output_dir`, `preset?` | `[StemExportReport]` |
| `export_transcript` | Export | `format`, `path` | `{ format, path, duration_secs, engine, segments, text }` |
| `preview_render` | Observe | `start_secs`, `duration_secs` | `{ start_secs, duration_secs, sample_rate, channels, peak, preview_path }` |

- Presets: `podcast`, `audiobook`, `voice_over`. An unknown preset is rejected,
  not silently mapped to a delivery default.
- `audiobook_encode` accepts `{"segments":[{text, voice_id, speed?, gap_secs?}]}`
  (the same contract as `tts_script_generate`): it synthesizes every segment
  with its voice, places one clip per segment on a dedicated `Audiobook`
  track, and exports the master with the `audiobook` preset. A cancelled encode
  stops between segments and leaves the placed clips on the timeline; re-running
  adds a new `Audiobook` track.
- `export_stems` renders each track **in isolation** and writes
  `stem_NN_<track>.wav`; the report carries that stem's own `peak_dbfs`, so you
  can verify a quiet track stayed quiet.
- `export_transcript` renders the project, transcribes it, and writes real
  SRT/VTT cues. The report echoes the file content in `text`.
- `preview_render` writes a WAV slice into `media/` and reports that slice's own
  peak.
- Exports that contain any synthetic voice source are written with the
  synthetic-audio watermark; no MCP tool can disable it.

## 9. Jobs

| Tool | Tier | Inputs | Result |
|------|------|--------|--------|
| `job_status` | Same as job | `job_id` | `{ id, label, state, progress, detail }` |
| `job_cancel` | Same as job | `job_id` | `{ cancelled: true }` |

Jobs are created by `tts_generate`, `tts_script_generate`, `tts_batch`
(alpha.6), `audiobook_encode` (alpha.6), `dsp_macro_execute` (phase 17) and `transcribe`. Their report carries
`job_id`; the work has already completed by the time the call returns, so
polling shows `completed` with the produced artefact in `detail`. Cancelling a
completed or unknown job is an error. `tts_batch` and `audiobook_encode` check
cancellation between segments, so `job_cancel` stops them promptly.

## 10. Plugins

| Tool | Tier | Inputs | Result |
|------|------|--------|--------|
| `plugin_list` | Observe | `limit?`, `cursor?` | `{ items: [discovered CLAP/LV2 plugins with parameters], total, offset, next_cursor? }` |
| `plugin_insert` | Edit | `track_id`, `plugin_id` | `{ effect_id }` |
| `plugin_param_set` | Edit | `track_id`, `effect_id`, `param_name`, `value` | `{ updated: true }` |

## 11. Resources & prompts

| URI / prompt | Contents |
|--------------|----------|
| `alp://project/active` | the active project summary as JSON |
| `alp://voices` | the `tts_voices` report as JSON |
| `alp://effects/catalog` | the live `effect_catalog` report as JSON |
| `alp://docs/agent-guide` | `docs/mcp/AGENT_GUIDE.md`, served from the file itself |
| `clean_up_voice_recording` | recipe: measure → checkpoint → preset → trim → match loudness → verify → export |
| `produce_podcast_episode` | recipe: create/open → import → place → mix → master → stems + delivery |

## 12. Extended Coverage (dubbing & repair)

| Tool | Tier | Inputs | Result |
|------|------|--------|--------|
| `dubbing_separate_stems` (ext) | Export | `input_path`, `output_dir`, `format?` | `{ stems, sample_rate, output_dir }` |
| `dubbing_fit_rate` (ext) | Export | `audio_path`, `target_duration_secs`, `output_path` | `{ path, duration_secs, plan }` |
| `dubbing_remux` (ext) | Export | `video_path`, `output_path`, `audio_path?`, `subtitle_path?` | `{ output_path, duration_secs?, video_stream_copied, audio_codec }` |
| `dsp_spectral_repair` (ext) | Export | `input_path`, `output_path`, `mode`, `center_hz?`, `fundamental_hz?`, `harmonics?`, `bandwidth_q?`, `reduction_db?` | `{ path, mode, frames, sample_rate }` |
| `dsp_time_stretch` (ext) | Export | `input_path`, `output_path`, `ratio` | `{ path, ratio, duration_secs }` |
| `dsp_pitch_shift` (ext) | Export | `input_path`, `output_path`, `semitones` | `{ path, semitones, duration_secs }` |

- **`dsp_pitch_shift` formant caveat:** the resample+WSOLA method moves the
  spectral envelope with the pitch, so a `+12` semitone shift is the classic
  "chipmunk" colour, not a formant-corrected transpose. Small shifts (±3
  semitones) are usually fine on speech; large shifts should be auditioned
  before use in a master.

- All six are offline file-to-file operations; paths are confined to the
  workspace sandbox. They never modify the active project timeline.
- `dubbing_separate_stems` talks to the running `alp-infer` daemon via
  `alp_voice::InferClient` and auto-loads `demucs-4stem` when installed; if
  no daemon is reachable or weights are not installed, it returns an explicit
  tool error.
- `dubbing_remux` requires external `ffmpeg`/`ffprobe`; a missing source video
  returns a tool error rather than a panic.

## 13. Live Transport (attached mode only)

| Tool | Tier | Inputs | Result |
|------|------|--------|--------|
| `transport_state` (bridge) | Observe | — | full live `TransportState` snapshot |
| `transport_play` (bridge) | Edit | — | `TransportState` after play |
| `transport_pause` (bridge) | Edit | — | `TransportState` after pause |
| `transport_stop` (bridge) | Edit | — | `TransportState` after stop |
| `transport_seek` (bridge) | Edit | `position_secs` | `TransportState` after seek |
| `transport_set_volume` (bridge) | Edit | `volume` | `TransportState` after volume change |
| `transport_set_loop` (bridge) | Edit | `enabled`, `start_secs`, `end_secs` | `TransportState` after loop change |

- These tools control live device state, not the project. They are handled on
  the desktop UI thread and create **no** project undo entry.
- In headless `alp-mcp` they return `isError: true` with attach guidance; no
  fabricated transport state is ever reported.
- Transport writes do not accept `expected_revision`, because they never touch
  the project snapshot.
