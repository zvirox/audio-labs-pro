//! Extended Tauri IPC commands for track mixing, hardware, plugins, models, voice, and DSP repair.
//!
//! Keeps `commands.rs` concise and delegates all backend logic cleanly to `alp_session`.

use alp_session::{
    AudioDeviceDto, CaptureFileDto, CreateVoiceProfileRequestDto, DesktopTtsReportDto,
    DesktopVoiceProfileDto, DiscoveredPluginDto, FileLoudnessDto, HardwareProfileDto,
    LexiconPreviewDto, LexiconRuleDto, ModelCatalogueItemDto, ModelDownloadCompleteDto,
    ModelStorageInfoDto, PitchShiftReport, PitchShiftRequestDto, PreviewStateDto, RecentProjectDto,
    RecordingReportDto, RecordingStateDto, SpectralRepairReport, SpectralRepairRequestDto,
    SystemStatsDto, TakeFileDto, TimeStretchReport, TimeStretchRequestDto, TimelineDto,
    TranscriptionReport, analyze_file_loudness,
    create_voice_profile as bridge_create_voice_profile, desktop_pitch_shift_file,
    desktop_spectral_repair_file, desktop_time_stretch_file,
    desktop_transcribe_audio as bridge_transcribe_audio, discover_system_plugins,
    get_system_stats as sample_system_stats, list_audio_devices, list_model_catalogue,
    list_voice_profiles, model_is_offline, model_set_offline, preview_lexicon_markup,
    probe_hardware_profile, synthesize_tts_preview, verify_model_integrity,
};
use tauri::{AppHandle, State};

use crate::commands::emit_revision;
use crate::state::AppState;

/// Add a named audio track to the live multitrack session.
#[tauri::command]
pub fn timeline_add_track(
    app: AppHandle,
    name: String,
    state: State<'_, AppState>,
) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    session.add_track(&name)?;
    let dto = session.timeline_dto();
    emit_revision(&app, dto.revision, session.is_dirty(), "add_track");
    Ok(dto)
}

/// Set linear gain (0.0..=2.0) on a track by index.
#[tauri::command]
pub fn timeline_set_track_gain(
    app: AppHandle,
    track_index: usize,
    gain: f32,
    state: State<'_, AppState>,
) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    session.set_track_gain(track_index, gain);
    let dto = session.timeline_dto();
    emit_revision(&app, dto.revision, session.is_dirty(), "set_track_gain");
    Ok(dto)
}

/// Set stereo pan (-1.0..=1.0) on a track by index.
#[tauri::command]
pub fn timeline_set_track_pan(
    app: AppHandle,
    track_index: usize,
    pan: f32,
    state: State<'_, AppState>,
) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    session.set_track_pan(track_index, pan);
    let dto = session.timeline_dto();
    emit_revision(&app, dto.revision, session.is_dirty(), "set_track_pan");
    Ok(dto)
}

/// Toggle mute state on a track by index.
#[tauri::command]
pub fn timeline_toggle_track_mute(
    app: AppHandle,
    track_index: usize,
    state: State<'_, AppState>,
) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    session.toggle_track_mute(track_index);
    let dto = session.timeline_dto();
    emit_revision(&app, dto.revision, session.is_dirty(), "toggle_track_mute");
    Ok(dto)
}

/// Toggle solo state on a track by index.
#[tauri::command]
pub fn timeline_toggle_track_solo(
    app: AppHandle,
    track_index: usize,
    state: State<'_, AppState>,
) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    session.toggle_track_solo(track_index);
    let dto = session.timeline_dto();
    emit_revision(&app, dto.revision, session.is_dirty(), "toggle_track_solo");
    Ok(dto)
}

/// Toggle record-arm state on a track by index.
#[tauri::command]
pub fn timeline_toggle_track_arm(
    app: AppHandle,
    track_index: usize,
    state: State<'_, AppState>,
) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    session.toggle_track_arm(track_index);
    let dto = session.timeline_dto();
    emit_revision(&app, dto.revision, session.is_dirty(), "toggle_track_arm");
    Ok(dto)
}

/// Set master bus linear gain (0.0..=4.0).
#[tauri::command]
pub fn timeline_set_master_gain(
    app: AppHandle,
    gain: f32,
    state: State<'_, AppState>,
) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    session.set_master_gain(gain);
    let dto = session.timeline_dto();
    emit_revision(&app, dto.revision, session.is_dirty(), "set_master_gain");
    Ok(dto)
}

/// Enumerate real ALSA / PipeWire audio output and input devices.
#[tauri::command]
pub fn get_audio_devices() -> Result<Vec<AudioDeviceDto>, String> {
    Ok(list_audio_devices())
}

/// List neural model catalogue entries and on-disk verification states.
#[tauri::command]
pub fn get_model_catalogue() -> Result<Vec<ModelCatalogueItemDto>, String> {
    Ok(list_model_catalogue())
}

/// Verify SHA-256 integrity of an installed neural model.
#[tauri::command]
pub fn verify_model_integrity_cmd(model_id: String) -> Result<ModelCatalogueItemDto, String> {
    verify_model_integrity(&model_id)
}

/// List recently saved projects under the default projects directory.
#[tauri::command]
pub fn project_recent() -> Vec<RecentProjectDto> {
    alp_session::list_recent_projects()
}

/// Stop project playback before a preview starts (mutual exclusion).
fn stop_project_transport(state: &State<'_, AppState>) {
    if let Ok(mut transport) = state.transport.lock() {
        let _ = transport.stop();
    }
}

/// Load an audio file into the preview player (decode on this thread).
#[tauri::command]
pub fn preview_load(state: State<'_, AppState>, path: String) -> Result<PreviewStateDto, String> {
    let mut preview = state
        .preview
        .lock()
        .map_err(|e| format!("preview lock poisoned: {e}"))?;
    preview.load(std::path::Path::new(&path))
}

/// Start preview playback of the loaded file (stops project transport).
#[tauri::command]
pub fn preview_play(state: State<'_, AppState>) -> Result<PreviewStateDto, String> {
    stop_project_transport(&state);
    let mut preview = state
        .preview
        .lock()
        .map_err(|e| format!("preview lock poisoned: {e}"))?;
    preview.play()
}

/// Pause preview playback, preserving position.
#[tauri::command]
pub fn preview_pause(state: State<'_, AppState>) -> Result<PreviewStateDto, String> {
    let mut preview = state
        .preview
        .lock()
        .map_err(|e| format!("preview lock poisoned: {e}"))?;
    Ok(preview.pause())
}

/// Stop preview playback and rewind (file stays loaded).
#[tauri::command]
pub fn preview_stop(state: State<'_, AppState>) -> Result<PreviewStateDto, String> {
    let mut preview = state
        .preview
        .lock()
        .map_err(|e| format!("preview lock poisoned: {e}"))?;
    Ok(preview.stop())
}

/// Seek within the loaded preview file.
#[tauri::command]
pub fn preview_seek(
    state: State<'_, AppState>,
    position_secs: f64,
) -> Result<PreviewStateDto, String> {
    let mut preview = state
        .preview
        .lock()
        .map_err(|e| format!("preview lock poisoned: {e}"))?;
    Ok(preview.seek(position_secs))
}

/// Unload the preview file entirely.
#[tauri::command]
pub fn preview_clear(state: State<'_, AppState>) -> Result<PreviewStateDto, String> {
    let mut preview = state
        .preview
        .lock()
        .map_err(|e| format!("preview lock poisoned: {e}"))?;
    Ok(preview.clear())
}

/// Current preview player snapshot.
#[tauri::command]
pub fn preview_state(state: State<'_, AppState>) -> Result<PreviewStateDto, String> {
    let mut preview = state
        .preview
        .lock()
        .map_err(|e| format!("preview lock poisoned: {e}"))?;
    Ok(preview.state())
}

/// Captures directory for the currently open project (a fallback under the
/// data dir when no project is open), created on demand.
fn resolve_captures_dir(state: &State<'_, AppState>) -> Result<std::path::PathBuf, String> {
    let root = {
        let session = state
            .session
            .lock()
            .map_err(|e| format!("session lock poisoned: {e}"))?;
        session.project_root()
    };
    alp_session::resolve_captures_dir(root.as_deref())
}

/// Start recording a take into the project captures dir (stops preview
/// playback first). `device` is an exact input-device name; `None` uses the
/// system default input. `monitor` copies the input to the output.
#[tauri::command]
pub fn recording_start(
    state: State<'_, AppState>,
    device: Option<String>,
    monitor: bool,
) -> Result<RecordingStateDto, String> {
    if let Ok(mut preview) = state.preview.lock() {
        preview.clear();
    }
    let dir = resolve_captures_dir(&state)?;
    let path = alp_session::next_capture_path(&dir);
    let mut recording = state
        .recording
        .lock()
        .map_err(|e| format!("recording lock poisoned: {e}"))?;
    recording.start(&path, device.as_deref(), monitor)
}

/// Stop the running recording and finalize its WAV.
#[tauri::command]
pub fn recording_stop(state: State<'_, AppState>) -> Result<RecordingReportDto, String> {
    let mut recording = state
        .recording
        .lock()
        .map_err(|e| format!("recording lock poisoned: {e}"))?;
    recording.stop()
}

/// Live recording snapshot (state, elapsed, input meters).
#[tauri::command]
pub fn recording_state(state: State<'_, AppState>) -> Result<RecordingStateDto, String> {
    let recording = state
        .recording
        .lock()
        .map_err(|e| format!("recording lock poisoned: {e}"))?;
    Ok(recording.state())
}

/// List recorded takes in the current project's captures dir.
#[tauri::command]
pub fn captures_list(state: State<'_, AppState>) -> Result<Vec<CaptureFileDto>, String> {
    let dir = resolve_captures_dir(&state)?;
    Ok(alp_session::list_captures(&dir))
}

/// Delete one recorded take (confined to the captures dir; refuses the
/// take currently being recorded).
#[tauri::command]
pub fn captures_delete(state: State<'_, AppState>, path: String) -> Result<(), String> {
    let dir = resolve_captures_dir(&state)?;
    {
        let recording = state
            .recording
            .lock()
            .map_err(|e| format!("recording lock poisoned: {e}"))?;
        if recording
            .active_path()
            .is_some_and(|active| active == std::path::Path::new(&path))
        {
            return Err("stop the recording before deleting its take".to_string());
        }
    }
    alp_session::delete_capture(&dir, &path)
}

/// List persisted takes from the takes library.
#[tauri::command]
pub fn takes_list() -> Vec<TakeFileDto> {
    alp_session::list_takes()
}

/// Delete one persisted take (confined to the takes directory).
#[tauri::command]
pub fn takes_delete(path: String) -> Result<(), String> {
    alp_session::delete_take(&path)
}

/// Accept a model's license terms (persisted; required before download).
#[tauri::command]
pub fn model_accept_license(id: String) -> Result<(), String> {
    alp_session::accept_model_license(&id)
}

/// Start downloading a model on a background thread; progress and completion
/// arrive as `model_download_progress` / `model_download_complete` events.
/// Returns immediately. Refuses when a download is already running, while
/// offline (backend gate), or for built-in models (backend gate).
#[tauri::command]
pub fn model_download(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    use tauri::Emitter;
    let cancel = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    {
        let mut slot = state
            .model_download
            .lock()
            .map_err(|e| format!("model download lock poisoned: {e}"))?;
        if slot.is_some() {
            return Err("a model download is already in progress".to_string());
        }
        *slot = Some((id.clone(), std::sync::Arc::clone(&cancel)));
    }
    let thread_state = state.inner().clone();
    std::thread::spawn(move || {
        let app_progress = app.clone();
        let result = alp_session::download_model(&id, &cancel, move |progress| {
            let _ = app_progress.emit("model_download_progress", progress);
        });
        if let Ok(mut slot) = thread_state.model_download.lock() {
            *slot = None;
        }
        match result {
            Ok(done) => {
                let _ = app.emit("model_download_complete", done);
            }
            Err(error) => {
                let _ = app.emit(
                    "model_download_complete",
                    ModelDownloadCompleteDto {
                        model_id: id,
                        ok: false,
                        error: Some(error),
                        bytes_downloaded: 0,
                    },
                );
            }
        }
    });
    Ok(())
}

/// Cancel the running model download (the `.part` file remains resumable).
#[tauri::command]
pub fn model_download_cancel(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let slot = state
        .model_download
        .lock()
        .map_err(|e| format!("model download lock poisoned: {e}"))?;
    match slot.as_ref() {
        Some((active_id, flag)) if *active_id == id => {
            flag.store(true, std::sync::atomic::Ordering::Relaxed);
            Ok(())
        }
        _ => Err(format!("no download in progress for '{id}'")),
    }
}

/// Remove a downloaded model (refuses built-ins and in-use models).
/// Returns the number of bytes freed.
#[tauri::command]
pub fn model_remove(id: String) -> Result<u64, String> {
    alp_session::remove_model(&id)
}

/// Model storage directory and free/total space.
#[tauri::command]
pub fn model_storage_info() -> ModelStorageInfoDto {
    alp_session::model_storage_info()
}

/// Open the model storage folder in the system file manager.
#[tauri::command]
pub fn model_open_storage() -> Result<(), String> {
    alp_session::open_model_storage()
}

/// Read the persisted model offline mode.
#[tauri::command]
pub fn get_model_offline() -> bool {
    model_is_offline()
}

/// Persist the model offline mode (the downloader refuses network fetches).
#[tauri::command]
pub fn set_model_offline(offline: bool) {
    model_set_offline(offline);
}

/// Probe host CPU, RAM, and GPU telemetry.
#[tauri::command]
pub fn get_hardware_profile() -> Result<HardwareProfileDto, String> {
    Ok(probe_hardware_profile())
}

/// Live host snapshot (CPU load, RAM, temperature, disk) for System Health.
#[tauri::command]
pub fn get_system_stats() -> Result<SystemStatsDto, String> {
    Ok(sample_system_stats())
}

/// Scan and return real Linux CLAP, LV2, and VST3 plugins.
#[tauri::command]
pub fn get_discovered_plugins() -> Result<Vec<DiscoveredPluginDto>, String> {
    discover_system_plugins()
}

/// List stored local voice profiles.
#[tauri::command]
pub fn get_voice_profiles() -> Result<Vec<DesktopVoiceProfileDto>, String> {
    list_voice_profiles()
}

/// Create a cloned voice profile with a validated, persisted consent record.
#[tauri::command]
pub fn create_voice_profile(
    request: CreateVoiceProfileRequestDto,
) -> Result<DesktopVoiceProfileDto, String> {
    bridge_create_voice_profile(request)
}

/// Delete a user voice profile (built-ins are refused by the bridge).
#[tauri::command]
pub fn voice_delete(id: String) -> Result<(), String> {
    alp_session::delete_voice_profile(&id)
}

/// Rename a user voice profile (built-ins are refused by the bridge).
#[tauri::command]
pub fn voice_rename(id: String, name: String) -> Result<DesktopVoiceProfileDto, String> {
    alp_session::rename_voice_profile(&id, &name)
}

/// Duplicate a voice profile as a new user-owned copy.
#[tauri::command]
pub fn voice_duplicate(id: String) -> Result<DesktopVoiceProfileDto, String> {
    alp_session::duplicate_voice_profile(&id)
}

/// Export a voice profile to a `.alpvoice` bundle at the chosen path.
#[tauri::command]
pub fn voice_export(id: String, path: String) -> Result<(), String> {
    alp_session::export_voice_profile(&id, &path)
}

/// Import a voice profile from a `.alpvoice` bundle. Never overwrites an
/// existing profile (collisions and built-ins install as fresh copies).
#[tauri::command]
pub fn voice_import(path: String) -> Result<DesktopVoiceProfileDto, String> {
    alp_session::import_voice_profile(&path)
}

/// Synthesize speech into a WAV take using the active voice backend.
#[tauri::command]
pub fn desktop_tts_synthesize(
    voice_id: String,
    text: String,
    speed: f32,
) -> Result<DesktopTtsReportDto, String> {
    synthesize_tts_preview(&voice_id, &text, speed)
}

/// Preview pronunciation lexicon substitution and inline markup parsing.
#[tauri::command]
pub fn apply_pronunciation_lexicon(
    rules: Vec<LexiconRuleDto>,
    text: String,
) -> Result<LexiconPreviewDto, String> {
    Ok(preview_lexicon_markup(rules, &text))
}

/// Run offline spectral notch/harmonic repair on an audio file.
#[tauri::command]
pub fn dsp_spectral_repair_file(
    request: SpectralRepairRequestDto,
) -> Result<SpectralRepairReport, String> {
    desktop_spectral_repair_file(&request)
}

/// Run offline WSOLA pitch-preserving time stretch on an audio file.
#[tauri::command]
pub fn dsp_time_stretch_file(request: TimeStretchRequestDto) -> Result<TimeStretchReport, String> {
    desktop_time_stretch_file(&request)
}

/// Run an offline resample+WSOLA pitch shift, preserving duration.
#[tauri::command]
pub fn dsp_pitch_shift_file(request: PitchShiftRequestDto) -> Result<PitchShiftReport, String> {
    desktop_pitch_shift_file(&request)
}

/// Measure integrated LUFS, sample peak, and true peak of an audio file.
#[tauri::command]
pub fn analyze_audio_file_loudness(path: String) -> Result<FileLoudnessDto, String> {
    analyze_file_loudness(&path)
}

/// Transcribe an audio file with word-level timestamps.
#[tauri::command]
pub fn desktop_transcribe_audio(path: String) -> Result<TranscriptionReport, String> {
    bridge_transcribe_audio(&path)
}
