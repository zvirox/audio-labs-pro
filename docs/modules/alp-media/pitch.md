# `alp-media` / `pitch`

## Purpose

Offline pitch shifting that preserves duration. A shift resamples the buffer at `rate / ratio`, reinterprets the result at the original rate (which shortens it and multiplies the pitch by `ratio`), then restores the original duration with WSOLA.

## Public API

- `pitch_shift(buffer: &PcmBuffer, semitones: f32) -> Result<PcmBuffer, MediaError>`.
- Shifts are limited to `-24..=24` semitones; values within 0.01 semitones return a copy.
- Ratio is `2^(semitones / 12)`; the intermediate resample targets `sample_rate / ratio`.

## Method caveat

`pitch_shift` uses resample (`rate / ratio`) plus WSOLA duration restoration.
The spectral envelope moves with the pitch, so **formants shift with it**: at
large shifts the result is the classic "chipmunk" colour. This is documented in
the `dsp_pitch_shift` MCP tool description and `docs/mcp/TOOLS.md`. The method
is kept by design; formant-preserving pitch correction is not implemented.

## Data flow

1. Validate the semitone range.
2. `resample` the source to `sample_rate / ratio`, preserving channel count.
3. Build a `PcmBuffer` at the original rate from those samples, which shortens the duration by `ratio`.
4. `time_stretch` by `ratio` to restore duration, leaving the pitch shifted.

## Allowed dependencies

`alp-media`'s own `PcmBuffer`, `resample`, and `time_stretch` helpers plus `MediaError`. No DSP, engine, session, UI, or inference dependencies.

## Threading / real-time notes

Runs entirely offline on an automation worker. The WSOLA and rubato stages allocate their own working buffers; nothing here is called from an audio callback.

## Error handling

Non-finite or out-of-range semitone values return `MediaError::Encode` before any processing. Resampler and WSOLA failures propagate as `MediaError::Resample` / `MediaError::Encode`; short buffers below the WSOLA frame size may return without duration restoration.

## Testing

Tests in `crates/alp-media/src/pitch.rs` cover the identity case, an octave up (about 2x zero crossings with duration preserved), an octave down (about 0.5x), and rejection of out-of-range/NaN shifts.

## Known limits

- The quality is WSOLA-grade, not phase-vocoder-grade: sustained polyphonic material can show artefacts at large shifts.
- Duration is snapped back to the input frame count: WSOLA output is padded with silence or trimmed at the tail (up to one synthesis hop, about 21–43 ms). Buffers shorter than the 2048-frame WSOLA window cannot be restored and return the shortened signal.
- Whole-buffer only; there is no sample-accurate region or real-time variant yet.
