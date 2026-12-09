//! Typed Tauri IPC command handlers.
//!
//! Connects the React frontend to the headless `alp_session::EditSession` and
//! `alp_session::PersistedWorkspace`.

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, State};

use alp_session::{
    AcxChapterFileDto, AcxQaReport, AiActivityEntry, AiControlStatus, ApprovalDecision,
    BiquadBandDto, BiquadResponseDto, EditSession, FrequencyScale, M4bExportReport,
    M4bExportRequestDto, MacroJobReport, MacroRequest, MeterFrame, PanelManager, PermissionTier,
    PersistedWorkspace, ProjectSummary, RateFitReport, RateFitRequestDto, RemuxReport, Size,
    SpectralSelectionDto, SpectrogramConfig, SpectrogramData, StemSeparationReport,
    StemSeparationRequestDto, TimelineDto, TimelinePanPointDto, TransportController,
    TransportState, VideoRemuxRequestDto, WaveformPeaksDto, WindowType, analyze_acx_files,
    compute_biquad_response, dsp_macro_execute, export_audiobook_m4b, fit_rate, remux_video,
    separate_stems,
};

use crate::display::DisplayReport;
use crate::plugin_window::{PluginWindowInfo, embed_editor, release_editor};
use crate::state::AppState;

/// Payload emitted when the project revision changes.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionRevisionPayload {
    pub revision: u64,
    pub is_dirty: bool,
    pub reason: String,
}

/// Retrieve the authoritative summary of the current live editing session.
#[tauri::command]
pub fn get_project_summary(state: State<'_, AppState>) -> Result<ProjectSummary, String> {
    let session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    Ok(session.project_summary())
}

/// Replace the live session and reset the transport to its duration.
fn replace_session(state: &State<'_, AppState>, next: EditSession) {
    let duration = next.duration_secs();
    let sample_rate = next.project().sample_rate;
    if let Ok(mut session) = state.session.lock() {
        *session = next;
    }
    if let Ok(mut transport) = state.transport.lock() {
        let _ = transport.stop();
        *transport = TransportController::new(duration, sample_rate);
    }
}

/// Create a new empty project in a fresh folder under the default projects dir.
#[tauri::command]
pub fn project_new(app: AppHandle, state: State<'_, AppState>) -> Result<ProjectSummary, String> {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    let root = crate::state::default_project_root()
        .parent()
        .map_or_else(
            || std::path::PathBuf::from("."),
            std::path::Path::to_path_buf,
        )
        .join(format!("project-{stamp}"));
    let session = EditSession::open_or_demo(root);
    let summary = session.project_summary();
    replace_session(&state, session);
    emit_revision(&app, summary.revision, summary.is_dirty, "new project");
    Ok(summary)
}

/// Open a project folder (or its project.json) chosen by the user.
#[tauri::command]
pub fn project_open(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<ProjectSummary, String> {
    let session = EditSession::open_strict(std::path::Path::new(&path))?;
    let summary = session.project_summary();
    replace_session(&state, session);
    emit_revision(&app, summary.revision, summary.is_dirty, "open project");
    Ok(summary)
}

/// Save the live project to its bound folder.
#[tauri::command]
pub fn project_save(app: AppHandle, state: State<'_, AppState>) -> Result<ProjectSummary, String> {
    let summary = {
        let mut session = state
            .session
            .lock()
            .map_err(|e| format!("session lock poisoned: {e}"))?;
        session.save_project()?;
        session.project_summary()
    };
    emit_revision(&app, summary.revision, summary.is_dirty, "save project");
    Ok(summary)
}

/// Save the live project into a user-chosen folder (media copied along).
#[tauri::command]
pub fn project_save_as(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<ProjectSummary, String> {
    let summary = {
        let mut session = state
            .session
            .lock()
            .map_err(|e| format!("session lock poisoned: {e}"))?;
        session.save_project_as(std::path::Path::new(&path))?;
        session.project_summary()
    };
    emit_revision(&app, summary.revision, summary.is_dirty, "save project as");
    Ok(summary)
}

/// Close the live project back to an empty untitled session (no folder).
#[tauri::command]
pub fn project_close(app: AppHandle, state: State<'_, AppState>) -> Result<ProjectSummary, String> {
    let session = EditSession::empty(None);
    let summary = session.project_summary();
    replace_session(&state, session);
    emit_revision(&app, summary.revision, summary.is_dirty, "close project");
    Ok(summary)
}

/// Retrieve the persisted workspace preferences and panel configuration.
#[tauri::command]
pub fn get_workspace_state(state: State<'_, AppState>) -> Result<PersistedWorkspace, String> {
    let workspace = state
        .workspace
        .lock()
        .map_err(|e| format!("workspace lock poisoned: {e}"))?;
    Ok(workspace.clone())
}

/// Save updated workspace preferences and panel configuration to disk.
#[tauri::command]
pub fn save_workspace_state(
    workspace: PersistedWorkspace,
    state: State<'_, AppState>,
) -> Result<(), String> {
    workspace.save_default()?;
    let mut lock = state
        .workspace
        .lock()
        .map_err(|e| format!("workspace lock poisoned: {e}"))?;
    *lock = workspace;
    Ok(())
}

/// Reset panels to default arrangement and persist to disk.
#[tauri::command]
pub fn reset_workspace_layout(state: State<'_, AppState>) -> Result<PersistedWorkspace, String> {
    let mut lock = state
        .workspace
        .lock()
        .map_err(|e| format!("workspace lock poisoned: {e}"))?;
    let pm = PanelManager::default_for(Size::new(1280.0, 800.0));
    lock.panels = pm.panels().to_vec();
    lock.save_default()?;
    Ok(lock.clone())
}

/// Retrieve the window display inspection report (session, desktop, handles).
#[tauri::command]
pub fn get_display_report(state: State<'_, AppState>) -> Result<DisplayReport, String> {
    let display = state
        .display
        .lock()
        .map_err(|e| format!("display lock poisoned: {e}"))?;
    Ok(display.clone())
}

/// Start audio playback via the transport controller.
#[tauri::command]
pub fn play_transport(state: State<'_, AppState>) -> Result<TransportState, String> {
    if let Ok(mut preview) = state.preview.lock() {
        preview.stop();
    }
    let session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    let mut transport = state
        .transport
        .lock()
        .map_err(|e| format!("transport lock poisoned: {e}"))?;
    transport.play(&session)
}

/// Pause audio playback, preserving the current playhead position.
#[tauri::command]
pub fn pause_transport(state: State<'_, AppState>) -> Result<TransportState, String> {
    let mut transport = state
        .transport
        .lock()
        .map_err(|e| format!("transport lock poisoned: {e}"))?;
    transport.pause()
}

/// Stop audio playback and rewind playhead.
#[tauri::command]
pub fn stop_transport(state: State<'_, AppState>) -> Result<TransportState, String> {
    let mut transport = state
        .transport
        .lock()
        .map_err(|e| format!("transport lock poisoned: {e}"))?;
    transport.stop()
}

/// Seek audio playhead to a specific position in seconds.
#[tauri::command]
pub fn seek_transport(
    position_secs: f64,
    state: State<'_, AppState>,
) -> Result<TransportState, String> {
    let mut transport = state
        .transport
        .lock()
        .map_err(|e| format!("transport lock poisoned: {e}"))?;
    transport.seek(position_secs)
}

/// Set master output volume (0.0..=1.5).
#[tauri::command]
pub fn set_transport_volume(
    volume: f32,
    state: State<'_, AppState>,
) -> Result<TransportState, String> {
    let mut transport = state
        .transport
        .lock()
        .map_err(|e| format!("transport lock poisoned: {e}"))?;
    transport.set_volume(volume);
    Ok(transport.state())
}

/// Configure loop playback boundaries and state.
#[tauri::command]
pub fn set_transport_loop(
    enabled: bool,
    start_secs: f64,
    end_secs: f64,
    state: State<'_, AppState>,
) -> Result<TransportState, String> {
    let mut transport = state
        .transport
        .lock()
        .map_err(|e| format!("transport lock poisoned: {e}"))?;
    transport.set_loop(enabled, start_secs, end_secs);
    Ok(transport.state())
}

/// Retrieve the current authoritative transport state.
#[tauri::command]
pub fn get_transport_state(state: State<'_, AppState>) -> Result<TransportState, String> {
    let transport = state
        .transport
        .lock()
        .map_err(|e| format!("transport lock poisoned: {e}"))?;
    Ok(transport.state())
}

/// Retrieve the multi-level peak pyramid for the active session.
#[tauri::command]
pub fn get_waveform_peaks(state: State<'_, AppState>) -> Result<WaveformPeaksDto, String> {
    let session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    TransportController::build_peaks_for_session(&session)
}

/// Stream live calibrated meter frames to the UI over Tauri Channel at ~30 Hz.
#[tauri::command]
pub fn subscribe_meters(
    on_event: Channel<MeterFrame>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let transport_clone = state.transport.clone();
    std::thread::spawn(move || {
        loop {
            let frame = {
                let Ok(mut transport) = transport_clone.lock() else {
                    break;
                };
                transport.tick()
            };
            if on_event.send(frame).is_err() {
                // UI receiver disconnected or closed
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(33));
        }
    });
    Ok(())
}

pub(crate) fn emit_revision(app: &AppHandle, revision: u64, is_dirty: bool, reason: &str) {
    let payload = SessionRevisionPayload {
        revision,
        is_dirty,
        reason: reason.to_string(),
    };
    let _ = app.emit("session_revision_changed", &payload);
}

/// Import an audio file onto the timeline (decode + add clip).
#[tauri::command]
pub fn timeline_import_audio(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<TimelineDto, String> {
    let dto = {
        let mut session = state
            .session
            .lock()
            .map_err(|e| format!("session lock poisoned: {e}"))?;
        alp_session::import_audio_to_timeline(&mut session, &path)?
    };
    emit_revision(&app, dto.revision, true, "import audio");
    Ok(dto)
}

/// Render the timeline mix to a WAV or FLAC file.
#[tauri::command]
pub fn timeline_export(
    state: State<'_, AppState>,
    path: String,
    format: String,
) -> Result<alp_session::ExportTimelineReportDto, String> {
    let session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    alp_session::export_session_timeline(&session, &path, &format)
}

/// Retrieve the full multitrack timeline state.
#[tauri::command]
pub fn get_timeline_state(state: State<'_, AppState>) -> Result<TimelineDto, String> {
    let session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    Ok(session.timeline_dto())
}

/// Undo the last edit operation on the session command stack.
#[tauri::command]
pub fn timeline_undo(app: AppHandle, state: State<'_, AppState>) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    session.undo();
    let dto = session.timeline_dto();
    emit_revision(&app, dto.revision, session.is_dirty(), "undo");
    Ok(dto)
}

/// Redo the next undone edit operation on the session command stack.
#[tauri::command]
pub fn timeline_redo(app: AppHandle, state: State<'_, AppState>) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    session.redo();
    let dto = session.timeline_dto();
    emit_revision(&app, dto.revision, session.is_dirty(), "redo");
    Ok(dto)
}

/// Split an identified clip at a timestamp in seconds.
#[tauri::command]
pub fn timeline_split_clip(
    app: AppHandle,
    clip_id: String,
    split_secs: f64,
    state: State<'_, AppState>,
) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    session.split_clip_at(&clip_id, split_secs)?;
    let dto = session.timeline_dto();
    emit_revision(&app, dto.revision, session.is_dirty(), "split_clip");
    Ok(dto)
}

/// Delete selected range or clip with optional ripple shift.
#[tauri::command]
pub fn timeline_delete_selected(
    app: AppHandle,
    ripple: bool,
    state: State<'_, AppState>,
) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    session.delete(ripple);
    let dto = session.timeline_dto();
    emit_revision(&app, dto.revision, session.is_dirty(), "delete");
    Ok(dto)
}

/// Cut selected timeline range to clipboard.
#[tauri::command]
pub fn timeline_cut(
    app: AppHandle,
    ripple: bool,
    state: State<'_, AppState>,
) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    session.cut();
    if ripple {
        session.delete(true);
    }
    let dto = session.timeline_dto();
    emit_revision(&app, dto.revision, session.is_dirty(), "cut");
    Ok(dto)
}

/// Copy selected timeline range to clipboard.
#[tauri::command]
pub fn timeline_copy(state: State<'_, AppState>) -> Result<(), String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    session.copy();
    Ok(())
}

/// Paste clipboard contents into the active track.
#[tauri::command]
pub fn timeline_paste(app: AppHandle, state: State<'_, AppState>) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    session.paste();
    let dto = session.timeline_dto();
    emit_revision(&app, dto.revision, session.is_dirty(), "paste");
    Ok(dto)
}

/// Move a clip to a target track and timeline position.
#[tauri::command]
pub fn timeline_move_clip(
    app: AppHandle,
    clip_id: String,
    target_track_id: String,
    new_start_secs: f64,
    state: State<'_, AppState>,
) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    session.move_clip_by_id(&clip_id, &target_track_id, new_start_secs)?;
    let dto = session.timeline_dto();
    emit_revision(&app, dto.revision, session.is_dirty(), "move_clip");
    Ok(dto)
}

/// Trim a clip's boundaries non-destructively.
#[tauri::command]
pub fn timeline_trim_clip(
    app: AppHandle,
    clip_id: String,
    new_start_secs: f64,
    new_duration_secs: f64,
    state: State<'_, AppState>,
) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    session.trim_clip_by_id(&clip_id, new_start_secs, new_duration_secs)?;
    let dto = session.timeline_dto();
    emit_revision(&app, dto.revision, session.is_dirty(), "trim_clip");
    Ok(dto)
}

/// Set fade-in and fade-out durations on a clip.
#[tauri::command]
pub fn timeline_set_clip_fades(
    app: AppHandle,
    clip_id: String,
    fade_in_secs: f64,
    fade_out_secs: f64,
    state: State<'_, AppState>,
) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    session.set_clip_fades_by_id(&clip_id, fade_in_secs, fade_out_secs)?;
    let dto = session.timeline_dto();
    emit_revision(&app, dto.revision, session.is_dirty(), "set_clip_fades");
    Ok(dto)
}

/// Set volume envelope points on a clip.
#[tauri::command]
pub fn timeline_set_clip_envelope(
    app: AppHandle,
    clip_id: String,
    points: Vec<(f64, f32)>,
    state: State<'_, AppState>,
) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    session.set_clip_envelope_by_id(&clip_id, points)?;
    let dto = session.timeline_dto();
    emit_revision(&app, dto.revision, session.is_dirty(), "set_clip_envelope");
    Ok(dto)
}

/// Configure or clear loop playback boundaries.
#[tauri::command]
pub fn timeline_set_loop_range(
    app: AppHandle,
    start_secs: f64,
    end_secs: f64,
    enabled: bool,
    state: State<'_, AppState>,
) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    if enabled {
        session.set_loop_range(start_secs, end_secs);
    } else {
        session.clear_loop_range();
    }
    let dto = session.timeline_dto();
    emit_revision(&app, dto.revision, session.is_dirty(), "set_loop_range");
    Ok(dto)
}

/// Add an annotated cue marker to the timeline.
#[tauri::command]
pub fn timeline_add_marker(
    app: AppHandle,
    time_secs: f64,
    label: String,
    state: State<'_, AppState>,
) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    session.add_marker(time_secs, label);
    let dto = session.timeline_dto();
    emit_revision(&app, dto.revision, session.is_dirty(), "add_marker");
    Ok(dto)
}

/// Remove a cue marker by its identifier.
#[tauri::command]
pub fn timeline_remove_marker(
    app: AppHandle,
    marker_id: String,
    state: State<'_, AppState>,
) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    if let Ok(id) = marker_id.parse() {
        session.remove_marker(id);
    }
    let dto = session.timeline_dto();
    emit_revision(&app, dto.revision, session.is_dirty(), "remove_marker");
    Ok(dto)
}

/// Select a clip by identifier, or clear clip selection with None.
#[tauri::command]
pub fn timeline_select_clip(
    clip_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    if let Some(id_str) = clip_id
        && let Ok(id) = id_str.parse()
    {
        session.select_clip(id);
    }
    Ok(session.timeline_dto())
}

/// Set in-out editing selection range in seconds.
#[tauri::command]
pub fn timeline_set_selection(
    start_secs: f64,
    end_secs: f64,
    state: State<'_, AppState>,
) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;
    session.set_selection(start_secs, end_secs);
    Ok(session.timeline_dto())
}

/// Compute high-resolution spectrogram for an audio clip.
#[tauri::command]
pub fn get_clip_spectrogram(
    clip_id: String,
    fft_size: Option<usize>,
    window_type: Option<String>,
    freq_scale: Option<String>,
    num_freq_bins: Option<usize>,
    state: State<'_, AppState>,
) -> Result<SpectrogramData, String> {
    let session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;

    let mut config = SpectrogramConfig::default();
    if let Some(sz) = fft_size {
        config.fft_size = sz;
        config.hop_size = sz / 4;
    }
    if let Some(w) = window_type {
        config.window_type = match w.to_lowercase().as_str() {
            "hamming" => WindowType::Hamming,
            "blackmanharris" | "blackman_harris" => WindowType::BlackmanHarris,
            "rectangular" => WindowType::Rectangular,
            _ => WindowType::Hanning,
        };
    }
    if let Some(s) = freq_scale {
        config.freq_scale = match s.to_lowercase().as_str() {
            "linear" => FrequencyScale::Linear,
            "mel" => FrequencyScale::Mel,
            _ => FrequencyScale::Logarithmic,
        };
    }
    if let Some(bins) = num_freq_bins {
        config.num_freq_bins = bins;
    }

    session.compute_clip_spectrogram_by_id(&clip_id, Some(config))
}

/// Compute the real biquad magnitude/phase response for the active EQ chain.
#[tauri::command]
pub fn effects_get_response(
    bands: Vec<BiquadBandDto>,
    sample_rate: Option<u32>,
    points: Option<usize>,
    state: State<'_, AppState>,
) -> Result<BiquadResponseDto, String> {
    let rate = if let Some(rate) = sample_rate {
        rate
    } else {
        let session = state
            .session
            .lock()
            .map_err(|e| format!("session lock poisoned: {e}"))?;
        session.project_summary().sample_rate
    };
    Ok(compute_biquad_response(&bands, rate, points.unwrap_or(160)))
}

/// Run an offline DSP macro batch over a directory of audio files.
#[tauri::command]
pub fn dsp_macro_batch(request: MacroRequest) -> Result<MacroJobReport, String> {
    dsp_macro_execute(&request)
}

/// Parent a native plugin editor window under the studio window (X11 only).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn plugin_editor_open(
    plugin_id: String,
    xid: u32,
    x: i16,
    y: i16,
    width: u32,
    height: u32,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let mut registry = state
        .plugin_windows
        .lock()
        .map_err(|error| format!("plugin window lock poisoned: {error}"))?;
    embed_editor(&mut registry, plugin_id, xid, x, y, width, height)
}

/// Unmap and forget a native plugin editor window.
#[tauri::command]
pub fn plugin_editor_close(plugin_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let mut registry = state
        .plugin_windows
        .lock()
        .map_err(|error| format!("plugin window lock poisoned: {error}"))?;
    release_editor(&mut registry, &plugin_id)
}

/// List currently hosted native plugin editor windows.
#[tauri::command]
pub fn plugin_editor_list(state: State<'_, AppState>) -> Result<Vec<PluginWindowInfo>, String> {
    let registry = state
        .plugin_windows
        .lock()
        .map_err(|error| format!("plugin window lock poisoned: {error}"))?;
    Ok(registry.list())
}

/// Separate a mixed audio file into four stems via the inference daemon.
#[tauri::command]
pub fn dubbing_separate_stems(
    request: StemSeparationRequestDto,
) -> Result<StemSeparationReport, String> {
    separate_stems(&request)
}

/// Fit a rendered take to a target dialogue window.
#[tauri::command]
pub fn dubbing_fit_rate(request: RateFitRequestDto) -> Result<RateFitReport, String> {
    fit_rate(&request)
}

/// Remux a video with a dubbed audio track without re-encoding video.
#[tauri::command]
pub fn dubbing_remux(request: VideoRemuxRequestDto) -> Result<RemuxReport, String> {
    remux_video(&request)
}

/// Analyse chapter audio files against ACX publication targets.
#[tauri::command]
pub fn audiobook_acx_analyze(chapters: Vec<AcxChapterFileDto>) -> Result<AcxQaReport, String> {
    analyze_acx_files(&chapters)
}

/// Export a rendered master as a chaptered M4B audiobook.
#[tauri::command]
pub fn audiobook_export_m4b(request: M4bExportRequestDto) -> Result<M4bExportReport, String> {
    export_audiobook_m4b(&request)
}

/// Set view mode (waveform, spectrogram, or split) for a track.
#[tauri::command]
pub fn timeline_set_track_view_mode(
    app: AppHandle,
    track_id: String,
    view_mode: String,
    state: State<'_, AppState>,
) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;

    session.set_track_view_mode_by_id(&track_id, &view_mode)?;
    let dto = session.timeline_dto();
    emit_revision(
        &app,
        dto.revision,
        session.is_dirty(),
        "set_track_view_mode",
    );
    Ok(dto)
}

/// Set or clear 2D spectral selection bounding box for a track.
#[tauri::command]
pub fn timeline_set_spectral_selection(
    app: AppHandle,
    track_id: String,
    selection: Option<SpectralSelectionDto>,
    state: State<'_, AppState>,
) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;

    session.set_spectral_selection_by_id(&track_id, selection)?;
    let dto = session.timeline_dto();
    emit_revision(
        &app,
        dto.revision,
        session.is_dirty(),
        "set_spectral_selection",
    );
    Ok(dto)
}

/// Set stereo pan automation envelope points for a clip.
#[tauri::command]
pub fn timeline_set_clip_pan_envelope(
    app: AppHandle,
    clip_id: String,
    points: Vec<TimelinePanPointDto>,
    state: State<'_, AppState>,
) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;

    let raw_points: Vec<(f64, f32)> = points.into_iter().map(|p| (p.offset_secs, p.pan)).collect();
    session.set_clip_pan_envelope_by_id(&clip_id, raw_points)?;
    let dto = session.timeline_dto();
    emit_revision(
        &app,
        dto.revision,
        session.is_dirty(),
        "set_clip_pan_envelope",
    );
    Ok(dto)
}

/// Slip audio content within fixed clip boundaries.
#[tauri::command]
pub fn timeline_slip_clip(
    app: AppHandle,
    clip_id: String,
    delta_secs: f64,
    state: State<'_, AppState>,
) -> Result<TimelineDto, String> {
    let mut session = state
        .session
        .lock()
        .map_err(|e| format!("session lock poisoned: {e}"))?;

    session.slip_clip_by_id(&clip_id, delta_secs)?;
    let dto = session.timeline_dto();
    emit_revision(&app, dto.revision, session.is_dirty(), "slip_clip");
    Ok(dto)
}

/// Query the current status of the AI control socket and attached agents.
#[tauri::command]
pub fn get_ai_status(state: State<'_, AppState>) -> Result<AiControlStatus, String> {
    let ai = state
        .ai
        .lock()
        .map_err(|e| format!("ai lock poisoned: {e}"))?;
    Ok(ai.status())
}

/// Toggle the AI control socket on/off.
#[tauri::command]
pub fn toggle_ai_control(state: State<'_, AppState>) -> Result<AiControlStatus, String> {
    let mut ai = state
        .ai
        .lock()
        .map_err(|e| format!("ai lock poisoned: {e}"))?;
    if ai.is_enabled() {
        ai.stop("stopped by operator");
        Ok(ai.status())
    } else {
        let runtime = std::env::var_os("XDG_RUNTIME_DIR")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(std::env::temp_dir);
        let tier = ai.tier();
        ai.start(&runtime, tier)
    }
}

/// Set the permission tier for attached AI/MCP clients.
#[tauri::command]
pub fn set_ai_permission_tier(
    tier: String,
    state: State<'_, AppState>,
) -> Result<AiControlStatus, String> {
    let mut ai = state
        .ai
        .lock()
        .map_err(|e| format!("ai lock poisoned: {e}"))?;
    let parsed_tier = match tier.to_lowercase().as_str() {
        "observe" => PermissionTier::Observe,
        "export" => PermissionTier::Export,
        _ => PermissionTier::Edit,
    };
    ai.set_tier(parsed_tier);
    Ok(ai.status())
}

/// Respond to an incoming client approval request.
#[tauri::command]
pub fn respond_ai_approval(
    client_id: String,
    decision: String,
    remember: bool,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let mut ai = state
        .ai
        .lock()
        .map_err(|e| format!("ai lock poisoned: {e}"))?;
    let approval_decision = match decision.to_lowercase().as_str() {
        "session" => ApprovalDecision::Session,
        "always" => ApprovalDecision::Always,
        _ => ApprovalDecision::Deny,
    };
    Ok(ai.respond_approval(&client_id, approval_decision, remember))
}

/// Retrieve the recent AI activity and audit logs.
#[tauri::command]
pub fn get_ai_activity_log(state: State<'_, AppState>) -> Result<Vec<AiActivityEntry>, String> {
    let ai = state
        .ai
        .lock()
        .map_err(|e| format!("ai lock poisoned: {e}"))?;
    Ok(ai.activity_log())
}

/// Convenience undo specifically for AI operations.
#[tauri::command]
pub fn undo_ai_change(app: AppHandle, state: State<'_, AppState>) -> Result<TimelineDto, String> {
    timeline_undo(app, state)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_app_state_initialization() {
        let state = AppState::new();
        let session = state.session.lock().unwrap();
        assert_eq!(session.project().name, "Untitled");

        let transport = state.transport.lock().unwrap();
        let t_state = transport.state();
        assert!(!t_state.playing);
        assert_eq!(t_state.position_secs, 0.0);
    }
}
