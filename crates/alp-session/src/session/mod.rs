//! Editing and autosave session for Audio Labs Pro.
//!
//! The session owns the live project, undo stack, selection and clipboard. Every
//! timeline mutation is a command from `alp-core`; the views only read state and
//! send messages. Recorded or imported audio is copied into the project and kept
//! as an immutable source snapshot so playback, rendering and editing never
//! decode from the UI thread. Edits are autosaved through `ProjectPaths`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::mpsc::Receiver;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use alp_core::{
    AddClip, AddSource, Clip, ClipFragment, ClipId, Clipboard, Command, CommandStack, FrameRange,
    Project, ProjectPaths, PunchIn, Selection, Source, SourceId, TrackId,
};
use alp_engine::SourceAudio;
use alp_media::{PcmBuffer, WavBitDepth, decode, write_wav};

use crate::timeline::{SpectralSelectionDto, TimelinePanPointDto, TrackViewMode};

#[cfg(test)]
use alp_core::{Track, secs_to_frames};

mod clip_tools;
mod clips;
mod export;
mod import;
mod markers;
mod operations;
#[cfg(test)]
mod tests;

pub use self::import::ImportedAudio;

/// Default target for the normalize command.
pub const NORMALIZE_TARGET: f32 = 0.98;

/// Test fixture timeline length in seconds.
#[cfg(test)]
const DEMO_SECONDS: f64 = 20.0;

/// A multitrack editing session with undoable commands.
pub struct EditSession {
    project: Project,
    stack: CommandStack,
    selection: Selection,
    clipboard: Clipboard,
    selected_clip: Option<ClipId>,
    track_id: TrackId,
    audio: HashMap<SourceId, Arc<SourceAudio>>,
    status: String,
    last_export: Option<String>,
    import_rx: Option<Receiver<Result<ImportedAudio, String>>>,
    paths: Option<ProjectPaths>,
    attached_context: Arc<Mutex<Option<AttachedContext>>>,
    dirty: bool,
    revision: u64,
    last_autosave: Instant,
    track_view_modes: HashMap<TrackId, TrackViewMode>,
    track_spectral_selections: HashMap<TrackId, SpectralSelectionDto>,
    clip_pan_envelopes: HashMap<ClipId, Vec<TimelinePanPointDto>>,
    clip_slip_offsets: HashMap<ClipId, f64>,
}

impl EditSession {
    /// Open or create the desktop session.
    ///
    /// Start-up order: recover an autosave if one exists, then load the project
    /// file, and otherwise start from an **empty untitled project** (zero
    /// tracks, zero sources, zero duration). No synthetic audio is ever created
    /// or written at start-up.
    #[must_use]
    pub fn open_or_demo(root: PathBuf) -> Self {
        let paths = ProjectPaths::new(root);
        let mut recovery_note = None;
        if paths.has_autosave() {
            match paths.recover_autosave() {
                Ok(true) => recovery_note = Some("Recovered autosave".to_owned()),
                Ok(false) => {}
                Err(error) => recovery_note = Some(format!("Autosave rejected: {error}")),
            }
        }
        if paths.project_file().is_file() {
            match paths.load() {
                Ok(project) => match Self::from_project(paths.clone(), project, recovery_note) {
                    Ok(session) => return session,
                    Err(error) => {
                        let mut session = Self::empty(Some(paths));
                        session.status = format!("Project could not be opened: {error}");
                        return session;
                    }
                },
                Err(error) => {
                    let mut session = Self::empty(Some(paths));
                    session.status = format!("Project could not be read: {error}");
                    return session;
                }
            }
        }
        let mut session = Self::empty(Some(paths.clone()));
        if let Err(error) = session.persist_new_project() {
            session.status = format!("Project could not be created: {error}");
        }
        session
    }

    /// A valid, empty session: untitled project with zero tracks and zero
    /// sources. This is the real start-up state, not a fixture.
    #[must_use]
    pub fn empty(paths: Option<ProjectPaths>) -> Self {
        let project = Project::new("Untitled").expect("valid default project");
        Self {
            project,
            stack: CommandStack::new(),
            selection: Selection::at(TrackId::new(), 0),
            clipboard: Clipboard::default(),
            selected_clip: None,
            track_id: TrackId::new(),
            audio: HashMap::new(),
            status: "Empty project ready".into(),
            last_export: None,
            import_rx: None,
            paths,
            attached_context: Arc::new(Mutex::new(None)),
            dirty: false,
            revision: 1,
            last_autosave: Instant::now(),
            track_view_modes: HashMap::new(),
            track_spectral_selections: HashMap::new(),
            clip_pan_envelopes: HashMap::new(),
            clip_slip_offsets: HashMap::new(),
        }
    }

    fn from_project(
        paths: ProjectPaths,
        project: Project,
        recovery_note: Option<String>,
    ) -> Result<Self, String> {
        let mut audio = HashMap::new();
        for source in &project.sources {
            let path = paths
                .resolve_relative(&source.relative_path)
                .map_err(|error| format!("{}: {error}", source.relative_path))?;
            let buffer =
                decode(&path).map_err(|error| format!("decode {}: {error}", path.display()))?;
            audio.insert(source.id, Arc::new(SourceAudio::from_pcm(&buffer)));
        }
        let track_id = project
            .tracks
            .first()
            .map(|track| track.id)
            .ok_or_else(|| "project has no tracks".to_owned())?;
        let selected_clip = project
            .track(track_id)
            .and_then(|track| track.clips.first())
            .map(|clip| clip.id);
        let selection = selected_clip.map_or_else(
            || Selection::at(track_id, 0),
            |id| {
                let (_, clip) = project.clip(id).expect("clip just read");
                Selection::between(
                    track_id,
                    clip.timeline_start,
                    project.clip_timeline_end(clip),
                    1,
                )
            },
        );
        let status = recovery_note.unwrap_or_else(|| "Project loaded".to_owned());
        Ok(Self {
            project,
            stack: CommandStack::new(),
            selection,
            clipboard: Clipboard::default(),
            selected_clip,
            track_id,
            audio,
            status,
            last_export: None,
            import_rx: None,
            paths: Some(paths),
            attached_context: Arc::new(Mutex::new(None)),
            dirty: false,
            revision: 1,
            last_autosave: Instant::now(),
            track_view_modes: HashMap::new(),
            track_spectral_selections: HashMap::new(),
            clip_pan_envelopes: HashMap::new(),
            clip_slip_offsets: HashMap::new(),
        })
    }

    /// Folder this session is bound to, if any.
    #[must_use]
    pub fn project_root(&self) -> Option<PathBuf> {
        self.paths.as_ref().map(|p| p.root().to_path_buf())
    }

    /// Open a project strictly: errors instead of falling back to an empty
    /// project when the folder is missing or unreadable.
    pub fn open_strict(root: &Path) -> Result<Self, String> {
        let (paths, project) = ProjectPaths::open(root).map_err(|error| error.to_string())?;
        Self::from_project(paths, project, None)
    }

    /// Save the live project to its bound folder (project.json + media).
    pub fn save_project(&mut self) -> Result<(), String> {
        let paths = self
            .paths
            .clone()
            .ok_or_else(|| "project has no folder yet; use Save As".to_string())?;
        paths
            .create(&self.project)
            .map_err(|error| error.to_string())?;
        self.dirty = false;
        self.status = format!("Saved {}", self.project.name);
        Ok(())
    }

    /// Bind the session to a new folder and save there, copying media files
    /// referenced by the project so the copy is self-contained.
    pub fn save_project_as(&mut self, root: &Path) -> Result<(), String> {
        let new_paths = ProjectPaths::new(root.to_path_buf());
        new_paths
            .ensure_layout()
            .map_err(|error| error.to_string())?;
        if let Some(old) = &self.paths {
            let src_media = old.media_dir();
            if src_media.is_dir()
                && src_media != new_paths.media_dir()
                && let Ok(entries) = std::fs::read_dir(&src_media)
            {
                for entry in entries.flatten() {
                    let target = new_paths.media_dir().join(entry.file_name());
                    if entry.path().is_file() {
                        let _ = std::fs::copy(entry.path(), target);
                    }
                }
            }
        }
        new_paths
            .create(&self.project)
            .map_err(|error| error.to_string())?;
        self.paths = Some(new_paths);
        self.dirty = false;
        self.status = format!("Saved {}", self.project.name);
        Ok(())
    }

    fn persist_new_project(&mut self) -> Result<(), String> {
        let Some(paths) = &self.paths else {
            return Ok(());
        };
        paths.ensure_layout().map_err(|error| error.to_string())?;
        paths
            .create(&self.project)
            .map_err(|error| error.to_string())
    }

    /// Whether a debounced autosave is waiting for a frame tick.
    #[must_use]
    pub fn needs_autosave(&self) -> bool {
        self.dirty && self.paths.is_some()
    }

    /// Write a pending autosave after the debounce interval.
    pub fn poll_autosave(&mut self) {
        if self.needs_autosave() && self.last_autosave.elapsed() >= Duration::from_millis(750) {
            self.flush_autosave();
        }
    }

    /// Write the current project to the recovery copy immediately.
    pub fn flush_autosave(&mut self) {
        if !self.dirty {
            return;
        }
        let Some(paths) = &self.paths else {
            return;
        };
        match paths.autosave(&self.project) {
            Ok(()) => {
                self.dirty = false;
                self.last_autosave = Instant::now();
            }
            Err(error) => {
                self.last_autosave = Instant::now();
                self.status = format!("Autosave failed: {error}");
            }
        }
    }

    /// Store a decoded buffer in the project and return its relative path.
    fn store_audio(
        &self,
        buffer: &PcmBuffer,
        name: &str,
        source_id: SourceId,
    ) -> Result<Option<String>, String> {
        let Some(paths) = &self.paths else {
            return Ok(None);
        };
        paths.ensure_layout().map_err(|error| error.to_string())?;
        let slug = safe_file_stem(name);
        let file = paths.media_dir().join(format!("{source_id}-{slug}.wav"));
        write_wav(&file, buffer, WavBitDepth::Float32).map_err(|error| error.to_string())?;
        Ok(Some(format!(
            "media/{}",
            file.file_name()
                .map_or_else(|| "audio.wav".into(), |name| name.to_string_lossy())
        )))
    }

    /// The live project.
    #[must_use]
    pub fn project(&self) -> &Project {
        &self.project
    }

    /// Monotonic revision shared with attached automation clients.
    #[must_use]
    pub fn revision(&self) -> u64 {
        self.revision
    }

    /// Increment the monotonic session revision.
    pub fn bump_revision(&mut self) {
        self.revision = self.revision.saturating_add(1);
    }

    /// Summary of the authoritative live state for native and MCP clients.
    #[must_use]
    pub fn project_summary(&self) -> alp_api::ProjectSummary {
        alp_api::ProjectSummary {
            id: self.project.id.to_string(),
            name: self.project.name.clone(),
            revision: self.revision,
            sample_rate: self.project.sample_rate,
            duration_secs: self.duration_secs(),
            track_count: self.project.tracks.len(),
            clip_count: self
                .project
                .tracks
                .iter()
                .map(|track| track.clips.len())
                .sum(),
            undo_steps: self.stack.undo_len(),
            redo_steps: self.stack.redo_len(),
            is_dirty: self.dirty,
        }
    }

    /// Clone a saved live project for off-thread MCP preparation.
    #[must_use]
    pub fn attached_project_state(&self) -> Option<alp_api::AttachedProjectState> {
        self.paths
            .clone()
            .map(|paths| alp_api::AttachedProjectState {
                project: self.project.clone(),
                paths,
                revision: self.revision,
                dirty: self.dirty,
            })
    }

    /// Commit one prepared MCP call into the only live project and undo stack.
    /// The worker has already decoded every source required by the new state.
    pub fn commit_attached_project(
        &mut self,
        base_revision: u64,
        state: alp_api::AttachedProjectState,
        audio: HashMap<SourceId, Arc<SourceAudio>>,
        operation: &str,
    ) -> Result<(), String> {
        if base_revision != self.revision {
            return Err(format!(
                "expected revision {base_revision}, but the live project is {}",
                self.revision
            ));
        }
        state
            .project
            .validate()
            .map_err(|error| error.to_string())?;
        let before_context = AttachedContext {
            paths: self.paths.clone(),
            audio: self.audio.clone(),
        };
        let mut after_audio = self.audio.clone();
        after_audio.extend(audio);
        let after_context = AttachedContext {
            paths: Some(state.paths.clone()),
            audio: after_audio,
        };
        let command = AttachedProjectCommand {
            before: self.project.clone(),
            after: state.project.clone(),
            before_context,
            after_context,
            context: Arc::clone(&self.attached_context),
        };
        if !self.run(Box::new(command), "AI edit") {
            return Err(self.status.clone());
        }
        if let Some(id) = self.selected_clip
            && let Some((track, clip)) = self.project.clip(id)
        {
            self.track_id = track.id;
            self.selection = Selection::between(
                track.id,
                clip.timeline_start,
                self.project.clip_timeline_end(clip),
                1,
            );
        }
        if self.project.track(self.track_id).is_none()
            && let Some(track) = self.project.tracks.first()
        {
            self.track_id = track.id;
            self.selection = Selection::at(track.id, 0);
        }
        self.dirty = state.dirty;
        self.status = format!("{operation} · revision {}", self.revision);
        Ok(())
    }

    /// Shared undo/redo history for the attached MCP history tools.
    #[must_use]
    pub fn history_entries(&self) -> Vec<alp_api::HistoryEntry> {
        self.stack
            .undo_labels()
            .into_iter()
            .enumerate()
            .map(|(index, label)| alp_api::HistoryEntry {
                index,
                description: label.to_owned(),
                is_undo: true,
            })
            .chain(
                self.stack
                    .redo_labels()
                    .into_iter()
                    .enumerate()
                    .map(|(index, label)| alp_api::HistoryEntry {
                        index,
                        description: label.to_owned(),
                        is_undo: false,
                    }),
            )
            .collect()
    }

    /// Mark a worker-completed save without touching project contents.
    pub fn mark_attached_saved(&mut self) {
        self.dirty = false;
        self.last_autosave = Instant::now();
    }

    /// Number of undoable commands in this session.
    #[must_use]
    pub fn undo_steps(&self) -> usize {
        self.stack.undo_len()
    }

    /// Number of redoable commands in this session.
    #[must_use]
    pub fn redo_steps(&self) -> usize {
        self.stack.redo_len()
    }

    /// Whether the live project differs from its last save.
    #[must_use]
    pub fn is_dirty(&self) -> bool {
        self.dirty
    }

    /// Timeline selection.
    #[must_use]
    pub fn selection(&self) -> Selection {
        self.selection
    }

    /// Currently selected clip.
    #[must_use]
    pub fn selected_clip(&self) -> Option<ClipId> {
        self.selected_clip
    }

    /// Clip lookup for the inspector.
    #[must_use]
    pub fn clip(&self, id: ClipId) -> Option<&Clip> {
        self.project.clip(id).map(|(_, clip)| clip)
    }

    /// Track that owns the session.
    #[must_use]
    pub fn track_id(&self) -> TrackId {
        self.track_id
    }

    /// Status line shown in the inspector.
    #[must_use]
    pub fn status(&self) -> &str {
        &self.status
    }

    /// Full path of the last successful export.
    #[must_use]
    pub fn last_export(&self) -> Option<&str> {
        self.last_export.as_deref()
    }

    /// Whether undo is available.
    #[must_use]
    pub fn can_undo(&self) -> bool {
        self.stack.can_undo()
    }

    /// Whether redo is available.
    #[must_use]
    pub fn can_redo(&self) -> bool {
        self.stack.can_redo()
    }

    /// Timeline duration in seconds.
    #[must_use]
    pub fn duration_secs(&self) -> f64 {
        alp_core::frames_to_secs(self.project.duration_frames(), self.project.sample_rate)
    }

    /// Look up loaded source audio by its source identifier.
    #[must_use]
    pub fn source_audio(&self, id: SourceId) -> Option<Arc<SourceAudio>> {
        self.audio.get(&id).cloned()
    }

    /// Return the primary source audio in this session, if available.
    #[must_use]
    pub fn primary_source_audio(&self) -> Option<Arc<SourceAudio>> {
        self.project
            .sources
            .first()
            .and_then(|source| self.audio.get(&source.id).cloned())
    }

    /// Number of clips in the single editing track.
    #[must_use]
    pub fn clip_count(&self) -> usize {
        self.project
            .track(self.track_id)
            .map_or(0, |track| track.clips.len())
    }

    /// Decode a file synchronously and add it as a new clip.
    pub fn import_file(&mut self, path: &Path) {
        match decode(path) {
            Ok(buffer) => {
                let name = path
                    .file_stem()
                    .map(|stem| stem.to_string_lossy().into_owned())
                    .unwrap_or_else(|| "Imported audio".into());
                self.import_buffer(buffer, &name, &path.to_string_lossy());
            }
            Err(error) => self.status = format!("Import failed: {error}"),
        }
    }

    /// Decode a take and punch it into the selected range.
    pub fn punch_in_file(&mut self, path: &Path) -> bool {
        match decode(path) {
            Ok(buffer) => {
                let name = path
                    .file_stem()
                    .map(|stem| stem.to_string_lossy().into_owned())
                    .unwrap_or_else(|| "Punch take".into());
                self.punch_in_buffer(buffer, &name, &path.to_string_lossy())
            }
            Err(error) => {
                self.status = format!("Punch-in decode failed: {error}");
                false
            }
        }
    }

    /// Replace the selected range with a recorded buffer, trimmed or padded to
    /// the selection length.
    pub fn punch_in_buffer(&mut self, buffer: PcmBuffer, name: &str, fallback_path: &str) -> bool {
        let range = self.selection.range();
        if range.is_empty() {
            self.status = "Select a range before punch-in".into();
            return false;
        }
        let sample_rate = buffer.sample_rate();
        let channels = buffer.channels();
        let mut samples = buffer.into_samples();
        let target =
            usize::try_from(range.len().saturating_mul(u64::from(channels))).unwrap_or(usize::MAX);
        samples.resize(target, 0.0);
        samples.truncate(target);
        let Some(buffer) = PcmBuffer::new(sample_rate, channels, samples).ok() else {
            self.status = "Punch-in buffer is invalid".into();
            return false;
        };
        let peak = buffer.peak();
        let source_id = SourceId::new();
        let relative_path = match self.store_audio(&buffer, name, source_id) {
            Ok(Some(path)) => path,
            Ok(None) => fallback_path.to_owned(),
            Err(error) => {
                self.status = format!("Punch-in failed: {error}");
                return false;
            }
        };
        let source = match Source::new(
            source_id,
            name,
            relative_path,
            buffer.sample_rate(),
            buffer.channels(),
            buffer.frames(),
        ) {
            Ok(source) => source.with_peak(peak),
            Err(error) => {
                self.status = format!("Punch-in failed: {error}");
                return false;
            }
        };
        let source_index = self.project.sources.len();
        if let Err(error) = self.stack.execute(
            &mut self.project,
            Box::new(AddSource::new(source, source_index)),
        ) {
            self.status = format!("Punch-in failed: {error}");
            return false;
        }
        self.audio
            .insert(source_id, Arc::new(SourceAudio::from_pcm(&buffer)));
        let fragment = ClipFragment {
            source_id,
            source_range: match FrameRange::new(0, buffer.frames()) {
                Ok(range) => range,
                Err(error) => {
                    self.status = format!("Punch-in failed: {error}");
                    return false;
                }
            },
            offset: 0,
            gain: 1.0,
            fade_in_frames: 0,
            fade_out_frames: 0,
            envelope: Vec::new(),
            reversed: false,
            inverted: false,
        };
        let inserted = self.run(
            Box::new(PunchIn::new(self.track_id, range, &[fragment])),
            "Punch in",
        );
        if inserted {
            self.selected_clip = None;
        } else {
            let _ = self.stack.undo(&mut self.project);
        }
        inserted
    }

    /// Add decoded audio at the end of the timeline across armed tracks.
    pub fn import_buffer(&mut self, buffer: PcmBuffer, name: &str, fallback_path: &str) {
        let source_id = SourceId::new();
        let relative_path = match self.store_audio(&buffer, name, source_id) {
            Ok(Some(path)) => path,
            Ok(None) => fallback_path.to_owned(),
            Err(error) => {
                self.status = format!("Import failed: {error}");
                return;
            }
        };
        let source = match Source::new(
            source_id,
            name,
            relative_path,
            buffer.sample_rate(),
            buffer.channels(),
            buffer.frames(),
        ) {
            Ok(source) => source.with_peak(buffer.peak()),
            Err(error) => {
                self.status = format!("Import failed: {error}");
                return;
            }
        };

        let mut target_tracks: Vec<TrackId> = self
            .project
            .tracks
            .iter()
            .filter(|track| track.armed)
            .map(|track| track.id)
            .collect();
        if target_tracks.is_empty() {
            if self.project.track(self.track_id).is_none() {
                // Importing into an empty project (the real start-up state):
                // make sure a real track exists before adding clips to it.
                if self.project.tracks.is_empty() {
                    // `add_track` does not move the selection, so point
                    // `track_id` at the track it just created (the only
                    // one); targeting the stale id fails with
                    // "track … not found".
                    if let Err(error) = self.add_track("Take 1") {
                        self.status = format!("Import failed: {error}");
                        return;
                    }
                    self.track_id = self.project.tracks.first().expect("track just added").id;
                } else {
                    self.track_id = self.project.tracks.first().expect("checked non-empty").id;
                }
            }
            target_tracks = vec![self.track_id];
        }

        let history_before = self.stack.undo_len();
        let source_index = self.project.sources.len();
        if let Err(error) = self.stack.execute(
            &mut self.project,
            Box::new(AddSource::new(source, source_index)),
        ) {
            self.status = format!("Import failed: {error}");
            return;
        }

        let start = self.project.duration_frames();
        let range = match FrameRange::new(0, buffer.frames()) {
            Ok(range) => range,
            Err(error) => {
                while self.stack.undo_len() > history_before {
                    let _ = self.stack.undo(&mut self.project);
                }
                self.status = format!("Import failed: {error}");
                return;
            }
        };

        let target_clip_indexes = target_tracks
            .iter()
            .map(|track_id| {
                self.project
                    .track(*track_id)
                    .map_or(0, |track| track.clips.len())
            })
            .collect::<Vec<_>>();

        let mut first_clip = None;
        let mut first_track = self.track_id;
        let mut import_failed: Option<String> = None;
        for (index, track_id) in target_tracks.iter().enumerate() {
            let clip_id = ClipId::new();
            let clip = Clip::new(clip_id, source_id, range, start);
            let clip_index = target_clip_indexes[index];
            match self.stack.execute(
                &mut self.project,
                Box::new(AddClip::new(*track_id, clip.clone(), clip_index)),
            ) {
                Ok(()) => {
                    if first_clip.is_none() {
                        first_clip = Some(clip);
                        first_track = *track_id;
                    }
                }
                Err(error) => {
                    import_failed = Some(format!("Import failed: {error}"));
                    break;
                }
            }
        }

        if let Some(error) = import_failed {
            while self.stack.undo_len() > history_before {
                let _ = self.stack.undo(&mut self.project);
            }
            self.status = error;
            return;
        }

        self.audio
            .insert(source_id, Arc::new(SourceAudio::from_pcm(&buffer)));
        if let Some(clip) = first_clip {
            self.selected_clip = Some(clip.id);
            if let Some((_, clip)) = self.project.clip(clip.id) {
                let end = self.project.clip_timeline_end(clip);
                self.selection = Selection::between(first_track, clip.timeline_start, end, 1);
            }
        }
        self.status = format!(
            "Imported {} · {:.2}s{}",
            name,
            alp_core::frames_to_secs(buffer.frames(), buffer.sample_rate()),
            if target_tracks.len() > 1 {
                format!(" · {} tracks", target_tracks.len())
            } else {
                String::new()
            }
        );
        self.dirty = true;
        self.revision = self.revision.saturating_add(1);
    }

    fn run(&mut self, command: Box<dyn Command>, label: &str) -> bool {
        clear_attached_context(&self.attached_context);
        match self.stack.execute(&mut self.project, command) {
            Ok(()) => {
                self.after_change(label);
                true
            }
            Err(error) => {
                self.status = format!("{label} failed: {error}");
                false
            }
        }
    }

    fn after_change(&mut self, label: &str) {
        if let Err(error) = self.project.validate() {
            let _ = self.stack.undo(&mut self.project);
            self.status = format!("{label} rejected: {error}");
            return;
        }
        if let Some(context) = lock_recover(&self.attached_context).take() {
            self.paths = context.paths;
            self.audio = context.audio;
        }
        if let Some(id) = self.selected_clip
            && self.project.clip(id).is_none()
        {
            self.selected_clip = None;
        }
        self.status = format!("{label} · {} clip(s)", self.clip_count());
        self.dirty = true;
        self.revision = self.revision.saturating_add(1);
    }
}

#[derive(Debug, Clone)]
struct AttachedContext {
    paths: Option<ProjectPaths>,
    audio: HashMap<SourceId, Arc<SourceAudio>>,
}

fn lock_recover<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn clear_attached_context(slot: &Arc<Mutex<Option<AttachedContext>>>) {
    *lock_recover(slot) = None;
}

#[derive(Debug)]
struct AttachedProjectCommand {
    before: Project,
    after: Project,
    before_context: AttachedContext,
    after_context: AttachedContext,
    context: Arc<Mutex<Option<AttachedContext>>>,
}

impl Command for AttachedProjectCommand {
    fn label(&self) -> &'static str {
        "AI edit"
    }

    fn apply(&mut self, project: &mut Project) -> Result<(), alp_core::CommandError> {
        *project = self.after.clone();
        *lock_recover(&self.context) = Some(self.after_context.clone());
        Ok(())
    }

    fn revert(&mut self, project: &mut Project) -> Result<(), alp_core::CommandError> {
        *project = self.before.clone();
        *lock_recover(&self.context) = Some(self.before_context.clone());
        Ok(())
    }
}

/// Test-only fixtures. Never reachable from the desktop app: start-up uses
/// `EditSession::empty`, so no synthetic audio is created in production.
#[cfg(test)]
impl EditSession {
    pub fn demo() -> EditSession {
        demo_inner(None)
    }
}

#[cfg(test)]
fn demo_inner(paths: Option<ProjectPaths>) -> EditSession {
    let mut project = Project::new("Phase 4 demo").expect("valid default project");
    let source_id = SourceId::new();
    let track_id = TrackId::new();
    let frame_count = secs_to_frames(DEMO_SECONDS, project.sample_rate);
    let buffer = demo_fixture_buffer(project.sample_rate, frame_count);
    project.sources.push(
        Source::new(
            source_id,
            "fixture.wav",
            "media/fixture.wav",
            project.sample_rate,
            1,
            frame_count,
        )
        .expect("fixture source")
        .with_peak(buffer.peak()),
    );
    let mut track = Track::new(track_id, "Take 1");
    let first = Clip::new(
        ClipId::new(),
        source_id,
        FrameRange::new(0, secs_to_frames(12.0, project.sample_rate)).expect("range"),
        0,
    );
    let second = Clip::new(
        ClipId::new(),
        source_id,
        FrameRange::new(
            secs_to_frames(13.0, project.sample_rate),
            secs_to_frames(19.0, project.sample_rate),
        )
        .expect("range"),
        secs_to_frames(14.0, project.sample_rate),
    );
    track.clips.push(first.clone());
    track.clips.push(second);
    project.tracks.push(track);
    project.validate().expect("fixture project is valid");

    let mut audio = HashMap::new();
    audio.insert(source_id, Arc::new(SourceAudio::from_pcm(&buffer)));
    let rate = project.sample_rate;
    let attached_context = Arc::new(Mutex::new(None));
    EditSession {
        project,
        stack: CommandStack::new(),
        selection: Selection::between(
            track_id,
            secs_to_frames(2.0, rate),
            secs_to_frames(4.0, rate),
            1,
        ),
        clipboard: Clipboard::default(),
        selected_clip: Some(first.id),
        track_id,
        audio,
        status: "Fixture project ready".into(),
        last_export: None,
        import_rx: None,
        paths,
        attached_context,
        dirty: false,
        revision: 1,
        last_autosave: Instant::now(),
        track_view_modes: HashMap::new(),
        track_spectral_selections: HashMap::new(),
        clip_pan_envelopes: HashMap::new(),
        clip_slip_offsets: HashMap::new(),
    }
}

#[cfg(test)]
pub fn demo_fixture_buffer(sample_rate: u32, frame_count: u64) -> PcmBuffer {
    let samples: Vec<f32> = (0..frame_count)
        .map(|frame| {
            let time = alp_core::frames_to_secs(frame, sample_rate);
            let tone = (std::f32::consts::TAU * 220.0 * time as f32).sin() * 0.28;
            let overtone = (std::f32::consts::TAU * 440.0 * time as f32).sin() * 0.08;
            let envelope = (time as f32 * std::f32::consts::PI / DEMO_SECONDS as f32)
                .sin()
                .abs();
            (tone + overtone) * envelope
        })
        .collect();
    PcmBuffer::new(sample_rate, 1, samples).expect("fixture buffer")
}

fn safe_file_stem(name: &str) -> String {
    let stem: String = name
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() || character == '-' || character == '_' {
                character
            } else {
                '-'
            }
        })
        .collect();
    let stem = stem.trim_matches('-').to_lowercase();
    if stem.is_empty() {
        "audio".into()
    } else {
        stem.chars().take(48).collect()
    }
}

fn short_id(id: ClipId) -> String {
    id.to_string().chars().take(8).collect()
}
