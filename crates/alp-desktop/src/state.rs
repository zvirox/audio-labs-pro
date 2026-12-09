//! Desktop application state container.
//!
//! Owns the live [`EditSession`], the persisted [`PersistedWorkspace`], and
//! the [`DisplayReport`]. Access is synchronized via standard [`std::sync::Mutex`].

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use alp_session::{
    AiControlManager, EditSession, PersistedWorkspace, PreviewController, RecordingController,
    Size, TransportController,
};

use crate::display::DisplayReport;
use crate::plugin_window::PluginWindowRegistry;

/// In-flight model download: (model id, cooperative cancel flag).
pub type ModelDownloadSlot = (String, Arc<std::sync::atomic::AtomicBool>);

/// Shared application state passed to Tauri command handlers.
#[derive(Clone)]
pub struct AppState {
    pub session: Arc<Mutex<EditSession>>,
    pub workspace: Arc<Mutex<PersistedWorkspace>>,
    pub display: Arc<Mutex<DisplayReport>>,
    pub transport: Arc<Mutex<TransportController>>,
    pub preview: Arc<Mutex<PreviewController>>,
    pub recording: Arc<Mutex<RecordingController>>,
    /// In-flight model download: (model id, cooperative cancel flag).
    pub model_download: Arc<Mutex<Option<ModelDownloadSlot>>>,
    pub ai: Arc<Mutex<AiControlManager>>,
    pub plugin_windows: Arc<Mutex<PluginWindowRegistry>>,
}

impl AppState {
    /// Create the application state: reopen the default project (autosave,
    /// then its saved project.json, else an empty untitled project), plus
    /// transport and the persisted workspace. Never synthesises audio.
    #[must_use]
    pub fn new() -> Self {
        let workspace = PersistedWorkspace::load_or_default(Size::new(1280.0, 800.0));
        let session = EditSession::open_or_demo(default_project_root());
        // Crash recovery: finalize any capture a forced kill left spooling
        // in the project captures dir (best effort — the take simply lists
        // if recovery is impossible, and the spool stays for a later retry).
        if let Ok(dir) = alp_session::resolve_captures_dir(session.project_root().as_deref()) {
            let recovered = alp_session::recover_captures_in(&dir);
            if !recovered.is_empty() {
                eprintln!(
                    "recovered {} interrupted capture(s) in {}",
                    recovered.len(),
                    dir.display()
                );
            }
        }
        let duration = session.duration_secs();
        let sample_rate = session.project().sample_rate;
        Self {
            session: Arc::new(Mutex::new(session)),
            workspace: Arc::new(Mutex::new(workspace)),
            display: Arc::new(Mutex::new(DisplayReport::pending())),
            transport: Arc::new(Mutex::new(TransportController::new(duration, sample_rate))),
            preview: Arc::new(Mutex::new(PreviewController::new())),
            recording: Arc::new(Mutex::new(RecordingController::new())),
            model_download: Arc::new(Mutex::new(None)),
            ai: Arc::new(Mutex::new(AiControlManager::default())),
            plugin_windows: Arc::new(Mutex::new(PluginWindowRegistry::new())),
        }
    }
}

/// Default project folder, mirroring `alp_core::AppDirs` data resolution
/// (`ALP_DATA_HOME`, else `$XDG_DATA_HOME/alp`, else `~/.local/share/alp`).
#[must_use]
pub fn default_project_root() -> PathBuf {
    if let Some(data) = std::env::var_os("ALP_DATA_HOME") {
        return PathBuf::from(data).join("projects").join("default");
    }
    if let Some(xdg) = std::env::var_os("XDG_DATA_HOME") {
        return PathBuf::from(xdg)
            .join("alp")
            .join("projects")
            .join("default");
    }
    if let Some(home) = std::env::var_os("HOME") {
        return PathBuf::from(home)
            .join(".local")
            .join("share")
            .join("alp")
            .join("projects")
            .join("default");
    }
    PathBuf::from("alp-projects").join("default")
}
