//! Pitch shifting without changing duration.
//!
//! A shift is performed by resampling the buffer at `rate / ratio` (which
//! shortens it and raises the pitch by `ratio`), reinterpreting the samples at
//! the original rate, then restoring the original duration with WSOLA
//! [`time_stretch`]. Everything runs offline; no audio callback is involved.
//!
//! **Formant caveat:** resampling shifts the spectral envelope with the pitch,
//! so formants move too. At small shifts (a few semitones) this is inaudible on
//! most voices; at large shifts the result is the familiar "chipmunk"/"slow
//! voice" colouration, unlike a formant-preserving phase-vocoder shifter.
//! `pitch_shift` keeps the resample+WSOLA method by design; consumers who need
//! formant-preserving pitch correction should post-process with an EQ bed.

use crate::error::MediaError;
use crate::pcm::PcmBuffer;
use crate::resample::resample;
use crate::time_stretch::time_stretch;

/// Maximum absolute shift, in semitones.
const MAX_SEMITONES: f32 = 24.0;
/// WSOLA analysis frame length; shorter buffers cannot restore duration.
const WSOLA_FRAME: u64 = 2_048;

/// Shift the pitch of a buffer by `semitones`, preserving its duration.
///
/// Positive values raise the pitch, negative values lower it. Shifts smaller
/// than 0.01 semitones return a copy.
pub fn pitch_shift(buffer: &PcmBuffer, semitones: f32) -> Result<PcmBuffer, MediaError> {
    if !semitones.is_finite() || !(-MAX_SEMITONES..=MAX_SEMITONES).contains(&semitones) {
        return Err(MediaError::Encode(format!(
            "invalid pitch shift {semitones} semitones; expected -24..=24"
        )));
    }
    if semitones.abs() < 0.01 || buffer.frames() == 0 {
        return Ok(buffer.clone());
    }

    let ratio = 2f32.powf(semitones / 12.0);
    let target_rate = ((buffer.sample_rate() as f32) / ratio).round().max(1.0) as u32;
    if target_rate == buffer.sample_rate() {
        return Ok(buffer.clone());
    }

    // Resample to rate / ratio: same waveform, fewer (or more) samples.
    let resampled = resample(buffer, target_rate)?;
    // Reinterpret those samples at the original rate: duration is divided by
    // the ratio and the pitch is multiplied by it.
    let sped = PcmBuffer::new(
        buffer.sample_rate(),
        buffer.channels(),
        resampled.into_samples(),
    )?;
    // Stretch the shortened signal back to the original duration.
    let stretched = time_stretch(&sped, ratio)?;
    if buffer.frames() < WSOLA_FRAME {
        return Ok(stretched);
    }

    // WSOLA quantises its output to whole synthesis hops, so snap the result
    // back to the input frame count (padding or trimming the tail).
    let channels = usize::from(buffer.channels());
    let mut samples = stretched.into_samples();
    if let Some(target) = usize::try_from(buffer.frames())
        .ok()
        .and_then(|frames| frames.checked_mul(channels))
    {
        samples.resize(target, 0.0);
    }
    PcmBuffer::new(buffer.sample_rate(), buffer.channels(), samples)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sine(sample_rate: u32, channels: u16, seconds: f64, frequency: f32) -> PcmBuffer {
        let frames = (seconds * f64::from(sample_rate)).round() as usize;
        let mut samples = Vec::with_capacity(frames * usize::from(channels));
        for frame in 0..frames {
            let value =
                (std::f32::consts::TAU * frequency * frame as f32 / sample_rate as f32).sin() * 0.5;
            for _ in 0..channels {
                samples.push(value);
            }
        }
        PcmBuffer::new(sample_rate, channels, samples).expect("buffer")
    }

    fn zero_crossings(buffer: &PcmBuffer) -> usize {
        let channels = usize::from(buffer.channels());
        let samples = buffer.samples();
        let frames = samples.len() / channels;
        let mut crossings = 0;
        for frame in 1..frames {
            let previous = samples[(frame - 1) * channels];
            let current = samples[frame * channels];
            if (previous < 0.0 && current >= 0.0) || (previous >= 0.0 && current < 0.0) {
                crossings += 1;
            }
        }
        crossings
    }

    #[test]
    fn zero_semitones_returns_a_copy() {
        let buffer = sine(48_000, 1, 0.1, 440.0);
        let shifted = pitch_shift(&buffer, 0.0).expect("shift");
        assert_eq!(shifted.samples(), buffer.samples());
    }

    #[test]
    fn an_octave_up_doubles_the_frequency_and_keeps_duration() {
        let buffer = sine(48_000, 1, 0.5, 440.0);
        let shifted = pitch_shift(&buffer, 12.0).expect("shift");

        let ratio = zero_crossings(&shifted) as f32 / zero_crossings(&buffer) as f32;
        assert!(
            (1.7..=2.3).contains(&ratio),
            "expected about 2x zero crossings, got {ratio}"
        );
        let duration_ratio = shifted.duration_secs() / buffer.duration_secs();
        assert!(
            (0.99..=1.01).contains(&duration_ratio),
            "duration should be preserved, got {duration_ratio}"
        );
    }

    #[test]
    fn an_octave_down_halves_the_frequency() {
        let buffer = sine(48_000, 1, 0.5, 880.0);
        let shifted = pitch_shift(&buffer, -12.0).expect("shift");

        let ratio = zero_crossings(&shifted) as f32 / zero_crossings(&buffer) as f32;
        assert!(
            (0.4..=0.6).contains(&ratio),
            "expected about 0.5x zero crossings, got {ratio}"
        );
    }

    #[test]
    fn invalid_shifts_are_rejected() {
        let buffer = sine(48_000, 1, 0.1, 440.0);
        assert!(pitch_shift(&buffer, 25.0).is_err());
        assert!(pitch_shift(&buffer, -25.0).is_err());
        assert!(pitch_shift(&buffer, f32::NAN).is_err());
    }
}
