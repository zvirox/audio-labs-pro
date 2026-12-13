//! Project editing session, worker queue, and workspace persistence for Audio Labs Pro.
//!
//! `alp-session` is the headless coordination layer for desktop applications (both the
//! legacy iced interface and the target Tauri 2 / React shell). It owns:
//! - [`EditSession`]: active project, timeline commands, undo/redo stack, and audio sources.
//! - [`JobQueue`]: non-blocking background workers for exports, peak builds, and audio decoding.
//! - [`PersistedWorkspace`]: layout, theme, and window preferences persisted to disk.
//! - [`PanelManager`]: headless floating/docked panel geometry and z-order.
//! - [`TransportController`]: audio playback coordination, meter streaming, and peak pyramids.

pub mod ai;
pub mod audiobook_mastering;
pub mod dubbing;
pub mod effects;
pub mod jobs;
pub mod macro_bridge;
pub mod panels;
pub mod preview;
pub mod recording;
pub mod session;
pub mod starship;
pub mod studio_bridges;
pub mod timeline;
pub mod transport;
pub mod workspace;

/// Runs the headless MCP stdio server for the desktop `--mcp` dispatch
/// (Starship 17.36). Dependency law (`scripts/check-deps.sh`) allows
/// `alp-desktop` to depend only on `alp-session`, and this crate already
/// depends on `alp-mcp`, so the desktop reaches the `alp-mcp` headless loop
/// through this facade instead of linking `alp-mcp` directly.
pub fn run_headless_mcp_server(
    workspace: &std::path::Path,
) -> Result<(), Box<dyn std::error::Error>> {
    alp_mcp::headless::run_stdio(workspace)
}

pub use ai::{AiActivityEntry, AiControlManager, AiControlStatus, AiEvent};
pub use alp_api::AcxQaReport;
pub use alp_api::PermissionTier;
pub use alp_api::ProjectSummary;
pub use alp_api::control::ApprovalDecision;
pub use alp_api::{
    MacroJobReport, MacroRequest, MacroStep, PitchShiftReport, PitchShiftRequestDto,
    SpectralRepairReport, SpectralRepairRequestDto, TimeStretchReport, TimeStretchRequestDto,
    TranscriptionReport,
};
pub use alp_dsp::spectral::{FrequencyScale, SpectrogramConfig, SpectrogramData, WindowType};
pub use alp_media::{M4bExportReport, RemuxReport};
pub use audiobook_mastering::{
    AcxChapterFileDto, M4bChapterDto, M4bExportRequestDto, M4bMetadataDto, analyze_acx_files,
    export_audiobook_m4b,
};
pub use dubbing::{
    DUB_STEM_NAMES, RateFitReport, RateFitRequestDto, StemFileDto, StemSeparationReport,
    StemSeparationRequestDto, VideoRemuxRequestDto, fit_rate, remux_video, separate_stems,
};
pub use effects::{BiquadBandDto, BiquadResponseDto, compute_biquad_response};
pub use jobs::{Job, JobQueue, JobReporter, JobStatus};
pub use macro_bridge::dsp_macro_execute;
pub use panels::{DockSide, PanelKind, PanelManager, PanelRect, PanelState, Point, Size};
pub use session::{EditSession, ImportedAudio, NORMALIZE_TARGET};
pub use starship::{serve_starship_stdio, start_starship_bridge};

pub use studio_bridges::{
    AudioDeviceDto, CreateVoiceProfileRequestDto, DesktopConsentDto, DesktopTtsReportDto,
    DesktopVoiceProfileDto, DiscoveredPluginDto, ExportTimelineReportDto, FileLoudnessDto,
    HardwareProfileDto, LexiconPreviewDto, LexiconRuleDto, ModelCatalogueItemDto,
    ModelDownloadCompleteDto, ModelDownloadProgressDto, ModelStorageInfoDto, RecentProjectDto,
    SystemStatsDto, TakeFileDto, accept_model_license, analyze_file_loudness, create_voice_profile,
    create_voice_profile_in_store, delete_take, delete_voice_profile,
    delete_voice_profile_in_store, desktop_pitch_shift_file, desktop_spectral_repair_file,
    desktop_time_stretch_file, desktop_transcribe_audio, discover_system_plugins, download_model,
    duplicate_voice_profile, duplicate_voice_profile_in_store, export_session_timeline,
    export_voice_profile, export_voice_profile_in_store, get_system_stats,
    import_audio_to_timeline, import_voice_profile, import_voice_profile_in_store,
    list_audio_devices, list_model_catalogue, list_recent_projects, list_takes,
    list_voice_profiles, model_is_offline, model_set_offline, model_storage_info,
    open_model_storage, preview_lexicon_markup, probe_hardware_profile, remove_model,
    rename_voice_profile, rename_voice_profile_in_store, synthesize_tts_preview,
    verify_model_integrity,
};
pub use timeline::{
    SpectralSelectionDto, SpectrogramRequestDto, TimelineClipDto, TimelineDto,
    TimelineEnvelopePointDto, TimelineLoopRangeDto, TimelineMarkerDto, TimelinePanPointDto,
    TimelineSelectionDto, TimelineTrackDto, TrackViewMode,
};
pub use transport::{
    MeterFrame, PeakLevelDto, TransportController, TransportState, WaveformPeaksDto,
};
pub use workspace::{LAYOUT_VERSION, PersistedWorkspace};

pub use preview::{PreviewController, PreviewStateDto};
pub use recording::{
    CaptureFileDto, RecordingController, RecordingReportDto, RecordingStateDto, delete_capture,
    list_captures, next_capture_path, recover_captures_in, resolve_captures_dir,
};
