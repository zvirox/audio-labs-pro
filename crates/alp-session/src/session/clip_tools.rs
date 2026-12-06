//! Per-clip and per-track editing tools for `EditSession`.
//!
//! Split out of `session/operations.rs` (2026-12-06); every method stays on
//! `EditSession`, so the public API is unchanged.

use alp_core::{
    ClipId, EnvelopePoint, FrameRange, MoveClip, SetClipEnvelope, SetClipFades, TrackId, TrimClip,
    frames_to_secs, secs_to_frames,
};
use alp_dsp::{SpectrogramConfig, SpectrogramData, SpectrogramEngine};

use crate::timeline::{SpectralSelectionDto, TimelinePanPointDto, TrackViewMode};

use super::EditSession;

impl EditSession {
    /// Move a clip to a target track and start position in seconds.
    pub fn move_clip_by_id(
        &mut self,
        clip_id_str: &str,
        target_track_id_str: &str,
        new_start_secs: f64,
    ) -> Result<(), String> {
        let clip_id: ClipId = clip_id_str
            .parse()
            .map_err(|e| format!("invalid clip id: {e}"))?;
        let target_track_id: TrackId = target_track_id_str
            .parse()
            .map_err(|e| format!("invalid track id: {e}"))?;

        let rate = self.project.sample_rate;
        let timeline_start = secs_to_frames(new_start_secs.max(0.0), rate);

        let target_track = self
            .project
            .track(target_track_id)
            .ok_or_else(|| format!("target track '{target_track_id_str}' not found"))?;

        let target_index = target_track
            .clips
            .iter()
            .filter(|c| c.id != clip_id)
            .position(|c| c.timeline_start > timeline_start)
            .unwrap_or_else(|| {
                target_track
                    .clips
                    .iter()
                    .filter(|c| c.id != clip_id)
                    .count()
            });

        if self.run(
            Box::new(MoveClip::new(
                clip_id,
                target_track_id,
                target_index,
                timeline_start,
            )),
            "Move clip",
        ) {
            self.selected_clip = Some(clip_id);
            Ok(())
        } else {
            Err(self.status.clone())
        }
    }

    /// Trim clip boundaries non-destructively within source constraints.
    pub fn trim_clip_by_id(
        &mut self,
        clip_id_str: &str,
        new_start_secs: f64,
        new_duration_secs: f64,
    ) -> Result<(), String> {
        let clip_id: ClipId = clip_id_str
            .parse()
            .map_err(|e| format!("invalid clip id: {e}"))?;

        let (_, clip) = self
            .project
            .clip(clip_id)
            .ok_or_else(|| format!("clip '{clip_id_str}' not found"))?;

        let rate = self.project.sample_rate;
        let source_id = clip.source_id;
        let source = self
            .project
            .source(source_id)
            .ok_or_else(|| format!("source '{source_id}' not found"))?;

        let new_start_frame = secs_to_frames(new_start_secs.max(0.0), rate);
        let new_len_frames = secs_to_frames(new_duration_secs.max(0.01), rate).max(1);

        let start_delta = new_start_frame as i64 - clip.timeline_start as i64;
        let new_source_start =
            (clip.source_range.start as i64 + start_delta).clamp(0, source.frames as i64) as u64;
        let new_source_end = (new_source_start + new_len_frames).min(source.frames);

        if new_source_end <= new_source_start {
            return Err("trim results in empty or invalid range".into());
        }

        let new_range = FrameRange::new(new_source_start, new_source_end)
            .map_err(|e| format!("invalid frame range: {e}"))?;

        if self.run(
            Box::new(TrimClip::new(clip_id, new_range, new_start_frame)),
            "Trim clip",
        ) {
            self.selected_clip = Some(clip_id);
            Ok(())
        } else {
            Err(self.status.clone())
        }
    }

    /// Set linear fade-in and fade-out durations in seconds.
    pub fn set_clip_fades_by_id(
        &mut self,
        clip_id_str: &str,
        fade_in_secs: f64,
        fade_out_secs: f64,
    ) -> Result<(), String> {
        let clip_id: ClipId = clip_id_str
            .parse()
            .map_err(|e| format!("invalid clip id: {e}"))?;

        let (_, clip) = self
            .project
            .clip(clip_id)
            .ok_or_else(|| format!("clip '{clip_id_str}' not found"))?;

        let rate = self.project.sample_rate;
        let fade_in = secs_to_frames(fade_in_secs.max(0.0), rate);
        let fade_out = secs_to_frames(fade_out_secs.max(0.0), rate);

        let max_fades = clip.len();
        let total = fade_in.saturating_add(fade_out);
        let (fi, fo) = if total > max_fades && total > 0 {
            let scale = max_fades as f64 / total as f64;
            (
                (fade_in as f64 * scale) as u64,
                (fade_out as f64 * scale) as u64,
            )
        } else {
            (fade_in, fade_out)
        };

        if self.run(
            Box::new(SetClipFades::new(clip_id, fi, fo)),
            "Set clip fades",
        ) {
            Ok(())
        } else {
            Err(self.status.clone())
        }
    }

    /// Set volume envelope control points for a clip.
    pub fn set_clip_envelope_by_id(
        &mut self,
        clip_id_str: &str,
        points: Vec<(f64, f32)>,
    ) -> Result<(), String> {
        let clip_id: ClipId = clip_id_str
            .parse()
            .map_err(|e| format!("invalid clip id: {e}"))?;

        let (_, clip) = self
            .project
            .clip(clip_id)
            .ok_or_else(|| format!("clip '{clip_id_str}' not found"))?;

        let rate = self.project.sample_rate;
        let mut envelope = Vec::new();
        for (offset_secs, gain) in points {
            let frame = secs_to_frames(offset_secs.max(0.0), rate).min(clip.len());
            envelope.push(EnvelopePoint {
                frame,
                gain: gain.max(0.0),
            });
        }
        envelope.sort_by_key(|p| p.frame);
        envelope.dedup_by_key(|p| p.frame);

        if self.run(
            Box::new(SetClipEnvelope::new(clip_id, envelope)),
            "Set clip envelope",
        ) {
            Ok(())
        } else {
            Err(self.status.clone())
        }
    }

    /// Set visualization mode for a track by ID.
    pub fn set_track_view_mode_by_id(
        &mut self,
        track_id_str: &str,
        view_mode_str: &str,
    ) -> Result<(), String> {
        let track_id: TrackId = track_id_str
            .parse()
            .map_err(|e| format!("invalid track id: {e}"))?;

        if !self.project.tracks.iter().any(|t| t.id == track_id) {
            return Err(format!("track '{track_id_str}' not found"));
        }

        let mode = match view_mode_str.to_lowercase().as_str() {
            "waveform" => TrackViewMode::Waveform,
            "spectrogram" => TrackViewMode::Spectrogram,
            "split" => TrackViewMode::Split,
            other => {
                return Err(format!(
                    "unknown view mode '{other}' (expected 'waveform', 'spectrogram', or 'split')"
                ));
            }
        };

        self.track_view_modes.insert(track_id, mode);
        self.bump_revision();
        Ok(())
    }

    /// Set 2D time-frequency spectral selection for a track by ID.
    pub fn set_spectral_selection_by_id(
        &mut self,
        track_id_str: &str,
        selection: Option<SpectralSelectionDto>,
    ) -> Result<(), String> {
        let track_id: TrackId = track_id_str
            .parse()
            .map_err(|e| format!("invalid track id: {e}"))?;

        if !self.project.tracks.iter().any(|t| t.id == track_id) {
            return Err(format!("track '{track_id_str}' not found"));
        }

        if let Some(sel) = selection {
            self.track_spectral_selections.insert(track_id, sel);
        } else {
            self.track_spectral_selections.remove(&track_id);
        }
        self.bump_revision();
        Ok(())
    }

    /// Set pan automation envelope for a clip by ID.
    pub fn set_clip_pan_envelope_by_id(
        &mut self,
        clip_id_str: &str,
        points: Vec<(f64, f32)>,
    ) -> Result<(), String> {
        let clip_id: ClipId = clip_id_str
            .parse()
            .map_err(|e| format!("invalid clip id: {e}"))?;

        let (_, clip) = self
            .project
            .clip(clip_id)
            .ok_or_else(|| format!("clip '{clip_id_str}' not found"))?;

        let max_duration = frames_to_secs(clip.len(), self.project.sample_rate);
        let mut pan_points = Vec::new();
        for (offset_secs, pan) in points {
            let offset = offset_secs.clamp(0.0, max_duration);
            let clamped_pan = pan.clamp(-1.0, 1.0);
            pan_points.push(TimelinePanPointDto {
                offset_secs: offset,
                pan: clamped_pan,
            });
        }
        pan_points.sort_by(|a, b| a.offset_secs.total_cmp(&b.offset_secs));
        pan_points.dedup_by(|a, b| (a.offset_secs - b.offset_secs).abs() < 1e-5);

        self.clip_pan_envelopes.insert(clip_id, pan_points);
        self.bump_revision();
        Ok(())
    }

    /// Slip edit a clip: adjusts source audio offset by delta_secs while keeping timeline position fixed.
    pub fn slip_clip_by_id(&mut self, clip_id_str: &str, delta_secs: f64) -> Result<(), String> {
        let clip_id: ClipId = clip_id_str
            .parse()
            .map_err(|e| format!("invalid clip id: {e}"))?;

        let (_, clip) = self
            .project
            .clip(clip_id)
            .ok_or_else(|| format!("clip '{clip_id_str}' not found"))?;

        let source = self
            .project
            .source(clip.source_id)
            .ok_or_else(|| format!("source '{}' not found", clip.source_id))?;

        let max_source_secs = frames_to_secs(source.frames, self.project.sample_rate);
        let clip_len_secs = frames_to_secs(clip.len(), self.project.sample_rate);
        let max_slip = (max_source_secs - clip_len_secs).max(0.0);

        let current_offset = self.clip_slip_offsets.get(&clip_id).copied().unwrap_or(0.0);
        let new_offset = (current_offset + delta_secs).clamp(0.0, max_slip);

        self.clip_slip_offsets.insert(clip_id, new_offset);
        self.bump_revision();
        Ok(())
    }

    /// Compute high-resolution Short-Time Fourier Transform (STFT) spectrogram for a clip.
    pub fn compute_clip_spectrogram_by_id(
        &self,
        clip_id_str: &str,
        config: Option<SpectrogramConfig>,
    ) -> Result<SpectrogramData, String> {
        let clip_id: ClipId = clip_id_str
            .parse()
            .map_err(|e| format!("invalid clip id: {e}"))?;

        let (_, clip) = self
            .project
            .clip(clip_id)
            .ok_or_else(|| format!("clip '{clip_id_str}' not found"))?;

        let source_audio = self.audio.get(&clip.source_id).ok_or_else(|| {
            format!(
                "audio source {} not found for clip {}",
                clip.source_id, clip_id_str
            )
        })?;

        let sample_rate = source_audio.sample_rate();
        let channels = source_audio.channels() as usize;
        let all_samples = source_audio.samples();

        let slip_offset = self.clip_slip_offsets.get(&clip_id).copied().unwrap_or(0.0);
        let slip_frames = (slip_offset * sample_rate as f64).round() as i64;
        let start_frame = ((clip.source_range.start as i64 + slip_frames).max(0)) as usize;
        let duration_frames = clip.len() as usize;
        let end_frame = (start_frame + duration_frames).min(source_audio.frames() as usize);

        if start_frame >= end_frame {
            return Err("clip has empty or out-of-bounds source range".into());
        }

        let actual_frames = end_frame - start_frame;
        let mut mono_samples = Vec::with_capacity(actual_frames);

        if channels <= 1 {
            mono_samples.extend_from_slice(&all_samples[start_frame..end_frame]);
        } else {
            for f in start_frame..end_frame {
                let mut sum = 0.0f32;
                for ch in 0..channels {
                    sum += all_samples[f * channels + ch];
                }
                mono_samples.push(sum / channels as f32);
            }
        }

        let cfg = config.unwrap_or_default();
        let engine = SpectrogramEngine::new(cfg).map_err(|e| e.to_string())?;
        engine
            .compute(&mono_samples, sample_rate)
            .map_err(|e| e.to_string())
    }
}
