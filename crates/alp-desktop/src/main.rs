//! Audio Labs Pro - Tauri 2 Native Desktop Shell Entrypoint
//!
//! Hand-written code contains zero `unsafe`. All window operations use safe
//! Tauri 2, `raw-window-handle 0.6`, and `x11rb`.

mod commands;
mod display;
mod plugin_window;
mod state;
mod studio_commands;

use alp_session::AiEvent;
use tauri::{Emitter, Manager};

use crate::commands::{
    SessionRevisionPayload, audiobook_acx_analyze, audiobook_export_m4b, dsp_macro_batch,
    dubbing_fit_rate, dubbing_remux, dubbing_separate_stems, effects_get_response,
    get_ai_activity_log, get_ai_status, get_clip_spectrogram, get_display_report,
    get_project_summary, get_timeline_state, get_transport_state, get_waveform_peaks,
    get_workspace_state, pause_transport, play_transport, plugin_editor_close, plugin_editor_list,
    plugin_editor_open, project_close, project_new, project_open, project_save, project_save_as,
    reset_workspace_layout, respond_ai_approval, save_workspace_state, seek_transport,
    set_ai_permission_tier, set_transport_loop, set_transport_volume, stop_transport,
    subscribe_meters, timeline_add_marker, timeline_copy, timeline_cut, timeline_delete_selected,
    timeline_export, timeline_import_audio, timeline_move_clip, timeline_paste, timeline_redo,
    timeline_remove_marker, timeline_select_clip, timeline_set_clip_envelope,
    timeline_set_clip_fades, timeline_set_clip_pan_envelope, timeline_set_loop_range,
    timeline_set_selection, timeline_set_spectral_selection, timeline_set_track_view_mode,
    timeline_slip_clip, timeline_split_clip, timeline_trim_clip, timeline_undo, toggle_ai_control,
    undo_ai_change,
};
use crate::display::probe;
use crate::state::AppState;
use crate::studio_commands::{
    analyze_audio_file_loudness, apply_pronunciation_lexicon, captures_delete, captures_list,
    create_voice_profile, desktop_transcribe_audio, desktop_tts_synthesize, dsp_pitch_shift_file,
    dsp_spectral_repair_file, dsp_time_stretch_file, get_audio_devices, get_discovered_plugins,
    get_hardware_profile, get_model_catalogue, get_model_offline, get_system_stats,
    get_voice_profiles, model_accept_license, model_download, model_download_cancel,
    model_open_storage, model_remove, model_storage_info, preview_clear, preview_load,
    preview_pause, preview_play, preview_seek, preview_state, preview_stop, project_recent,
    recording_start, recording_state, recording_stop, set_model_offline, takes_delete, takes_list,
    timeline_add_track, timeline_set_master_gain, timeline_set_track_gain, timeline_set_track_pan,
    timeline_toggle_track_arm, timeline_toggle_track_mute, timeline_toggle_track_solo,
    verify_model_integrity_cmd, voice_delete, voice_duplicate, voice_export, voice_import,
    voice_rename,
};

/// Dedicated workspace for headless `--mcp` sessions (never a user project).
fn mcp_workspace_dir() -> std::path::PathBuf {
    let base = std::env::var_os("XDG_DATA_HOME")
        .filter(|value| !value.is_empty())
        .map(std::path::PathBuf::from)
        .or_else(|| {
            std::env::var_os("HOME").map(|home| std::path::PathBuf::from(home).join(".local/share"))
        })
        .unwrap_or_else(|| std::path::PathBuf::from("."));
    base.join("audio-labs-pro/mcp-workspace")
}

fn main() {
    // Headless Starship MCP mode (17.36): dispatched before tracing/GUI boot
    // so stdout stays pure JSON-RPC. Serves an Observe-tier session over a
    // dedicated MCP workspace under the XDG data dir.
    if std::env::args().any(|arg| arg == "--mcp") {
        let workspace = mcp_workspace_dir();
        if let Err(err) = alp_session::run_headless_mcp_server(&workspace) {
            eprintln!("[ALP-MCP] headless server failed: {err}");
            std::process::exit(1);
        }
        return;
    }

    tracing_subscriber::fmt::init();
    tracing::info!("Starting Audio Labs Pro desktop shell (Phase M7)...");

    let app_state = AppState::new();
    if let Ok(mut ai) = app_state.ai.lock() {
        ai.set_transport(std::sync::Arc::clone(&app_state.transport));
    }
    let state_for_setup = app_state.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(move |app| {
            if let Some(window) = app.get_webview_window("main") {
                let report = probe(&window);
                tracing::info!("Window display report: {}", report);
                if let Ok(mut display) = state_for_setup.display.lock() {
                    *display = report;
                }
                match crate::plugin_window::host_window_id(&window) {
                    Ok(xid) => {
                        if let Ok(mut registry) = state_for_setup.plugin_windows.lock() {
                            registry.set_host_xid(xid);
                        }
                        tracing::info!("captured X11 host window id {xid} for plugin editors");
                    }
                    Err(error) => tracing::info!("native plugin editors unavailable: {error}"),
                }
            } else {
                tracing::warn!("Main webview window not found during setup");
            }

            // Starship Control UDS bridge (alp.json + $XDG_RUNTIME_DIR/starship/bridges/alp.sock)
            let starship_handle = app.handle().clone();
            match alp_session::start_starship_bridge(
                std::sync::Arc::clone(&state_for_setup.session),
                move |rev, is_dirty| {
                    let payload = SessionRevisionPayload {
                        revision: rev,
                        is_dirty,
                        reason: "starship_mcp_edit".into(),
                    };
                    let _ = starship_handle.emit("session_revision_changed", &payload);
                },
            ) {
                Ok(bridge_guard) => {
                    app.manage(bridge_guard);
                    tracing::info!("Starship Control bridge ready");
                }
                Err(error) => {
                    tracing::warn!("Starship Control bridge unavailable: {error}");
                }
            }

            // AI control event loop: polls socket & MCP completions and emits UI events
            let handle = app.handle().clone();
            let state_for_tick = state_for_setup.clone();
            std::thread::Builder::new()
                .name("alp-ai-event-pump".into())
                .spawn(move || {
                    loop {
                        std::thread::sleep(std::time::Duration::from_millis(20));
                        let events = {
                            let Ok(mut ai) = state_for_tick.ai.lock() else {
                                continue;
                            };
                            let Ok(mut session) = state_for_tick.session.lock() else {
                                continue;
                            };
                            ai.tick(&mut session)
                        };
                        for event in events {
                            match event {
                                AiEvent::RevisionChanged(rev) => {
                                    let is_dirty =
                                        state_for_tick.session.lock().is_ok_and(|s| s.is_dirty());
                                    let payload = SessionRevisionPayload {
                                        revision: rev,
                                        is_dirty,
                                        reason: "ai_mcp_edit".into(),
                                    };
                                    let _ = handle.emit("session_revision_changed", &payload);
                                }
                                AiEvent::ApprovalRequired { client_id } => {
                                    let _ = handle.emit(
                                        "ai_client_approval",
                                        serde_json::json!({ "clientId": client_id }),
                                    );
                                }
                                AiEvent::Activity(entry) => {
                                    let _ = handle.emit("ai_activity_event", &entry);
                                }
                            }
                        }
                    }
                })
                .expect("spawn ai pump");

            Ok(())
        })
        .manage(app_state)
        .invoke_handler(tauri::generate_handler![
            get_project_summary,
            project_new,
            project_open,
            project_save,
            project_save_as,
            project_close,
            project_recent,
            preview_load,
            preview_play,
            preview_pause,
            preview_stop,
            preview_seek,
            preview_clear,
            preview_state,
            recording_start,
            recording_stop,
            recording_state,
            captures_list,
            captures_delete,
            takes_list,
            takes_delete,
            model_accept_license,
            model_download,
            model_download_cancel,
            model_remove,
            model_storage_info,
            model_open_storage,
            get_workspace_state,
            save_workspace_state,
            reset_workspace_layout,
            get_display_report,
            play_transport,
            pause_transport,
            stop_transport,
            seek_transport,
            set_transport_volume,
            set_transport_loop,
            get_transport_state,
            get_waveform_peaks,
            effects_get_response,
            audiobook_acx_analyze,
            audiobook_export_m4b,
            dubbing_separate_stems,
            dubbing_fit_rate,
            dubbing_remux,
            subscribe_meters,
            get_timeline_state,
            timeline_undo,
            timeline_redo,
            timeline_split_clip,
            timeline_delete_selected,
            timeline_cut,
            timeline_copy,
            timeline_paste,
            timeline_move_clip,
            timeline_trim_clip,
            timeline_set_clip_fades,
            timeline_set_clip_envelope,
            timeline_set_loop_range,
            timeline_add_marker,
            timeline_remove_marker,
            timeline_select_clip,
            timeline_set_selection,
            get_clip_spectrogram,
            timeline_set_track_view_mode,
            timeline_set_spectral_selection,
            timeline_set_clip_pan_envelope,
            timeline_slip_clip,
            get_ai_status,
            toggle_ai_control,
            set_ai_permission_tier,
            respond_ai_approval,
            get_ai_activity_log,
            undo_ai_change,
            plugin_editor_open,
            plugin_editor_close,
            plugin_editor_list,
            dsp_macro_batch,
            timeline_add_track,
            timeline_export,
            timeline_import_audio,
            timeline_export,
            timeline_import_audio,
            timeline_set_track_gain,
            timeline_set_track_pan,
            timeline_toggle_track_mute,
            timeline_toggle_track_solo,
            timeline_toggle_track_arm,
            timeline_set_master_gain,
            get_audio_devices,
            get_model_catalogue,
            verify_model_integrity_cmd,
            get_hardware_profile,
            get_system_stats,
            get_model_offline,
            set_model_offline,
            get_discovered_plugins,
            create_voice_profile,
            get_voice_profiles,
            voice_delete,
            voice_rename,
            voice_duplicate,
            voice_export,
            voice_import,
            desktop_tts_synthesize,
            apply_pronunciation_lexicon,
            dsp_pitch_shift_file,
            dsp_spectral_repair_file,
            dsp_time_stretch_file,
            analyze_audio_file_loudness,
            desktop_transcribe_audio,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Audio Labs Pro desktop shell");
}
