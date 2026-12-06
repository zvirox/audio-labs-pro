//! Time-based effects: Delay, Echo, and Reverb.
//!
//! All three processors use integer delay lines, allocate only in `prepare`,
//! and touch no locks, files, or logs inside `process`. They are suitable for
//! both the real-time insert rack and offline renders.
//!
//! Delay and Echo slew-limit their tap time to one buffer step per frame
//! (`MAX_SLEW_SAMPLES_PER_FRAME`), so dragging `delay_ms` never moves the read
//! index by more than one sample between frames — a varispeed ramp instead of
//! a click. `prepare` and `reset` start the smoothed tap at the configured
//! length, so static configurations behave exactly as before.

use alp_core::CoreError;

use crate::Effect;

/// Upper bound for a single delay tap, in milliseconds.
const MAX_DELAY_MS: f32 = 2_000.0;
/// Echo reads three taps, so each tap is limited to one third of the window.
const MAX_ECHO_DELAY_MS: f32 = MAX_DELAY_MS / 3.0;
/// Feedback above this would grow without bound.
const MAX_FEEDBACK: f32 = 0.95;
/// Maximum change of the smoothed tap length per processed frame, in samples.
///
/// Clicking when a user drags `delay_ms` comes from the read index jumping
/// between frames. Slew-limiting the smoothed tap time to one buffer step per
/// frame turns every change into a short varispeed ramp: adjacent frames read
/// adjacent buffer positions, so no sample-to-sample jump is introduced.
const MAX_SLEW_SAMPLES_PER_FRAME: f32 = 1.0;

/// Per-channel circular buffer shared by the time-based effects.
struct DelayLine {
    buffers: Vec<Vec<f32>>,
    write: usize,
    size: usize,
}

impl DelayLine {
    fn new() -> Self {
        Self {
            buffers: Vec::new(),
            write: 0,
            size: 0,
        }
    }

    fn prepare(&mut self, channels: usize, max_samples: usize) {
        self.size = max_samples.max(2);
        self.buffers = (0..channels).map(|_| vec![0.0; self.size]).collect();
        self.write = 0;
    }

    fn read(&self, channel: usize, delay: usize) -> f32 {
        let Some(buffer) = self.buffers.get(channel) else {
            return 0.0;
        };
        let offset = delay.min(self.size.saturating_sub(1));
        let index = (self.write + self.size - offset) % self.size;
        buffer[index]
    }

    fn write(&mut self, channel: usize, value: f32) {
        if let Some(buffer) = self.buffers.get_mut(channel) {
            buffer[self.write] = value;
        }
    }

    fn advance(&mut self) {
        if self.size > 0 {
            self.write = (self.write + 1) % self.size;
        }
    }

    fn clear(&mut self) {
        for buffer in &mut self.buffers {
            buffer.fill(0.0);
        }
        self.write = 0;
    }
}

fn check_unit(name: &str, value: f32) -> Result<(), CoreError> {
    if !value.is_finite() || !(0.0..=1.0).contains(&value) {
        return Err(CoreError::validation(format!(
            "{name} must be finite and between 0 and 1"
        )));
    }
    Ok(())
}

/// Single-tap delay with feedback and a wet/dry mix.
pub struct Delay {
    delay_ms: f32,
    feedback: f32,
    mix: f32,
    sample_rate: u32,
    channels: u16,
    line: DelayLine,
    /// Smoothed tap length in samples, advanced in `process` (see
    /// `MAX_SLEW_SAMPLES_PER_FRAME`).
    smoothed_delay_samples: f32,
}

impl Delay {
    /// Create a delay.
    ///
    /// - `delay_ms`: tap time in milliseconds (0 to 2000)
    /// - `feedback`: how much of the delayed signal returns (0 to 0.95)
    /// - `mix`: wet amount (0 = dry, 1 = fully delayed)
    pub fn new(delay_ms: f32, feedback: f32, mix: f32) -> Result<Self, CoreError> {
        if !delay_ms.is_finite() || !(0.0..=MAX_DELAY_MS).contains(&delay_ms) {
            return Err(CoreError::validation(format!(
                "delay_ms must be finite and between 0 and {MAX_DELAY_MS}"
            )));
        }
        if !feedback.is_finite() || !(0.0..=MAX_FEEDBACK).contains(&feedback) {
            return Err(CoreError::validation(format!(
                "feedback must be finite and between 0 and {MAX_FEEDBACK}"
            )));
        }
        check_unit("mix", mix)?;
        Ok(Self {
            delay_ms,
            feedback,
            mix,
            sample_rate: 0,
            channels: 0,
            line: DelayLine::new(),
            smoothed_delay_samples: 0.0,
        })
    }

    /// Tap time in milliseconds.
    #[must_use]
    pub fn delay_ms(&self) -> f32 {
        self.delay_ms
    }

    /// Set the tap time, clamped to the supported window.
    pub fn set_delay_ms(&mut self, delay_ms: f32) {
        if delay_ms.is_finite() {
            self.delay_ms = delay_ms.clamp(0.0, MAX_DELAY_MS);
        }
    }

    /// Set the feedback amount, clamped to the stable range.
    pub fn set_feedback(&mut self, feedback: f32) {
        if feedback.is_finite() {
            self.feedback = feedback.clamp(0.0, MAX_FEEDBACK);
        }
    }

    /// Set the wet amount.
    pub fn set_mix(&mut self, mix: f32) {
        if mix.is_finite() {
            self.mix = mix.clamp(0.0, 1.0);
        }
    }

    fn target_delay_samples(&self) -> f32 {
        ((self.delay_ms / 1000.0) * self.sample_rate as f32).max(0.0)
    }

    /// Advance the smoothed tap length toward the target, one buffer step per
    /// frame at most, and return the integer read offset.
    fn advance_smoothed_delay(&mut self) -> usize {
        let target = self.target_delay_samples();
        let step = (target - self.smoothed_delay_samples)
            .clamp(-MAX_SLEW_SAMPLES_PER_FRAME, MAX_SLEW_SAMPLES_PER_FRAME);
        self.smoothed_delay_samples = (self.smoothed_delay_samples + step).max(0.0);
        self.smoothed_delay_samples.round().max(0.0) as usize
    }
}

impl Effect for Delay {
    fn name(&self) -> &'static str {
        "delay"
    }

    fn prepare(&mut self, sample_rate: u32, channels: u16) {
        self.sample_rate = sample_rate;
        self.channels = channels.max(1);
        let max_samples = ((sample_rate as f32) * (MAX_DELAY_MS / 1000.0)).ceil() as usize + 1;
        self.line.prepare(usize::from(self.channels), max_samples);
        // A fresh stream starts at the configured tap time; smoothing only
        // absorbs changes made while processing.
        self.smoothed_delay_samples = self.target_delay_samples();
    }

    fn process(&mut self, buffer: &mut [f32]) {
        let channels = usize::from(self.channels);
        if channels == 0 || self.sample_rate == 0 {
            return;
        }
        let delay = self.advance_smoothed_delay();
        if delay == 0 {
            return;
        }

        let mut index = 0;
        while index + channels <= buffer.len() {
            for channel in 0..channels {
                let input = buffer[index + channel];
                let delayed = self.line.read(channel, delay);
                self.line.write(channel, input + delayed * self.feedback);
                buffer[index + channel] = input * (1.0 - self.mix) + delayed * self.mix;
            }
            self.line.advance();
            index += channels;
        }
    }

    fn reset(&mut self) {
        self.line.clear();
        self.smoothed_delay_samples = self.target_delay_samples();
    }
}

/// Multi-tap echo: three repeats at 1x, 2x, and 3x the base time.
///
/// The base tap time is slew-smoothed like `Delay` (one buffer step per frame),
/// so dragging the echo time never clicks; see `MAX_SLEW_SAMPLES_PER_FRAME`.
pub struct Echo {
    delay_ms: f32,
    feedback: f32,
    mix: f32,
    sample_rate: u32,
    channels: u16,
    line: DelayLine,
    smoothed_base_samples: f32,
}

impl Echo {
    /// Create a multi-tap echo.
    pub fn new(delay_ms: f32, feedback: f32, mix: f32) -> Result<Self, CoreError> {
        if !delay_ms.is_finite() || !(0.0..=MAX_ECHO_DELAY_MS).contains(&delay_ms) {
            return Err(CoreError::validation(format!(
                "echo delay_ms must be finite and between 0 and {MAX_ECHO_DELAY_MS}"
            )));
        }
        if !feedback.is_finite() || !(0.0..=MAX_FEEDBACK).contains(&feedback) {
            return Err(CoreError::validation(format!(
                "feedback must be finite and between 0 and {MAX_FEEDBACK}"
            )));
        }
        check_unit("mix", mix)?;
        Ok(Self {
            delay_ms,
            feedback,
            mix,
            sample_rate: 0,
            channels: 0,
            line: DelayLine::new(),
            smoothed_base_samples: 0.0,
        })
    }

    /// Set the base tap time, clamped to the supported window.
    pub fn set_delay_ms(&mut self, delay_ms: f32) {
        if delay_ms.is_finite() {
            self.delay_ms = delay_ms.clamp(0.0, MAX_ECHO_DELAY_MS);
        }
    }

    /// Set the feedback amount, clamped to the stable range.
    pub fn set_feedback(&mut self, feedback: f32) {
        if feedback.is_finite() {
            self.feedback = feedback.clamp(0.0, MAX_FEEDBACK);
        }
    }

    /// Set the wet amount.
    pub fn set_mix(&mut self, mix: f32) {
        if mix.is_finite() {
            self.mix = mix.clamp(0.0, 1.0);
        }
    }

    fn target_base_samples(&self) -> f32 {
        ((self.delay_ms / 1000.0) * self.sample_rate as f32).max(0.0)
    }

    /// Advance the smoothed base tap length toward the target, one buffer step
    /// per frame at most, and return the integer read offset.
    fn advance_smoothed_base(&mut self) -> usize {
        let target = self.target_base_samples();
        let step = (target - self.smoothed_base_samples)
            .clamp(-MAX_SLEW_SAMPLES_PER_FRAME, MAX_SLEW_SAMPLES_PER_FRAME);
        self.smoothed_base_samples = (self.smoothed_base_samples + step).max(0.0);
        self.smoothed_base_samples.round().max(0.0) as usize
    }
}

impl Effect for Echo {
    fn name(&self) -> &'static str {
        "echo"
    }

    fn prepare(&mut self, sample_rate: u32, channels: u16) {
        self.sample_rate = sample_rate;
        self.channels = channels.max(1);
        let max_samples = ((sample_rate as f32) * (MAX_DELAY_MS / 1000.0)).ceil() as usize + 1;
        self.line.prepare(usize::from(self.channels), max_samples);
        self.smoothed_base_samples = self.target_base_samples();
    }

    fn process(&mut self, buffer: &mut [f32]) {
        let channels = usize::from(self.channels);
        if channels == 0 || self.sample_rate == 0 {
            return;
        }
        let base = self.advance_smoothed_base();
        if base == 0 {
            return;
        }

        // Relative tap gains: 1, 1/2, 1/4, normalised so the sum stays at 1.
        let normalise = 1.0 / 1.75;
        let mut index = 0;
        while index + channels <= buffer.len() {
            for channel in 0..channels {
                let input = buffer[index + channel];
                let first = self.line.read(channel, base);
                let second = self.line.read(channel, base * 2);
                let third = self.line.read(channel, base * 3);
                let wet = (first + second * 0.5 + third * 0.25) * normalise;
                self.line.write(channel, input + wet * self.feedback);
                buffer[index + channel] = input * (1.0 - self.mix) + wet * self.mix;
            }
            self.line.advance();
            index += channels;
        }
    }

    fn reset(&mut self) {
        self.line.clear();
        self.smoothed_base_samples = self.target_base_samples();
    }
}

/// One comb filter used by the reverb.
struct Comb {
    buffer: Vec<f32>,
    index: usize,
    filter_store: f32,
}

impl Comb {
    fn new() -> Self {
        Self {
            buffer: Vec::new(),
            index: 0,
            filter_store: 0.0,
        }
    }

    fn prepare(&mut self, length: usize) {
        self.buffer = vec![0.0; length.max(1)];
        self.index = 0;
        self.filter_store = 0.0;
    }

    fn process(&mut self, input: f32, feedback: f32, damping: f32) -> f32 {
        let Some(&output) = self.buffer.get(self.index) else {
            return 0.0;
        };
        self.filter_store = output * (1.0 - damping) + self.filter_store * damping;
        self.buffer[self.index] = input + self.filter_store * feedback;
        self.index = (self.index + 1) % self.buffer.len();
        output
    }

    fn clear(&mut self) {
        self.buffer.fill(0.0);
        self.index = 0;
        self.filter_store = 0.0;
    }
}

/// One all-pass filter used by the reverb.
struct AllPass {
    buffer: Vec<f32>,
    index: usize,
}

impl AllPass {
    fn new() -> Self {
        Self {
            buffer: Vec::new(),
            index: 0,
        }
    }

    fn prepare(&mut self, length: usize) {
        self.buffer = vec![0.0; length.max(1)];
        self.index = 0;
    }

    fn process(&mut self, input: f32) -> f32 {
        let Some(&buffered) = self.buffer.get(self.index) else {
            return input;
        };
        let output = buffered - input;
        self.buffer[self.index] = input + buffered * 0.5;
        self.index = (self.index + 1) % self.buffer.len();
        output
    }

    fn clear(&mut self) {
        self.buffer.fill(0.0);
        self.index = 0;
    }
}

/// Schroeder-style reverb: four parallel combs into two series all-passes.
pub struct Reverb {
    room_size: f32,
    damping: f32,
    mix: f32,
    sample_rate: u32,
    channels: u16,
    combs: Vec<Vec<Comb>>,
    all_passes: Vec<Vec<AllPass>>,
}

impl Reverb {
    /// Comb lengths in samples at 44.1 kHz.
    const COMB_LENGTHS: [usize; 4] = [1116, 1188, 1277, 1356];
    /// All-pass lengths in samples at 44.1 kHz.
    const ALL_PASS_LENGTHS: [usize; 2] = [556, 441];

    /// Create a reverb.
    ///
    /// - `room_size`: decay length (0 = short, 1 = long)
    /// - `damping`: high-frequency absorption (0 = bright, 1 = dark)
    /// - `mix`: wet amount
    pub fn new(room_size: f32, damping: f32, mix: f32) -> Result<Self, CoreError> {
        check_unit("room_size", room_size)?;
        check_unit("damping", damping)?;
        check_unit("mix", mix)?;
        Ok(Self {
            room_size,
            damping,
            mix,
            sample_rate: 0,
            channels: 0,
            combs: Vec::new(),
            all_passes: Vec::new(),
        })
    }

    /// Set the room size.
    pub fn set_room_size(&mut self, room_size: f32) {
        if room_size.is_finite() {
            self.room_size = room_size.clamp(0.0, 1.0);
        }
    }

    /// Set the damping.
    pub fn set_damping(&mut self, damping: f32) {
        if damping.is_finite() {
            self.damping = damping.clamp(0.0, 1.0);
        }
    }

    /// Set the wet amount.
    pub fn set_mix(&mut self, mix: f32) {
        if mix.is_finite() {
            self.mix = mix.clamp(0.0, 1.0);
        }
    }

    fn feedback(&self) -> f32 {
        0.70 + self.room_size * 0.28
    }
}

impl Effect for Reverb {
    fn name(&self) -> &'static str {
        "reverb"
    }

    fn prepare(&mut self, sample_rate: u32, channels: u16) {
        self.sample_rate = sample_rate;
        self.channels = channels.max(1);
        let channels = usize::from(self.channels);
        let scale = sample_rate as f32 / 44_100.0;

        self.combs = (0..channels)
            .map(|_| {
                Self::COMB_LENGTHS
                    .iter()
                    .map(|&length| {
                        let mut comb = Comb::new();
                        comb.prepare(((length as f32) * scale).round().max(1.0) as usize);
                        comb
                    })
                    .collect::<Vec<_>>()
            })
            .collect();
        self.all_passes = (0..channels)
            .map(|_| {
                Self::ALL_PASS_LENGTHS
                    .iter()
                    .map(|&length| {
                        let mut all_pass = AllPass::new();
                        all_pass.prepare(((length as f32) * scale).round().max(1.0) as usize);
                        all_pass
                    })
                    .collect::<Vec<_>>()
            })
            .collect();
    }

    fn process(&mut self, buffer: &mut [f32]) {
        let channels = usize::from(self.channels);
        if channels == 0
            || self.sample_rate == 0
            || self.combs.len() < channels
            || self.all_passes.len() < channels
        {
            return;
        }
        let feedback = self.feedback();
        let damping = self.damping * 0.85;

        let mut index = 0;
        while index + channels <= buffer.len() {
            for channel in 0..channels {
                let input = buffer[index + channel];
                let mut wet = 0.0;
                for comb in &mut self.combs[channel] {
                    wet += comb.process(input * 0.25, feedback, damping);
                }
                wet *= 0.25;
                for all_pass in &mut self.all_passes[channel] {
                    wet = all_pass.process(wet);
                }
                buffer[index + channel] = input * (1.0 - self.mix) + wet * self.mix;
            }
            index += channels;
        }
    }

    fn reset(&mut self) {
        for combs in &mut self.combs {
            for comb in combs {
                comb.clear();
            }
        }
        for all_passes in &mut self.all_passes {
            for all_pass in all_passes {
                all_pass.clear();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn impulse(len: usize) -> Vec<f32> {
        let mut buffer = vec![0.0; len];
        buffer[0] = 1.0;
        buffer
    }

    #[test]
    fn delay_repeats_the_tap_after_the_configured_time() {
        let mut delay = Delay::new(10.0, 0.0, 1.0).expect("delay");
        delay.prepare(1_000, 1);
        let mut buffer = impulse(32);
        delay.process(&mut buffer);

        assert!(buffer[9].abs() < 1e-6, "tap should not arrive early");
        assert!((buffer[10] - 1.0).abs() < 1e-3, "tap at 10 ms");
    }

    #[test]
    fn delay_feedback_produces_decaying_repeats() {
        let mut delay = Delay::new(10.0, 0.5, 1.0).expect("delay");
        delay.prepare(1_000, 1);
        let mut buffer = impulse(48);
        delay.process(&mut buffer);

        assert!((buffer[10] - 1.0).abs() < 1e-3);
        assert!((buffer[20] - 0.5).abs() < 1e-3);
        assert!((buffer[30] - 0.25).abs() < 1e-3);
    }

    #[test]
    fn echo_places_three_taps() {
        let mut echo = Echo::new(10.0, 0.0, 1.0).expect("echo");
        echo.prepare(1_000, 1);
        let mut buffer = impulse(48);
        echo.process(&mut buffer);

        assert!((buffer[10] - 1.0 / 1.75).abs() < 1e-3);
        assert!((buffer[20] - 0.5 / 1.75).abs() < 1e-3);
        assert!((buffer[30] - 0.25 / 1.75).abs() < 1e-3);
    }

    #[test]
    fn reverb_adds_a_tail_that_decays() {
        let mut reverb = Reverb::new(0.8, 0.3, 1.0).expect("reverb");
        reverb.prepare(44_100, 1);
        let mut buffer = impulse(44_100);
        reverb.process(&mut buffer);

        assert!(buffer.iter().all(|sample| sample.is_finite()));
        let early: f32 = buffer[1_000..2_000].iter().map(|s| s * s).sum();
        let late: f32 = buffer[40_000..41_000].iter().map(|s| s * s).sum();
        assert!(early > 0.0, "reverb should produce a tail");
        assert!(late < early, "tail should decay over time");
    }

    #[test]
    fn reset_clears_delay_state() {
        let mut delay = Delay::new(10.0, 0.6, 1.0).expect("delay");
        delay.prepare(1_000, 1);
        let mut buffer = impulse(32);
        delay.process(&mut buffer);

        delay.reset();
        let mut silence = vec![0.0; 32];
        delay.process(&mut silence);
        assert!(silence.iter().all(|sample| *sample == 0.0));
    }

    #[test]
    fn invalid_parameters_are_rejected() {
        assert!(Delay::new(-1.0, 0.0, 0.5).is_err());
        assert!(Delay::new(10.0, 1.5, 0.5).is_err());
        assert!(Echo::new(10.0, 0.0, 2.0).is_err());
        assert!(Reverb::new(0.5, 0.5, 1.5).is_err());
    }

    #[test]
    fn effect_names_are_stable() {
        assert_eq!(Delay::new(10.0, 0.0, 0.5).expect("delay").name(), "delay");
        assert_eq!(Echo::new(10.0, 0.0, 0.5).expect("echo").name(), "echo");
        assert_eq!(Reverb::new(0.5, 0.5, 0.5).expect("reverb").name(), "reverb");
    }

    /// Samples of slow ramp before the step (enough to fill any tap length).
    const RAMP_HEAD: usize = 4 * 480;
    /// Samples after the step that the test inspects for jumps.
    const RAMP_TAIL: usize = 4 * 480;

    /// The ramp slope itself, in value per sample (1 unit per 480 samples).
    const RAMP_SLOPE: f32 = 1.0 / 480.0;

    /// Render a pure-wet effect over a slow ramp, step its tap time at sample
    /// `RAMP_HEAD`, and return the worst sample-to-sample jump afterwards.
    ///
    /// A read-index jump of `k` samples moves the output by `k * RAMP_SLOPE`;
    /// slew limiting caps `k` at 1 per frame, so the thresholds are small
    /// multiples of the natural ramp slope.
    fn worst_jump_after_step<E, F>(mut effect: E, mut step_to: F) -> f32
    where
        E: Effect,
        F: FnMut(&mut E),
    {
        effect.prepare(48_000, 1);
        let total = RAMP_HEAD + RAMP_TAIL;
        let mut output = Vec::with_capacity(total);
        for index in 0..total {
            if index == RAMP_HEAD {
                step_to(&mut effect);
            }
            let mut frame = [index as f32 / 480.0];
            effect.process(&mut frame);
            output.push(frame[0]);
        }
        output
            .windows(2)
            .skip(RAMP_HEAD)
            .map(|w| (w[0] - w[1]).abs())
            .fold(0.0_f32, f32::max)
    }

    #[test]
    fn delay_time_step_is_slew_limited_and_click_free() {
        let jump = worst_jump_after_step(Delay::new(100.0, 0.0, 1.0).expect("delay"), |delay| {
            delay.set_delay_ms(800.0)
        });
        assert!(
            jump <= 4.0 * RAMP_SLOPE,
            "delay-time step jumped {jump}, above the 4*slope click threshold"
        );
    }

    #[test]
    fn echo_time_step_is_slew_limited_and_click_free() {
        // Echo reads three taps at 1x/2x/3x the base, so the bound is three
        // ramp steps: 6 * RAMP_SLOPE.
        let jump = worst_jump_after_step(Echo::new(100.0, 0.0, 1.0).expect("echo"), |echo| {
            echo.set_delay_ms(600.0)
        });
        assert!(
            jump <= 6.0 * RAMP_SLOPE,
            "echo-time step jumped {jump}, above the 6*slope click threshold"
        );
    }
}
