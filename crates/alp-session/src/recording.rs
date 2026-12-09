//! Live input recording over the engine capture path.
//!
//! Wraps `alp_engine::start_recording` / [`Recording::stop`] behind a small
//! controller the desktop commands drive, plus project-local take storage:
//! recordings land in `<project>/media/captures/` (or `<data>/recordings/`
//! when no project is open) as `take-<unix>.wav`. The engine spools raw
//! samples and syncs a JSON manifest per chunk, so a forced kill leaves a
//! recoverable capture behind; [`recover_captures_in`] finalizes any such
//! leftovers and the desktop runs it at startup.
//!
//! Capture runs on the engine's own writer thread; nothing here touches the
//! audio callback. Meter values come from the engine's lock-free
//! `InputMeter` atomics.

use std::path::{Path, PathBuf};

use alp_core::AppDirs;
use alp_engine::{CaptureConfig, Recording, recover_capture, start_recording};
use alp_media::decode;
use serde::{Deserialize, Serialize};

/// Live recording snapshot for the UI: transport state plus input meters.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RecordingStateDto {
    pub recording: bool,
    pub path: Option<String>,
    pub name: Option<String>,
    pub elapsed_secs: f64,
    pub peak: f32,
    pub rms: f32,
    pub sample_rate: u32,
    pub channels: u16,
    pub input_frames: u64,
}

/// Outcome of a finished (or recovered) capture.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RecordingReportDto {
    pub path: String,
    pub name: String,
    pub frames: u64,
    pub sample_rate: u32,
    pub channels: u16,
    pub duration_secs: f64,
    pub dropped: u64,
    pub recovered: bool,
}

/// One recorded take file in the captures directory.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CaptureFileDto {
    pub name: String,
    pub path: String,
    pub duration_secs: f64,
    pub sample_rate: u32,
    pub channels: u16,
    pub modified_unix: u64,
}

/// Owns the live engine [`Recording`], if any. One take at a time.
#[derive(Default)]
pub struct RecordingController {
    active: Option<Recording>,
    path: Option<PathBuf>,
}

impl RecordingController {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Whether a take is currently being captured.
    #[must_use]
    pub fn is_recording(&self) -> bool {
        self.active.is_some()
    }

    /// Path of the in-progress take, if recording.
    #[must_use]
    pub fn active_path(&self) -> Option<&Path> {
        self.path.as_deref()
    }

    /// Start capturing to `path` from `device` (`None` = system default
    /// input), optionally monitoring to the output. Refuses when a take is
    /// already running or the path is blank; engine failures (no such
    /// device, an unfinished spool at this path) surface verbatim.
    pub fn start(
        &mut self,
        path: &Path,
        device: Option<&str>,
        monitor: bool,
    ) -> Result<RecordingStateDto, String> {
        if self.active.is_some() {
            return Err("a recording is already in progress".to_string());
        }
        if path.as_os_str().is_empty() {
            return Err("recording path is empty".to_string());
        }
        let config = CaptureConfig {
            device: device.map(ToOwned::to_owned),
            monitor,
            ..CaptureConfig::default()
        };
        let recording = start_recording(path, &config).map_err(|e| e.to_string())?;
        self.path = Some(path.to_path_buf());
        self.active = Some(recording);
        Ok(self.state())
    }

    /// Stop capture, finalize the WAV and report what was written.
    pub fn stop(&mut self) -> Result<RecordingReportDto, String> {
        let recording = self
            .active
            .take()
            .ok_or_else(|| "no recording is in progress".to_string())?;
        let path = self.path.take().unwrap_or_default();
        let report = recording.stop().map_err(|e| e.to_string())?;
        Ok(report_dto(&path, &report, false))
    }

    /// Current snapshot: live meter/elapsed while recording, zeros when idle.
    #[must_use]
    pub fn state(&self) -> RecordingStateDto {
        match &self.active {
            Some(recording) => {
                let meter = recording.meter();
                RecordingStateDto {
                    recording: true,
                    path: self.path.as_ref().map(|p| p.display().to_string()),
                    name: file_name(&self.path),
                    elapsed_secs: recording.elapsed_secs(),
                    peak: meter.peak(),
                    rms: meter.rms(),
                    sample_rate: recording.sample_rate(),
                    channels: recording.channels(),
                    input_frames: recording.input_frames(),
                }
            }
            None => RecordingStateDto {
                recording: false,
                path: None,
                name: None,
                elapsed_secs: 0.0,
                peak: 0.0,
                rms: 0.0,
                sample_rate: 0,
                channels: 0,
                input_frames: 0,
            },
        }
    }
}

fn file_name(path: &Option<PathBuf>) -> Option<String> {
    path.as_ref().map(|p| {
        p.file_name().map_or_else(
            || p.display().to_string(),
            |n| n.to_string_lossy().into_owned(),
        )
    })
}

fn report_dto(
    path: &Path,
    report: &alp_engine::CaptureReport,
    recovered: bool,
) -> RecordingReportDto {
    RecordingReportDto {
        path: path.display().to_string(),
        name: path.file_name().map_or_else(
            || path.display().to_string(),
            |n| n.to_string_lossy().into_owned(),
        ),
        frames: report.frames,
        sample_rate: report.sample_rate,
        channels: report.channels,
        duration_secs: if report.sample_rate == 0 {
            0.0
        } else {
            report.frames as f64 / f64::from(report.sample_rate)
        },
        dropped: report.dropped,
        recovered: recovered || report.recovered,
    }
}

/// Captures directory inside a project (`<project>/media/captures`).
#[must_use]
pub fn captures_dir_for_project(project_root: &Path) -> PathBuf {
    project_root.join("media").join("captures")
}

/// Fallback captures directory when no project is open (`<data>/recordings`).
pub fn fallback_captures_dir() -> Result<PathBuf, String> {
    let dirs = AppDirs::discover().map_err(|e| e.to_string())?;
    Ok(dirs.data.join("recordings"))
}

/// Resolve (and create) the captures directory for the current session:
/// the project's media folder when a project is open, else the fallback.
pub fn resolve_captures_dir(project_root: Option<&Path>) -> Result<PathBuf, String> {
    let dir = match project_root {
        Some(root) => captures_dir_for_project(root),
        None => fallback_captures_dir()?,
    };
    std::fs::create_dir_all(&dir).map_err(|e| format!("failed to prepare captures dir: {e}"))?;
    Ok(dir)
}

/// Next free `take-<unix>.wav` path in `dir` (suffixed `-2`, `-3`, … on collision).
#[must_use]
pub fn next_capture_path(dir: &Path) -> PathBuf {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    let mut candidate = dir.join(format!("take-{stamp}.wav"));
    let mut suffix = 2u32;
    while candidate.exists() {
        candidate = dir.join(format!("take-{stamp}-{suffix}.wav"));
        suffix += 1;
    }
    candidate
}

/// List recorded takes in `dir` (newest first) with real decoded durations.
/// Undecodable files are skipped, never fabricated.
#[must_use]
pub fn list_captures(dir: &Path) -> Vec<CaptureFileDto> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut captures = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() || path.extension().and_then(|e| e.to_str()) != Some("wav") {
            continue;
        }
        let Ok(buffer) = decode(&path) else {
            continue;
        };
        let modified_unix = std::fs::metadata(&path)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_secs());
        captures.push(CaptureFileDto {
            name: path.file_name().map_or_else(
                || path.display().to_string(),
                |n| n.to_string_lossy().into_owned(),
            ),
            path: path.display().to_string(),
            duration_secs: buffer.duration_secs(),
            sample_rate: buffer.sample_rate(),
            channels: buffer.channels(),
            modified_unix,
        });
    }
    captures.sort_by_key(|c| std::cmp::Reverse(c.modified_unix));
    captures
}

/// Delete one recorded take. Refuses anything outside `dir` (the captures
/// directory is a trust boundary for deletes, like the takes library).
pub fn delete_capture(dir: &Path, path: &str) -> Result<(), String> {
    let canonical_dir =
        std::fs::canonicalize(dir).map_err(|e| format!("captures dir unavailable: {e}"))?;
    let canonical = std::fs::canonicalize(path).map_err(|e| e.to_string())?;
    if canonical.parent() != Some(canonical_dir.as_path()) {
        return Err("refusing to delete a file outside the captures directory".to_string());
    }
    std::fs::remove_file(&canonical).map_err(|e| format!("failed to delete capture: {e}"))
}

/// Finalize any captures interrupted by a forced kill in `dir`: for each
/// `<take>.wav.alp-capture.json` manifest whose spool is present, run the
/// engine recovery (committed frames only). Returns the recovered reports;
/// unrecoverable leftovers are left untouched on disk.
#[must_use]
pub fn recover_captures_in(dir: &Path) -> Vec<RecordingReportDto> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut recovered = Vec::new();
    for entry in entries.flatten() {
        let manifest = entry.path();
        let Some(name) = manifest.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let Some(stem) = name.strip_suffix(".alp-capture.json") else {
            continue;
        };
        let target = manifest.with_file_name(stem);
        if let Ok(report) = recover_capture(&target) {
            recovered.push(report_dto(&target, &report, true));
        }
    }
    recovered.sort_by(|a, b| a.path.cmp(&b.path));
    recovered
}

#[cfg(test)]
mod tests {
    use super::*;
    use alp_media::{PcmBuffer, WavBitDepth, write_wav};

    fn fixture_wav(dir: &Path, name: &str, secs: f64) -> PathBuf {
        let frames = (48_000.0 * secs) as u64;
        let samples: Vec<f32> = (0..frames)
            .map(|i| (i as f32 / 48_000.0 * 440.0).sin() * 0.5)
            .collect();
        let buffer = PcmBuffer::new(48_000, 1, samples).expect("buffer");
        let path = dir.join(name);
        write_wav(&path, &buffer, WavBitDepth::Int16).expect("write wav");
        path
    }

    #[test]
    fn idle_state_and_stop_without_start() {
        let mut controller = RecordingController::new();
        let state = controller.state();
        assert!(!state.recording);
        assert_eq!(state.path, None);
        assert_eq!(state.peak, 0.0);
        assert!(controller.stop().is_err(), "stop while idle must fail");
        assert!(
            controller.start(Path::new(""), None, false).is_err(),
            "blank path must fail before any device access"
        );
    }

    #[test]
    fn next_capture_path_avoids_collisions() {
        let dir = tempfile::tempdir().expect("tempdir");
        let first = next_capture_path(dir.path());
        std::fs::write(&first, b"x").expect("write");
        let second = next_capture_path(dir.path());
        assert_ne!(first, second);
        assert!(second.to_string_lossy().contains("-2.wav"));
    }

    #[test]
    fn list_captures_reads_real_files_only() {
        let dir = tempfile::tempdir().expect("tempdir");
        fixture_wav(dir.path(), "take-1.wav", 1.5);
        std::fs::write(dir.path().join("notes.txt"), b"ignore").expect("write");
        std::fs::write(dir.path().join("broken.wav"), b"not audio").expect("write");
        let list = list_captures(dir.path());
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "take-1.wav");
        assert!((list[0].duration_secs - 1.5).abs() < 0.05);
        assert_eq!(list[0].sample_rate, 48_000);
    }

    #[test]
    fn delete_capture_is_confined_to_dir() {
        let dir = tempfile::tempdir().expect("tempdir");
        let outside = tempfile::tempdir().expect("tempdir");
        let victim = fixture_wav(outside.path(), "keep.wav", 0.5);
        let err = delete_capture(dir.path(), &victim.display().to_string())
            .expect_err("outside delete must be refused");
        assert!(err.contains("outside"), "{err}");
        assert!(victim.exists());

        let inside = fixture_wav(dir.path(), "take.wav", 0.5);
        delete_capture(dir.path(), &inside.display().to_string()).expect("delete inside");
        assert!(!inside.exists());
    }

    #[test]
    fn recover_captures_in_finalizes_killed_take() {
        let dir = tempfile::tempdir().expect("tempdir");
        // Fabricate a spool + manifest exactly as a killed writer leaves them:
        // 4800 committed mono frames at 48 kHz.
        let frames = 4_800u64;
        let samples: Vec<f32> = (0..frames).map(|i| (i as f32 / 48_000.0).sin()).collect();
        let spool = dir.path().join("take-9.wav.alp-capture");
        let mut bytes = Vec::new();
        for sample in &samples {
            bytes.extend_from_slice(&sample.to_le_bytes());
        }
        std::fs::write(&spool, &bytes).expect("spool");
        let manifest = serde_json::json!({
            "version": 1,
            "sample_rate": 48_000,
            "channels": 1,
            "chunk_frames": 48_000,
            "frames": frames,
            "complete": false,
            "started_at_ms": 0,
        });
        std::fs::write(
            dir.path().join("take-9.wav.alp-capture.json"),
            manifest.to_string(),
        )
        .expect("manifest");

        let recovered = recover_captures_in(dir.path());
        assert_eq!(recovered.len(), 1);
        assert!(recovered[0].recovered);
        assert_eq!(recovered[0].frames, frames);
        let wav = dir.path().join("take-9.wav");
        assert!(wav.exists(), "recovered WAV must exist");
        assert!(!spool.exists(), "spool consumed by recovery");
        let list = list_captures(dir.path());
        assert_eq!(list.len(), 1, "recovered take lists like a normal take");
    }
}
