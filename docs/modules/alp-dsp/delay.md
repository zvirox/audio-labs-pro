# `alp-dsp` / `delay`

## Purpose

Time-based effects for `alp-engine` insert racks and offline renders: single-tap `Delay`, multi-tap `Echo`, and a Schroeder-style `Reverb`. All three use integer delay lines, keep allocation out of `process`, and expose live setters for their musical parameters.

## Public API

- `Delay`: `new(delay_ms, feedback, mix)`, `delay_ms()`, `set_delay_ms`, `set_feedback`, `set_mix`. One tap with feedback; `delay_ms` is 0–2000 and `feedback` is 0–0.95.
- `Echo`: `new(delay_ms, feedback, mix)`, `set_delay_ms`, `set_feedback`, `set_mix`. Three taps at 1x, 2x, and 3x the base time with gains 1, 1/2, and 1/4, normalised to unity; base time is 0–600 ms.
- `Reverb`: `new(room_size, damping, mix)`, `set_room_size`, `set_damping`, `set_mix`. Four parallel combs (1116/1188/1277/1356 samples at 44.1 kHz) into two series all-passes (556/441 samples), scaled to the session sample rate.
- All three implement `alp_dsp::Effect` (`name`, `prepare`, `process`, `reset`).

## Smoothing

Delay and Echo slew-limit tap-time changes to one buffer step per frame
(`MAX_SLEW_SAMPLES_PER_FRAME` = 1 sample). A user drag of `delay_ms` therefore
ramps the read index instead of jumping it, which removes the click. `prepare`
and `reset` initialize the smoothed tap to the configured length, so
non-changing streams are bit-identical to the unsmoothed implementation.

## Data flow

1. `alp-engine::insert_rack` maps an `EffectRef` kind (`delay`, `echo`, `reverb`) and its numeric parameters to these structs.
2. `prepare(sample_rate, channels)` allocates one circular buffer per channel; this runs when the rack/scene is built, never in the callback.
3. `process` reads the delayed taps, writes `input + feedback * wet` back into the line, and mixes dry/wet in place on interleaved frames.
4. `reset` clears every buffer on transport seek.

## Allowed dependencies

`alp-core` (`CoreError` validation) and `alp-dsp`'s own `Effect` trait. No engine, media, session, UI, or inference dependencies.

## Threading / real-time notes

`process` allocates nothing, takes no locks, performs no I/O, and logs nothing. Buffer growth happens only in `prepare`, which the engine calls off the audio thread. Parameter setters are plain writes and are safe to call from the control path between blocks.

## Error handling

Constructors reject non-finite values and out-of-range parameters with `CoreError::validation`. Live setters clamp instead of failing, so a bad control value cannot poison the delay line. A zero-length tap is a no-op (dry passthrough).

## Testing

Unit tests in `crates/alp-dsp/src/delay.rs` cover tap timing, feedback decay, the three echo taps, reverb tail decay, reset behaviour, invalid-parameter rejection, and stable effect names. `alp-engine` tests verify the rack builds all three kinds from catalog ids and exposes `delay_ms`/`feedback`/`mix` and `room_size`/`damping`/`mix` parameter names.

## Known limits

- Delay time changes are applied on the next block and clamp to a 2-second window; there is no interpolated (fractional-sample) tap, so very short delays are quantised to the sample rate.
- The reverb is a compact Schroeder network, not a convolution or feedback-delay-network reverb; it is intended for inserts and previews, not reference-grade spatial mixing.
- The echo exposes three fixed relative taps; arbitrary tap patterns are not configurable.
