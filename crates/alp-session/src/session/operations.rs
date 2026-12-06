//! Timeline, track, and clip editing operations for `EditSession`.

use alp_core::{
    AddTrack, ClipId, DeleteRange, FrameRange, PasteClips, RemoveClip, Selection, SetMasterGain,
    SetTrackArm, SetTrackGain, SetTrackMuted, SetTrackPan, SetTrackSolo, SilenceRange, Track,
    TrackId, copy_range, frames_to_secs, secs_to_frames,
};

use super::{EditSession, clear_attached_context, short_id};

impl EditSession {
    /// Track count in the project.
    #[must_use]
    pub fn track_count(&self) -> usize {
        self.project.tracks.len()
    }

    /// Read-only slice of all tracks.
    #[must_use]
    pub fn tracks(&self) -> &[Track] {
        &self.project.tracks
    }

    /// Append a track through the same undo stack used by human edits.
    pub fn add_track(&mut self, name: &str) -> Result<alp_api::TrackSummary, String> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 128 {
            return Err("track name must contain 1-128 characters".into());
        }
        let id = TrackId::new();
        let index = self.project.tracks.len();
        let track = Track::new(id, name);
        if !self.run(Box::new(AddTrack::new(track, index)), "AI add track") {
            return Err(self.status.clone());
        }
        let track = &self.project.tracks[index];
        Ok(alp_api::TrackSummary {
            id: track.id.to_string(),
            name: track.name.clone(),
            index,
            gain: track.gain,
            pan: track.pan,
            muted: track.muted,
            solo: track.solo,
            armed: track.armed,
            clip_count: track.clips.len(),
        })
    }

    /// Current master gain.
    #[must_use]
    pub fn master_gain(&self) -> f32 {
        self.project.master_gain.clamp(0.0, 4.0)
    }

    /// Set master gain.
    pub fn set_master_gain(&mut self, gain: f32) {
        self.run(
            Box::new(SetMasterGain::new(gain.clamp(0.0, 4.0))),
            "Set master gain",
        );
    }

    /// Set track gain for the track at `track_index`.
    pub fn set_track_gain(&mut self, track_index: usize, gain: f32) {
        if let Some(track) = self.project.tracks.get(track_index) {
            let id = track.id;
            self.run(
                Box::new(SetTrackGain::new(id, gain.clamp(0.0, 2.0))),
                "Set track gain",
            );
        }
    }

    /// Set track pan for the track at `track_index`.
    pub fn set_track_pan(&mut self, track_index: usize, pan: f32) {
        if let Some(track) = self.project.tracks.get(track_index) {
            let id = track.id;
            self.run(
                Box::new(SetTrackPan::new(id, pan.clamp(-1.0, 1.0))),
                "Set track pan",
            );
        }
    }

    /// Toggle track mute state.
    pub fn toggle_track_mute(&mut self, track_index: usize) {
        if let Some(track) = self.project.tracks.get(track_index) {
            let id = track.id;
            self.run(
                Box::new(SetTrackMuted::new(id, !track.muted)),
                "Toggle mute",
            );
        }
    }

    /// Toggle track solo state.
    pub fn toggle_track_solo(&mut self, track_index: usize) {
        if let Some(track) = self.project.tracks.get(track_index) {
            let id = track.id;
            self.run(Box::new(SetTrackSolo::new(id, !track.solo)), "Toggle solo");
        }
    }

    /// Toggle track armed state for recording.
    pub fn toggle_track_arm(&mut self, track_index: usize) {
        if let Some(track) = self.project.tracks.get(track_index) {
            let id = track.id;
            self.run(Box::new(SetTrackArm::new(id, !track.armed)), "Toggle arm");
        }
    }

    /// Select a clip and make its timeline range the edit selection.
    pub fn select_clip(&mut self, id: ClipId) {
        let Some((_, clip)) = self.project.clip(id) else {
            self.status = "Clip is no longer present".into();
            return;
        };
        self.selected_clip = Some(id);
        let end = self.project.clip_timeline_end(clip);
        self.selection = Selection::between(self.track_id, clip.timeline_start, end, 1);
        self.status = format!("Selected clip {}", short_id(id));
    }

    /// Set the selection from seconds, clamped to the timeline.
    pub fn set_selection(&mut self, start: f64, end: f64) {
        let duration = self.duration_secs().max(0.001);
        let start = start.clamp(0.0, duration);
        let end = end.clamp(0.0, duration);
        self.selection = Selection::between(
            self.track_id,
            secs_to_frames(start, self.project.sample_rate),
            secs_to_frames(end, self.project.sample_rate),
            1,
        );
        self.status = format!(
            "Selection {:.2}s → {:.2}s",
            frames_to_secs(self.selection.range().start, self.project.sample_rate),
            frames_to_secs(self.selection.range().end, self.project.sample_rate)
        );
    }

    /// Copy the current selection.
    pub fn copy(&mut self) {
        match copy_range(&self.project, self.track_id, self.selection.range()) {
            Ok(clipboard) => {
                self.status = format!(
                    "Copied {} clip(s) · {:.2}s",
                    clipboard.len(),
                    frames_to_secs(clipboard.frames(), self.project.sample_rate)
                );
                self.clipboard = clipboard;
            }
            Err(error) => self.status = error.to_string(),
        }
    }

    /// Cut the current selection: copy then delete with ripple.
    pub fn cut(&mut self) {
        self.copy();
        if self.clipboard.is_empty() {
            return;
        }
        let range = self.selection.range();
        self.run(
            Box::new(DeleteRange::new(self.track_id, range, true)),
            "Cut selection",
        );
    }

    /// Paste the clipboard at the selection start.
    pub fn paste(&mut self) {
        if self.clipboard.is_empty() {
            self.status = "Clipboard is empty".into();
            return;
        }
        let at = self.selection.range().start;
        self.run(
            Box::new(PasteClips::new(
                self.track_id,
                at,
                self.clipboard.fragments(),
            )),
            "Paste",
        );
        self.selected_clip = None;
    }

    /// Delete the selection, or the selected clip when the range is collapsed.
    pub fn delete(&mut self, ripple: bool) {
        if self.selection.is_empty()
            && let Some(id) = self.selected_clip
        {
            self.run(Box::new(RemoveClip::new(id)), "Delete clip");
            self.selected_clip = None;
            return;
        }
        let range = self.selection.range();
        self.run(
            Box::new(DeleteRange::new(self.track_id, range, ripple)),
            "Delete selection",
        );
    }

    /// Delete an explicit frame range on the active track (with or without ripple).
    pub fn delete_range(&mut self, range: FrameRange, ripple: bool) {
        self.run(
            Box::new(DeleteRange::new(self.track_id, range, ripple)),
            if ripple {
                "Ripple delete range"
            } else {
                "Delete range"
            },
        );
    }

    /// Replace the selection with silence, keeping later clips in place.
    pub fn silence(&mut self) {
        let range = self.selection.range();
        self.run(
            Box::new(SilenceRange::new(self.track_id, range)),
            "Silence selection",
        );
    }

    /// Undo the last command.
    pub fn undo(&mut self) {
        clear_attached_context(&self.attached_context);
        match self.stack.undo(&mut self.project) {
            Ok(true) => self.after_change("Undo"),
            Ok(false) => self.status = "Nothing to undo".into(),
            Err(error) => self.status = error.to_string(),
        }
    }

    /// Redo the next command.
    pub fn redo(&mut self) {
        clear_attached_context(&self.attached_context);
        match self.stack.redo(&mut self.project) {
            Ok(true) => self.after_change("Redo"),
            Ok(false) => self.status = "Nothing to redo".into(),
            Err(error) => self.status = error.to_string(),
        }
    }

    /// Retrieve full multitrack timeline serialization DTO.
    #[must_use]
    pub fn timeline_dto(&self) -> crate::timeline::TimelineDto {
        let rate = self.project.sample_rate;
        let tracks = self
            .project
            .tracks
            .iter()
            .map(|track| {
                let clips = track
                    .clips
                    .iter()
                    .map(|clip| {
                        let source_name = self
                            .project
                            .source(clip.source_id)
                            .map(|s| s.name.clone())
                            .unwrap_or_else(|| {
                                let id_str = clip.id.to_string();
                                format!("clip-{}", &id_str[..id_str.len().min(8)])
                            });

                        let pan_envelope = self
                            .clip_pan_envelopes
                            .get(&clip.id)
                            .cloned()
                            .unwrap_or_default();
                        let slip_offset_secs =
                            self.clip_slip_offsets.get(&clip.id).copied().unwrap_or(0.0);

                        crate::timeline::TimelineClipDto {
                            id: clip.id.to_string(),
                            source_id: clip.source_id.to_string(),
                            name: source_name,
                            timeline_start_secs: frames_to_secs(clip.timeline_start, rate),
                            duration_secs: frames_to_secs(clip.len(), rate),
                            source_start_secs: frames_to_secs(clip.source_range.start, rate),
                            gain: clip.gain,
                            fade_in_secs: frames_to_secs(clip.fade_in_frames, rate),
                            fade_out_secs: frames_to_secs(clip.fade_out_frames, rate),
                            slip_offset_secs,
                            envelope: clip
                                .envelope
                                .iter()
                                .map(|p| crate::timeline::TimelineEnvelopePointDto {
                                    offset_secs: frames_to_secs(p.frame, rate),
                                    gain: p.gain,
                                })
                                .collect(),
                            pan_envelope,
                        }
                    })
                    .collect();

                let view_mode = self
                    .track_view_modes
                    .get(&track.id)
                    .copied()
                    .unwrap_or_default();
                let spectral_selection = self.track_spectral_selections.get(&track.id).cloned();

                crate::timeline::TimelineTrackDto {
                    id: track.id.to_string(),
                    name: track.name.clone(),
                    gain: track.gain,
                    pan: track.pan,
                    muted: track.muted,
                    solo: track.solo,
                    armed: track.armed,
                    view_mode,
                    spectral_selection,
                    clips,
                }
            })
            .collect();

        let markers = self
            .project
            .markers
            .iter()
            .map(|m| crate::timeline::TimelineMarkerDto {
                id: m.id.to_string(),
                time_secs: frames_to_secs(m.frame, rate),
                label: m.label.clone(),
            })
            .collect();

        let loop_range = self
            .project
            .loop_range
            .map(|r| crate::timeline::TimelineLoopRangeDto {
                start_secs: frames_to_secs(r.start, rate),
                end_secs: frames_to_secs(r.end, rate),
            });

        let selection = if self.selection.is_empty() {
            None
        } else {
            Some(crate::timeline::TimelineSelectionDto {
                track_id: Some(self.selection.track_id().to_string()),
                start_secs: frames_to_secs(self.selection.range().start, rate),
                end_secs: frames_to_secs(self.selection.range().end, rate),
            })
        };

        crate::timeline::TimelineDto {
            sample_rate: rate,
            master_gain: self.master_gain(),
            duration_secs: self.duration_secs(),
            tracks,
            markers,
            loop_range,
            selection,
            selected_clip_id: self.selected_clip.map(|id| id.to_string()),
            can_undo: self.can_undo(),
            can_redo: self.can_redo(),
            undo_steps: self.undo_steps(),
            redo_steps: self.redo_steps(),
            revision: self.revision(),
        }
    }
}
