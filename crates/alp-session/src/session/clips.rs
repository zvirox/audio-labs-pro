//! Clip editing operations for `EditSession`.
//!
//! Split out of `session/operations.rs` (2026-12-06); every method stays on
//! `EditSession`, so the public API is unchanged.

use std::collections::BTreeMap;

use alp_core::{
    ClipId, CrossfadeClips, DuplicateClip, EnvelopePoint, FrameRange, NormalizeClip,
    SetClipEnvelope, SetClipFades, SetClipGain, SetClipInverted, SetClipReversed, SplitClip,
    TrimClip, frames_to_secs, secs_to_frames,
};

use super::{EditSession, NORMALIZE_TARGET};

impl EditSession {
    /// Move the selected clip to the next track below it.
    pub fn move_selected_clip_to_next_track(&mut self) -> bool {
        let Some(id) = self.selected_clip else {
            self.status = "Select a clip first".into();
            return false;
        };
        let Some((track, clip)) = self.project.clip(id) else {
            return false;
        };
        let source_track_id = track.id;
        let Some(source_index) = self
            .project
            .tracks
            .iter()
            .position(|track| track.id == source_track_id)
        else {
            return false;
        };
        let target_index = source_index + 1;
        if target_index >= self.project.tracks.len() {
            self.status = "Selected clip is already on the last track".into();
            return false;
        }
        let target_track = self.project.tracks[target_index].id;
        self.run(
            Box::new(alp_core::MoveClip::new(
                id,
                target_track,
                0,
                clip.timeline_start,
            )),
            "Move clip",
        )
    }

    /// Move the selected clip to the previous track above it.
    pub fn move_selected_clip_to_prev_track(&mut self) -> bool {
        let Some(id) = self.selected_clip else {
            self.status = "Select a clip first".into();
            return false;
        };
        let Some((track, clip)) = self.project.clip(id) else {
            return false;
        };
        let source_track_id = track.id;
        let Some(source_index) = self
            .project
            .tracks
            .iter()
            .position(|track| track.id == source_track_id)
        else {
            return false;
        };
        if source_index == 0 {
            self.status = "Selected clip is already on the first track".into();
            return false;
        }
        let target_track = self.project.tracks[source_index - 1].id;
        self.run(
            Box::new(alp_core::MoveClip::new(
                id,
                target_track,
                0,
                clip.timeline_start,
            )),
            "Move clip",
        )
    }

    /// Crossfade the selected clip into its adjacent following clip on the same track.
    pub fn crossfade_selected(&mut self, overlap_seconds: f32) -> bool {
        let Some(clip_id) = self.selected_clip else {
            self.status = "Select a clip first".into();
            return false;
        };
        let Some(track) = self.project.track_of_clip(clip_id).cloned() else {
            return false;
        };
        let clips = track.clips.clone();
        let Some(index) = clips.iter().position(|clip| clip.id == clip_id) else {
            return false;
        };
        let Some(right) = clips.get(index + 1) else {
            self.status = "Selected clip needs a following clip".into();
            return false;
        };
        let left = &clips[index];
        let overlap = (overlap_seconds * self.project.sample_rate as f32)
            .round()
            .clamp(1.0, (left.len() as f32).min(right.len() as f32)) as u64;
        self.run(
            Box::new(CrossfadeClips::new(clip_id, right.id, overlap)),
            "Crossfade",
        )
    }

    /// Lower the selected clip's envelope over the selection.
    pub fn dip_selection(&mut self) {
        let Some(id) = self.selected_clip else {
            self.status = "Select a clip first".into();
            return;
        };
        let Some(clip) = self.clip(id).cloned() else {
            self.status = "Selected clip no longer exists".into();
            return;
        };
        let range = self.selection.range();
        if range.is_empty() {
            self.status = "Select a range inside the clip".into();
            return;
        }
        let start = range.start.max(clip.timeline_start) - clip.timeline_start;
        let end = range.end.min(self.project.clip_timeline_end(&clip)) - clip.timeline_start;
        if end <= start {
            self.status = "Selection does not overlap the selected clip".into();
            return;
        }
        let len = clip.len();
        let mut points = BTreeMap::new();
        points.insert(0, 1.0);
        if start > 1 {
            points.insert(start - 1, 1.0);
        }
        points.insert(start, 0.15);
        points.insert(end.min(len), 0.15);
        if end < len {
            points.insert((end + 1).min(len), 1.0);
            points.insert(len, 1.0);
        }
        let envelope = points
            .into_iter()
            .map(|(frame, gain)| EnvelopePoint { frame, gain })
            .collect();
        if self.run(Box::new(SetClipEnvelope::new(id, envelope)), "Dip envelope") {
            self.status = format!(
                "Envelope dip {:.2}s",
                frames_to_secs(end - start, self.project.sample_rate)
            );
        }
    }

    /// Clear the selected clip's envelope.
    pub fn reset_envelope(&mut self) {
        let Some(id) = self.selected_clip else {
            self.status = "Select a clip first".into();
            return;
        };
        self.run(
            Box::new(SetClipEnvelope::new(id, Vec::new())),
            "Reset envelope",
        );
    }

    /// Trim the selected clip to the overlapping part of the selection.
    pub fn trim(&mut self) {
        let Some(id) = self.selected_clip else {
            self.status = "Select a clip first".into();
            return;
        };
        let Some(clip) = self.clip(id).cloned() else {
            self.status = "Selected clip no longer exists".into();
            return;
        };
        let range = self.selection.range();
        if range.is_empty() {
            self.status = "Select a range inside the clip".into();
            return;
        }
        let start = range.start.max(clip.timeline_start);
        let end = range.end.min(self.project.clip_timeline_end(&clip));
        if end <= start {
            self.status = "Selection does not overlap the selected clip".into();
            return;
        }
        let offset_start = start - clip.timeline_start;
        let offset_end = end - clip.timeline_start;
        let (source_start, source_end) = if clip.reversed {
            (
                clip.source_range.end - offset_end,
                clip.source_range.end - offset_start,
            )
        } else {
            (
                clip.source_range.start + offset_start,
                clip.source_range.start + offset_end,
            )
        };
        let Ok(source_range) = FrameRange::new(source_start, source_end) else {
            self.status = "Trim range is invalid".into();
            return;
        };
        self.run(
            Box::new(TrimClip::new(id, source_range, start)),
            "Trim clip",
        );
    }

    /// Split the selected clip at the selection cursor.
    pub fn split(&mut self) {
        let Some(id) = self.selected_clip else {
            self.status = "Select a clip first".into();
            return;
        };
        let Some(clip) = self.clip(id).cloned() else {
            self.status = "Selected clip no longer exists".into();
            return;
        };
        let cursor = self.selection.cursor();
        if cursor <= clip.timeline_start {
            self.status = "Place the cursor inside the selected clip".into();
            return;
        }
        let offset = cursor - clip.timeline_start;
        if offset >= clip.len() {
            self.status = "Cursor is past the selected clip".into();
            return;
        }
        let right = ClipId::new();
        if self.run(Box::new(SplitClip::new(id, offset, right)), "Split clip") {
            self.selected_clip = Some(right);
        }
    }

    /// Split an addressed clip for an attached automation client.
    pub fn split_clip_at(&mut self, clip_id: &str, split_secs: f64) -> Result<(), String> {
        let id: ClipId = clip_id
            .parse()
            .map_err(|error| format!("invalid clip id: {error}"))?;
        let (_, clip) = self
            .project
            .clip(id)
            .ok_or_else(|| format!("clip '{clip_id}' not found"))?;
        let rate = self.project.sample_rate;
        let split_frame = secs_to_frames(split_secs, rate);
        if !split_secs.is_finite()
            || split_frame <= clip.timeline_start
            || split_frame >= clip.timeline_end()
        {
            return Err(format!(
                "split position must be inside [{:.6}s, {:.6}s]",
                frames_to_secs(clip.timeline_start, rate),
                frames_to_secs(clip.timeline_end(), rate)
            ));
        }
        let offset = split_frame - clip.timeline_start;
        let right = ClipId::new();
        if !self.run(Box::new(SplitClip::new(id, offset, right)), "AI split clip") {
            return Err(self.status.clone());
        }
        self.selected_clip = Some(right);
        Ok(())
    }

    /// Duplicate the selected clip immediately after it.
    pub fn duplicate(&mut self) {
        let Some(id) = self.selected_clip else {
            self.status = "Select a clip first".into();
            return;
        };
        let Some(clip) = self.clip(id).cloned() else {
            self.status = "Selected clip no longer exists".into();
            return;
        };
        let new_id = ClipId::new();
        let offset = self.project.clip_timeline_len(&clip);
        if self.run(
            Box::new(DuplicateClip::new(id, new_id, offset)),
            "Duplicate clip",
        ) {
            self.selected_clip = Some(new_id);
        }
    }

    /// Normalize the selected clip to -0.18 dBFS.
    pub fn normalize(&mut self) {
        let Some(id) = self.selected_clip else {
            self.status = "Select a clip first".into();
            return;
        };
        self.run(
            Box::new(NormalizeClip::new(id, NORMALIZE_TARGET)),
            "Normalize",
        );
    }

    /// Toggle reverse playback on the selected clip.
    pub fn toggle_reverse(&mut self) {
        let Some(id) = self.selected_clip else {
            self.status = "Select a clip first".into();
            return;
        };
        let reversed = self.clip(id).is_some_and(|clip| !clip.reversed);
        self.run(Box::new(SetClipReversed::new(id, reversed)), "Reverse clip");
    }

    /// Toggle phase inversion on the selected clip.
    pub fn toggle_invert(&mut self) {
        let Some(id) = self.selected_clip else {
            self.status = "Select a clip first".into();
            return;
        };
        let inverted = self.clip(id).is_some_and(|clip| !clip.inverted);
        self.run(Box::new(SetClipInverted::new(id, inverted)), "Invert clip");
    }

    /// Set selected clip gain from a `0.0..=2.0` control.
    pub fn set_gain(&mut self, gain: f32) {
        let Some(id) = self.selected_clip else {
            return;
        };
        self.run(
            Box::new(SetClipGain::new(id, gain.clamp(0.0, 2.0))),
            "Set gain",
        );
    }

    /// Set fades as fractions of the selected clip length.
    pub fn set_fades(&mut self, fade_in: f32, fade_out: f32) {
        let Some(id) = self.selected_clip else {
            return;
        };
        let Some(clip) = self.clip(id).cloned() else {
            return;
        };
        let len = clip.len();
        let fade_in = (fade_in.clamp(0.0, 1.0) as f64 * len as f64).round() as u64;
        let fade_out = (fade_out.clamp(0.0, 1.0) as f64 * len as f64).round() as u64;
        let fade_out = fade_out.min(len.saturating_sub(fade_in));
        self.run(
            Box::new(SetClipFades::new(id, fade_in, fade_out)),
            "Set fades",
        );
    }
}
