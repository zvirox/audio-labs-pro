//! Loop range and marker operations for `EditSession`.
//!
//! Split out of `session/operations.rs` (2026-12-06); every method stays on
//! `EditSession`, so the public API is unchanged.

use alp_core::{
    AddMarker, FrameRange, Marker, MarkerId, RemoveMarker, SetLoopRange, secs_to_frames,
};

use super::EditSession;

impl EditSession {
    /// Set project loop range in seconds.
    #[allow(dead_code)]
    pub fn set_loop_range(&mut self, start_secs: f64, end_secs: f64) -> bool {
        let start = secs_to_frames(start_secs.max(0.0), self.project.sample_rate);
        let end = secs_to_frames(end_secs.max(0.0), self.project.sample_rate);
        if let Ok(range) = FrameRange::new(start, end) {
            self.run(Box::new(SetLoopRange::new(Some(range))), "Set loop range")
        } else {
            self.status = "Invalid loop range".into();
            false
        }
    }

    /// Clear the project loop range.
    #[allow(dead_code)]
    pub fn clear_loop_range(&mut self) -> bool {
        self.run(Box::new(SetLoopRange::new(None)), "Clear loop range")
    }

    /// Current project loop range.
    #[must_use]
    pub fn loop_range(&self) -> Option<FrameRange> {
        self.project.loop_range
    }

    /// Project markers.
    #[must_use]
    pub fn markers(&self) -> &[Marker] {
        &self.project.markers
    }

    /// Add a marker at `time_secs`.
    #[allow(dead_code)]
    pub fn add_marker(&mut self, time_secs: f64, label: impl Into<String>) -> bool {
        let frame = secs_to_frames(time_secs.max(0.0), self.project.sample_rate);
        let id = MarkerId::new();
        self.run(Box::new(AddMarker::new(id, frame, label)), "Add marker")
    }

    /// Remove a marker by id.
    #[allow(dead_code)]
    pub fn remove_marker(&mut self, id: MarkerId) -> bool {
        if self.project.markers.iter().any(|m| m.id == id) {
            self.run(Box::new(RemoveMarker::new(id)), "Remove marker")
        } else {
            false
        }
    }
}
