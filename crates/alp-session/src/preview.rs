//! Independent preview player for single audio files (voice auditions, takes).
//!
//! Deliberately separate from the project `TransportController`: previewing a
//! file never mutates the project, and starting a preview stops project
//! playback (coordinated by the desktop commands). Playback reuses the same
//! engine output path as the timeline (`play_scene_live` with a virtual-clock
//! fallback) so device routing and meters match the rest of the app. Decoding
//! happens on the caller's thread, never in an audio callback.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Instant;

use alp_engine::{MixScene, PlaybackHandle, SceneClip, SourceAudio, play_scene_live};
use alp_media::decode;
use serde::{Deserialize, Serialize};

/// Snapshot of the preview player for the UI.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PreviewStateDto {
    pub loaded: bool,
    pub path: Option<String>,
    pub name: Option<String>,
    pub playing: bool,
    pub position_secs: f64,
    pub duration_secs: f64,
    pub sample_rate: u32,
    pub channels: u16,
    pub volume: f32,
    pub peak_l: f32,
    pub peak_r: f32,
}

struct VirtualClock {
    start_instant: Instant,
    start_secs: f64,
}

/// Plays one loaded audio file outside the project timeline.
#[derive(Default)]
pub struct PreviewController {
    source: Option<Arc<SourceAudio>>,
    path: Option<PathBuf>,
    playback: Option<PlaybackHandle>,
    virtual_clock: Option<VirtualClock>,
    play_start_frame: u64,
    position_secs: f64,
    duration_secs: f64,
    sample_rate: u32,
    channels: u16,
    volume: f32,
    playing: bool,
}

impl PreviewController {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Decode and load a file for preview, stopping any current playback.
    pub fn load(&mut self, path: &Path) -> Result<PreviewStateDto, String> {
        self.stop_inner();
        let buffer =
            decode(path).map_err(|error| format!("cannot decode {}: {error}", path.display()))?;
        if buffer.frames() == 0 {
            return Err(format!("{} has no audio frames", path.display()));
        }
        self.duration_secs = buffer.duration_secs();
        self.sample_rate = buffer.sample_rate();
        self.channels = buffer.channels();
        self.source = Some(Arc::new(SourceAudio::from_pcm(&buffer)));
        self.path = Some(path.to_path_buf());
        self.position_secs = 0.0;
        if self.volume == 0.0 {
            self.volume = 1.0;
        }
        Ok(self.state())
    }

    fn current_position(&mut self) -> f64 {
        if let Some(handle) = &self.playback {
            let frames = self.play_start_frame + handle.position_frames();
            let secs = frames as f64 / f64::from(self.sample_rate.max(1));
            if handle.finished() {
                self.playing = false;
                self.playback = None;
                return self.duration_secs;
            }
            return secs.min(self.duration_secs);
        }
        if self.playing
            && let Some(clock) = &self.virtual_clock
        {
            let secs = clock.start_secs + clock.start_instant.elapsed().as_secs_f64();
            if secs >= self.duration_secs {
                self.playing = false;
                self.virtual_clock = None;
                return self.duration_secs;
            }
            return secs;
        }
        self.position_secs
    }

    fn scene_at(&self, start_frame: u64) -> Result<MixScene, String> {
        let source = self
            .source
            .clone()
            .ok_or_else(|| "no preview loaded".to_string())?;
        let clip = SceneClip {
            source,
            source_start: start_frame,
            source_end: self.source.as_ref().map_or(0, |s| s.frames()),
            timeline_start: 0,
            gain: self.volume,
            fade_in_frames: 0,
            fade_out_frames: 0,
            envelope: Vec::new(),
            reversed: false,
            inverted: false,
            pan: 0.0,
            track_id: None,
        };
        MixScene::new(self.sample_rate, self.channels, vec![clip])
            .map_err(|error| error.to_string())
    }

    /// Start (or resume) preview playback from the current position.
    pub fn play(&mut self) -> Result<PreviewStateDto, String> {
        if self.source.is_none() {
            return Err("load a file before playing a preview".to_string());
        }
        if self.playing {
            return Ok(self.state());
        }
        let pos = self.current_position();
        if pos >= self.duration_secs {
            self.position_secs = 0.0;
        }
        let start_frame = (self.position_secs * f64::from(self.sample_rate.max(1))) as u64;
        let scene = self.scene_at(start_frame)?;
        let remaining = (self.duration_secs - self.position_secs).max(0.01);
        match play_scene_live(&scene, Some(remaining)) {
            Ok(handle) => {
                self.playback = Some(handle);
                self.virtual_clock = None;
                self.play_start_frame = start_frame;
            }
            Err(_) => {
                self.playback = None;
                self.virtual_clock = Some(VirtualClock {
                    start_instant: Instant::now(),
                    start_secs: self.position_secs,
                });
                self.play_start_frame = start_frame;
            }
        }
        self.playing = true;
        Ok(self.state())
    }

    /// Pause, freezing the position.
    pub fn pause(&mut self) -> PreviewStateDto {
        if self.playing {
            self.position_secs = self.current_position();
        }
        if let Some(handle) = self.playback.take() {
            handle.stop();
        }
        self.virtual_clock = None;
        self.playing = false;
        self.state()
    }

    /// Stop and rewind (the file stays loaded).
    pub fn stop(&mut self) -> PreviewStateDto {
        self.stop_inner();
        self.position_secs = 0.0;
        self.state()
    }

    fn stop_inner(&mut self) {
        if let Some(handle) = self.playback.take() {
            handle.stop();
        }
        self.virtual_clock = None;
        self.playing = false;
    }

    /// Seek within the loaded file; restarts playback if currently playing.
    pub fn seek(&mut self, secs: f64) -> PreviewStateDto {
        let was_playing = self.playing;
        if was_playing {
            self.stop_inner();
        }
        self.position_secs = secs.clamp(0.0, self.duration_secs);
        if was_playing {
            match self.play() {
                Ok(state) => state,
                Err(_) => self.state(),
            }
        } else {
            self.state()
        }
    }

    /// Set preview gain (0.0..=1.5, clamped).
    pub fn set_volume(&mut self, volume: f32) {
        if volume.is_finite() {
            self.volume = volume.clamp(0.0, 1.5);
        }
    }

    /// Unload the preview entirely (source chip × in the player).
    pub fn clear(&mut self) -> PreviewStateDto {
        self.stop_inner();
        self.source = None;
        self.path = None;
        self.position_secs = 0.0;
        self.duration_secs = 0.0;
        self.sample_rate = 0;
        self.channels = 0;
        self.play_start_frame = 0;
        self.state()
    }

    /// Current snapshot (position/peaks refreshed from the live handle).
    pub fn state(&mut self) -> PreviewStateDto {
        let position_secs = if self.playing {
            self.current_position()
        } else {
            self.position_secs
        };
        let (peak_l, peak_r) = match &self.playback {
            Some(handle) => {
                let peak = handle.master_peak();
                (peak, peak)
            }
            None => (0.0, 0.0),
        };
        PreviewStateDto {
            loaded: self.source.is_some(),
            path: self.path.as_ref().map(|p| p.display().to_string()),
            name: self
                .path
                .as_ref()
                .and_then(|p| p.file_name())
                .map(|n| n.to_string_lossy().into_owned()),
            playing: self.playing,
            position_secs,
            duration_secs: self.duration_secs,
            sample_rate: self.sample_rate,
            channels: self.channels,
            volume: self.volume,
            peak_l,
            peak_r,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use alp_media::{PcmBuffer, WavBitDepth, write_wav};

    fn fixture_wav(dir: &Path, secs: f64) -> PathBuf {
        let frames = (48_000.0 * secs) as u64;
        let samples: Vec<f32> = (0..frames)
            .map(|i| (i as f32 / 48_000.0 * 440.0).sin() * 0.5)
            .collect();
        let buffer = PcmBuffer::new(48_000, 1, samples).expect("buffer");
        let path = dir.join("preview-fixture.wav");
        write_wav(&path, &buffer, WavBitDepth::Int16).expect("write wav");
        path
    }

    #[test]
    fn load_play_pause_seek_clear_lifecycle() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = fixture_wav(dir.path(), 2.0);
        let mut preview = PreviewController::new();

        assert!(!preview.state().loaded);
        assert!(preview.play().is_err(), "play before load must fail");

        let loaded = preview.load(&path).expect("load");
        assert!(loaded.loaded);
        assert!((loaded.duration_secs - 2.0).abs() < 0.05);
        assert_eq!(loaded.name.as_deref(), Some("preview-fixture.wav"));

        let playing = preview.play().expect("play");
        assert!(playing.playing);

        let paused = preview.pause();
        assert!(!paused.playing);

        let seeked = preview.seek(5.0);
        assert_eq!(seeked.position_secs, seeked.duration_secs);

        let cleared = preview.clear();
        assert!(!cleared.loaded);
        assert_eq!(cleared.duration_secs, 0.0);
        assert!(preview.play().is_err());
    }

    #[test]
    fn load_missing_file_errors() {
        let mut preview = PreviewController::new();
        assert!(preview.load(Path::new("/nonexistent/nope.wav")).is_err());
        assert!(!preview.state().loaded);
    }
}
