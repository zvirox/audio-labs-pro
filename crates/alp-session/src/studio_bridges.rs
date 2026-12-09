//! Desktop UI bridges to real `alp-engine`, `alp-voice`, `alp-dsp`, and `alp-api` capabilities.
//!
//! Keeps `alp-desktop` strictly depending only on `alp-session` while exposing
//! real audio device enumeration, plugin scanning, neural model verification,
//! voice profiles, TTS synthesis, spectral repair, loudness metering, and STT.

use std::path::{Path, PathBuf};

use alp_api::{
    ApiSession, AuditLogger, PermissionTier, PitchShiftReport, PitchShiftRequestDto,
    SpectralRepairReport, SpectralRepairRequestDto, TimeStretchReport, TimeStretchRequestDto,
    TranscriptionReport, WorkspaceSandbox,
};
use alp_core::{AppDirs, Project, ProjectPaths};
use alp_dsp::{measure_lufs, measure_true_peak_dbfs};
use alp_engine::{DeviceDirection, list_devices};
use alp_media::decode;
use alp_voice::{
    HardwareProfile, MarkupParser, ModelId, ModelKind, ModelManager, ModelStatus, ProfileStore,
    PronunciationDictionary, SpeechToken, VoiceKind,
};
use serde::{Deserialize, Serialize};

/// Serializable audio device entry matching frontend `AudioDevice`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AudioDeviceDto {
    pub name: String,
    pub is_default: bool,
    pub direction: String,
    pub channels: u16,
    pub sample_rate: u32,
    pub sample_format: String,
}

/// Serializable catalogue entry matching frontend `ModelItem`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ModelCatalogueItemDto {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub size_mb: f64,
    pub status: String,
    pub license: String,
    pub spdx: String,
    pub description: String,
    pub is_builtin: bool,
    pub license_accepted: bool,
    pub license_terms: String,
}

/// Host compute telemetry from `alp-voice::HardwareProfile::probe()`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HardwareProfileDto {
    pub total_ram_gb: f64,
    pub available_ram_gb: f64,
    pub cpu_cores: usize,
    pub gpu_detected: bool,
    pub gpu_description: Option<String>,
    pub recommended_tier: String,
}

/// Discovered native CLAP / LV2 / VST3 plugin descriptor.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DiscoveredPluginDto {
    pub id: String,
    pub name: String,
    pub vendor: String,
    pub format: String,
    pub category: String,
    pub path: String,
}

/// Consent record DTO matching frontend `ConsentRecord`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DesktopConsentDto {
    pub speaker_name: String,
    pub attested_by: String,
    pub timestamp: u64,
    pub statement: String,
}

/// Voice profile DTO matching frontend `VoiceProfile`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DesktopVoiceProfileDto {
    pub id: String,
    pub name: String,
    pub language: String,
    pub tags: Vec<String>,
    pub kind: String,
    /// True for store-seeded built-in voices (not editable/deletable).
    pub is_builtin: bool,
    pub speed: f32,
    pub pitch: f32,
    pub energy: f32,
    pub emotion: String,
    pub consent: Option<DesktopConsentDto>,
}

/// Result of desktop speech synthesis.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DesktopTtsReportDto {
    pub path: String,
    pub duration_secs: f64,
    pub sample_rate: u32,
    pub engine: String,
    pub voice_id: String,
}

/// One pronunciation override rule.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LexiconRuleDto {
    pub word: String,
    pub replacement: String,
}

/// Parsed and substituted lexicon preview result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LexiconPreviewDto {
    pub output_text: String,
    pub tokens: Vec<String>,
}

/// Decoded audio file loudness telemetry.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FileLoudnessDto {
    pub path: String,
    pub integrated_lufs: f32,
    pub peak_dbfs: f32,
    pub true_peak_dbfs: f32,
    pub duration_secs: f64,
    pub sample_rate: u32,
    pub channels: u16,
}

fn temp_desktop_api_session(roots: Vec<PathBuf>) -> Result<ApiSession, String> {
    let base = std::env::temp_dir().join("alp-desktop-ops");
    std::fs::create_dir_all(&base).map_err(|e| format!("failed to prepare work dir: {e}"))?;
    let mut sandbox_roots = vec![base.clone()];
    for root in roots {
        if root.exists() && !sandbox_roots.contains(&root) {
            sandbox_roots.push(root);
        }
    }
    let sandbox = WorkspaceSandbox::new(sandbox_roots).map_err(|e| e.to_string())?;
    let audit = AuditLogger::new(base.join("audit.jsonl")).map_err(|e| e.to_string())?;
    let project = Project::new("Desktop Bridge").map_err(|e| e.to_string())?;
    let paths = ProjectPaths::new(base.join("bridge.alp"));
    ApiSession::new(
        project,
        paths,
        PermissionTier::Export,
        sandbox,
        audit,
        "desktop-ui",
    )
    .map_err(|e| e.to_string())
}

fn parent_roots(paths: &[&str]) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    for raw in paths {
        let p = Path::new(raw);
        if let Some(parent) = p.parent()
            && !parent.as_os_str().is_empty()
        {
            roots.push(parent.to_path_buf());
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        roots.push(cwd);
    }
    roots
}

/// Enumerate real system ALSA / PipeWire audio output and input devices.
#[must_use]
pub fn list_audio_devices() -> Vec<AudioDeviceDto> {
    match list_devices() {
        Ok(devs) => devs
            .into_iter()
            .map(|d| AudioDeviceDto {
                name: d.name,
                is_default: d.is_default,
                direction: match d.direction {
                    DeviceDirection::Output => "output".into(),
                    DeviceDirection::Input => "input".into(),
                },
                channels: d.channels,
                sample_rate: d.sample_rate,
                sample_format: d.sample_format.to_ascii_lowercase(),
            })
            .collect(),
        Err(_) => Vec::new(),
    }
}

fn model_item_dto(
    manager: &ModelManager,
    manifest: &alp_voice::ModelManifest,
) -> ModelCatalogueItemDto {
    let kind = match manifest.kind {
        ModelKind::TtsLight => "tts_light",
        ModelKind::TtsMedium => "tts_medium",
        ModelKind::Stt => "stt",
        ModelKind::VoiceClone => "cloning",
        ModelKind::StemSeparation => "stem_separation",
    }
    .to_string();
    let status = match manager.status(&manifest.id) {
        ModelStatus::NotInstalled => "not_installed",
        ModelStatus::Downloading { .. } => "downloading",
        ModelStatus::Installed { .. } => "installed",
        ModelStatus::Verified { .. } => "verified",
        ModelStatus::Corrupt { .. } => "corrupt",
    }
    .to_string();
    let size_mb = ((manifest.total_size_bytes() as f64 / (1024.0 * 1024.0)) * 10.0).round() / 10.0;
    ModelCatalogueItemDto {
        id: manifest.id.as_str().to_string(),
        name: manifest.name.clone(),
        kind,
        size_mb,
        status,
        license: manifest.license.name.clone(),
        spdx: manifest.license.spdx.clone(),
        description: manifest.description.clone(),
        is_builtin: manifest.is_builtin,
        license_accepted: manifest.license.accepted,
        license_terms: manifest.license.terms.clone(),
    }
}

/// Return real local neural model catalogue and installation state.
#[must_use]
pub fn list_model_catalogue() -> Vec<ModelCatalogueItemDto> {
    let manager = ModelManager::new();
    manager
        .catalogue()
        .iter()
        .map(|m| model_item_dto(&manager, m))
        .collect()
}

/// Result of a timeline export render.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ExportTimelineReportDto {
    pub path: String,
    pub format: String,
    pub frames: u64,
    pub duration_secs: f64,
    pub sample_rate: u32,
}

/// Import `path` into the live session (decode + add clip).
pub fn import_audio_to_timeline(
    session: &mut crate::EditSession,
    path: &str,
) -> Result<crate::TimelineDto, String> {
    let before = session.clip_count();
    session.import_file(Path::new(path));
    if session.status().starts_with("Import failed") {
        return Err(session.status().to_string());
    }
    if session.clip_count() == before {
        return Err(format!("no audio was imported from {path}"));
    }
    Ok(session.timeline_dto())
}

/// Render the live session mix to `path` (`wav` or `flac`).
pub fn export_session_timeline(
    session: &crate::EditSession,
    path: &str,
    format: &str,
) -> Result<ExportTimelineReportDto, String> {
    let format = match format {
        "flac" => alp_media::ExportFormat::Flac,
        "wav" => alp_media::ExportFormat::Wav,
        other => {
            return Err(format!(
                "unsupported export format '{other}' (use wav or flac)"
            ));
        }
    };
    let report = session.render_to_file(Path::new(path), format)?;
    Ok(ExportTimelineReportDto {
        path: path.to_string(),
        format: report.format.to_string(),
        frames: report.frames,
        duration_secs: report.frames as f64 / f64::from(report.sample_rate.max(1)),
        sample_rate: report.sample_rate,
    })
}

/// A recently saved project under the default projects directory.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RecentProjectDto {
    pub path: String,
    pub name: String,
    pub modified_unix: u64,
}

/// List saved projects under `<data>/projects`, newest first.
#[must_use]
pub fn list_recent_projects() -> Vec<RecentProjectDto> {
    let Ok(dirs) = alp_core::AppDirs::discover() else {
        return Vec::new();
    };
    let root = dirs.projects_dir();
    let Ok(entries) = std::fs::read_dir(&root) else {
        return Vec::new();
    };
    let mut recent = Vec::new();
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let paths = ProjectPaths::new(&dir);
        let Ok(project) = paths.load() else {
            continue;
        };
        let modified_unix = std::fs::metadata(paths.project_file())
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_secs());
        recent.push(RecentProjectDto {
            path: dir.display().to_string(),
            name: project.name,
            modified_unix,
        });
    }
    recent.sort_by_key(|r| std::cmp::Reverse(r.modified_unix));
    recent
}

/// Progress event payload for a running model download.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ModelDownloadProgressDto {
    pub model_id: String,
    pub file_index: usize,
    pub file_count: usize,
    pub file_name: String,
    pub file_done: u64,
    pub file_total: u64,
    pub overall_done: u64,
    pub overall_total: u64,
}

/// Completion payload for a model download (success or failure).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ModelDownloadCompleteDto {
    pub model_id: String,
    pub ok: bool,
    pub error: Option<String>,
    pub bytes_downloaded: u64,
}

/// Storage location info for downloaded models.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ModelStorageInfoDto {
    pub path: String,
    pub free_gb: Option<f64>,
    pub total_gb: Option<f64>,
}

/// Accept a model's license terms (persisted via the manager's marker files).
pub fn accept_model_license(model_id: &str) -> Result<(), String> {
    let mut manager = ModelManager::new();
    manager
        .accept_license(&alp_voice::ModelId::new(model_id))
        .map_err(|e| e.to_string())
}

/// Download a model with progress callbacks; `cancel` stops cooperatively,
/// leaving any `.part` file resumable. Runs on the caller's thread — the
/// desktop spawns it off the command thread.
pub fn download_model(
    model_id: &str,
    cancel: &std::sync::atomic::AtomicBool,
    mut on_progress: impl FnMut(ModelDownloadProgressDto),
) -> Result<ModelDownloadCompleteDto, String> {
    let manager = ModelManager::new();
    let id = alp_voice::ModelId::new(model_id);
    let downloader = alp_voice::ModelDownloader::new();
    let model_id_owned = model_id.to_string();
    let outcome = downloader.download_with_cancel(
        &manager,
        &id,
        &mut |progress| {
            on_progress(ModelDownloadProgressDto {
                model_id: model_id_owned.clone(),
                file_index: progress.file_index,
                file_count: progress.file_count,
                file_name: progress.file_name.clone(),
                file_done: progress.file_done,
                file_total: progress.file_total,
                overall_done: progress.overall_done,
                overall_total: progress.overall_total,
            });
        },
        cancel,
    );
    match outcome {
        Ok(report) => Ok(ModelDownloadCompleteDto {
            model_id: model_id.to_string(),
            ok: true,
            error: None,
            bytes_downloaded: report.bytes_downloaded,
        }),
        Err(error) => Ok(ModelDownloadCompleteDto {
            model_id: model_id.to_string(),
            ok: false,
            error: Some(error.to_string()),
            bytes_downloaded: 0,
        }),
    }
}

/// Remove an installed model. Refuses built-ins and models the inference
/// daemon currently has loaded. Returns bytes freed.
pub fn remove_model(model_id: &str) -> Result<u64, String> {
    let manager = ModelManager::new();
    let id = alp_voice::ModelId::new(model_id);
    let manifest = manager
        .get_manifest(&id)
        .ok_or_else(|| format!("unknown model '{model_id}'"))?;
    if manifest.is_builtin {
        return Err(format!(
            "model '{model_id}' is built in and cannot be removed"
        ));
    }
    if let Ok(status) = alp_voice::InferClient::new().status() {
        let active = [
            status.active_model.as_deref(),
            status.active_stt_model.as_deref(),
            status.active_clone_model.as_deref(),
            status.active_stem_model.as_deref(),
        ];
        if active.contains(&Some(model_id)) {
            return Err(format!(
                "model '{model_id}' is loaded by the inference daemon; stop using it before removing"
            ));
        }
    }
    let dir = manager.model_dir(&id);
    let freed = dir_size(&dir);
    manager.remove(&id).map_err(|e| e.to_string())?;
    Ok(freed)
}

fn dir_size(dir: &Path) -> u64 {
    let mut total = 0u64;
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                total += dir_size(&path);
            } else if let Ok(meta) = entry.metadata() {
                total += meta.len();
            }
        }
    }
    total
}

/// Storage directory + free/total space for downloaded models.
#[must_use]
pub fn model_storage_info() -> ModelStorageInfoDto {
    let manager = ModelManager::new();
    let dir = manager.storage_dir().to_path_buf();
    let _ = std::fs::create_dir_all(&dir);
    let gib = 1024.0 * 1024.0 * 1024.0;
    ModelStorageInfoDto {
        path: dir.display().to_string(),
        free_gb: fs4::available_space(&dir)
            .ok()
            .map(|b| (b as f64 / gib * 10.0).round() / 10.0),
        total_gb: fs4::total_space(&dir)
            .ok()
            .map(|b| (b as f64 / gib * 10.0).round() / 10.0),
    }
}

/// Open the model storage folder in the system file manager (best effort).
pub fn open_model_storage() -> Result<(), String> {
    let dir = model_storage_info().path;
    std::process::Command::new("xdg-open")
        .arg(&dir)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("could not open {dir}: {e}"))
}

/// Read the persisted model-manager offline mode.
#[must_use]
pub fn model_is_offline() -> bool {
    ModelManager::new().is_offline()
}

/// Persist the model-manager offline mode (blocks downloads when on).
pub fn model_set_offline(offline: bool) {
    let mut manager = ModelManager::new();
    manager.set_offline(offline);
}

/// Verify SHA-256 integrity of an installed model on disk.
pub fn verify_model_integrity(model_id: &str) -> Result<ModelCatalogueItemDto, String> {
    let manager = ModelManager::new();
    let id = ModelId::new(model_id);
    let status = manager.verify(&id).map_err(|e| e.to_string())?;
    let manifest = manager
        .get_manifest(&id)
        .ok_or_else(|| format!("unknown model '{model_id}'"))?;
    let mut dto = model_item_dto(&manager, manifest);
    dto.status = match status {
        ModelStatus::Verified { .. } => "verified".into(),
        ModelStatus::Installed { .. } => "installed".into(),
        ModelStatus::Corrupt { .. } => "corrupt".into(),
        ModelStatus::Downloading { .. } => "downloading".into(),
        ModelStatus::NotInstalled => "not_installed".into(),
    };
    Ok(dto)
}

/// Probe host CPU cores, RAM, and GPU acceleration availability.
#[must_use]
pub fn probe_hardware_profile() -> HardwareProfileDto {
    let hw = HardwareProfile::probe();
    HardwareProfileDto {
        total_ram_gb: (hw.total_ram_gb() * 10.0).round() / 10.0,
        available_ram_gb: (hw.available_ram_gb() * 10.0).round() / 10.0,
        cpu_cores: hw.cpu_cores,
        gpu_detected: hw.gpu_detected,
        gpu_description: hw.gpu_description,
        recommended_tier: hw.recommended_tier.as_str().to_string(),
    }
}

/// Live host statistics for the System Health page (one-shot snapshot).
///
/// Every field is measured from the host at call time; anything the OS does
/// not expose is `None` and the UI renders an em dash rather than a number.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SystemStatsDto {
    pub cpu_load_percent: Option<f64>,
    pub ram_used_percent: f64,
    pub ram_used_gb: f64,
    pub ram_total_gb: f64,
    pub cpu_cores: usize,
    pub cpu_temp_celsius: Option<f64>,
    pub disk_free_gb: Option<f64>,
    pub disk_total_gb: Option<f64>,
    pub gpu_detected: bool,
    pub gpu_description: Option<String>,
    pub inference_ready: bool,
}

/// Previous aggregate CPU counters for the delta-based load percentage.
static LAST_CPU: std::sync::OnceLock<std::sync::Mutex<Option<(u64, u64)>>> =
    std::sync::OnceLock::new();

fn round1(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

/// Aggregate `/proc/stat` counters as (total, idle+iowait) jiffies.
fn read_cpu_counters() -> Option<(u64, u64)> {
    let content = std::fs::read_to_string("/proc/stat").ok()?;
    let line = content.lines().find(|l| l.starts_with("cpu "))?;
    let fields: Vec<u64> = line
        .split_whitespace()
        .skip(1)
        .filter_map(|f| f.parse::<u64>().ok())
        .collect();
    if fields.len() < 5 {
        return None;
    }
    let total: u64 = fields.iter().sum();
    Some((total, fields[3] + fields[4]))
}

/// CPU load percent from successive `/proc/stat` samples. The first sample
/// seeds the counters and falls back to the 1-minute load average.
fn sample_cpu_load_percent(cores: usize) -> Option<f64> {
    let current = read_cpu_counters()?;
    let slot = LAST_CPU.get_or_init(|| std::sync::Mutex::new(None));
    let mut guard = slot.lock().ok()?;
    if let Some((prev_total, prev_idle)) = *guard {
        let total_delta = current.0.saturating_sub(prev_total);
        let idle_delta = current.1.saturating_sub(prev_idle);
        *guard = Some(current);
        if total_delta > 0 {
            let busy = total_delta.saturating_sub(idle_delta);
            return Some(round1(busy as f64 / total_delta as f64 * 100.0));
        }
    } else {
        *guard = Some(current);
    }
    // First sample: approximate from the 1-minute load average.
    let loadavg = std::fs::read_to_string("/proc/loadavg").ok()?;
    let load1: f64 = loadavg.split_whitespace().next()?.parse().ok()?;
    let cores = cores.max(1) as f64;
    Some(round1((load1 / cores * 100.0).clamp(0.0, 100.0)))
}

/// CPU package temperature in Celsius from hwmon (`Package id 0`), falling
/// back to the first x86/acpi thermal zone. `None` when no sensor answers.
fn sample_cpu_temp_celsius() -> Option<f64> {
    let millideg =
        |path: &Path| -> Option<i64> { std::fs::read_to_string(path).ok()?.trim().parse().ok() };
    if let Ok(entries) = std::fs::read_dir("/sys/class/hwmon") {
        for entry in entries.flatten() {
            let base = entry.path();
            let Ok(name) = std::fs::read_to_string(base.join("name")) else {
                continue;
            };
            let name = name.trim();
            if !name.contains("coretemp") && !name.contains("x86_pkg_temp") {
                continue;
            }
            if let Ok(labels) = std::fs::read_dir(&base) {
                for label in labels.flatten() {
                    let path = label.path();
                    let Some(file) = path.file_name().and_then(|n| n.to_str()) else {
                        continue;
                    };
                    if !file.starts_with("temp") || !file.ends_with("_label") {
                        continue;
                    }
                    let Ok(text) = std::fs::read_to_string(&path) else {
                        continue;
                    };
                    if text.trim() != "Package id 0" {
                        continue;
                    }
                    let input = base.join(file.replace("_label", "_input"));
                    if let Some(value) = millideg(&input) {
                        return Some(round1(value as f64 / 1000.0));
                    }
                }
            }
        }
    }
    if let Ok(entries) = std::fs::read_dir("/sys/class/thermal") {
        for entry in entries.flatten() {
            let base = entry.path();
            let Ok(kind) = std::fs::read_to_string(base.join("type")) else {
                continue;
            };
            let kind = kind.trim();
            if (kind.contains("x86_pkg_temp") || kind.contains("acpitz"))
                && let Some(value) = millideg(&base.join("temp"))
            {
                return Some(round1(value as f64 / 1000.0));
            }
        }
    }
    None
}

/// Free/total space of the filesystem holding the app data directory.
fn sample_disk_space() -> (Option<f64>, Option<f64>) {
    let base = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            std::env::var_os("HOME")
                .map(|h| PathBuf::from(h).join(".local").join("share"))
                .unwrap_or_else(|| PathBuf::from("/"))
        })
        .join("alp");
    let gib = 1024.0 * 1024.0 * 1024.0;
    let free = fs4::available_space(&base)
        .ok()
        .map(|b| round1(b as f64 / gib));
    let total = fs4::total_space(&base).ok().map(|b| round1(b as f64 / gib));
    (free, total)
}

/// One-shot live host snapshot for the System Health page. Cheap enough to
/// poll at 1 Hz (a few small `/proc` + `/sys` reads and one daemon ping).
#[must_use]
pub fn get_system_stats() -> SystemStatsDto {
    let hw = HardwareProfile::probe();
    let total_gb = hw.total_ram_gb();
    let available_gb = hw.available_ram_gb();
    let used_gb = (total_gb - available_gb).max(0.0);
    let (disk_free_gb, disk_total_gb) = sample_disk_space();
    SystemStatsDto {
        cpu_load_percent: sample_cpu_load_percent(hw.cpu_cores),
        ram_used_percent: if total_gb > 0.0 {
            round1(used_gb / total_gb * 100.0)
        } else {
            0.0
        },
        ram_used_gb: round1(used_gb),
        ram_total_gb: round1(total_gb),
        cpu_cores: hw.cpu_cores,
        cpu_temp_celsius: sample_cpu_temp_celsius(),
        disk_free_gb,
        disk_total_gb,
        gpu_detected: hw.gpu_detected,
        gpu_description: hw.gpu_description,
        inference_ready: alp_voice::InferClient::new().is_alive(),
    }
}

/// Discover real CLAP, LV2, and VST3 plugins installed on Linux.
pub fn discover_system_plugins() -> Result<Vec<DiscoveredPluginDto>, String> {
    let session = temp_desktop_api_session(Vec::new())?;
    let descriptors = session.plugin_list().map_err(|e| e.to_string())?;
    Ok(descriptors
        .into_iter()
        .map(|p| DiscoveredPluginDto {
            id: p.id,
            name: p.name,
            vendor: p.vendor,
            format: p.format.name().to_string(),
            category: format!("{:?}", p.category),
            path: p.path.display().to_string(),
        })
        .collect())
}

/// List voice profiles from the persistent local profile store.
fn voice_profile_dto(p: &alp_voice::VoiceProfile) -> DesktopVoiceProfileDto {
    DesktopVoiceProfileDto {
        id: p.id.clone(),
        name: p.name.clone(),
        language: p
            .tags
            .iter()
            .find(|t| ["english", "german", "french", "spanish", "japanese"].contains(&t.as_str()))
            .map_or_else(
                || "English".to_string(),
                |t| {
                    let mut c = t.chars();
                    match c.next() {
                        Some(first) => first.to_uppercase().collect::<String>() + c.as_str(),
                        None => "English".to_string(),
                    }
                },
            ),
        tags: p.tags.clone(),
        kind: match p.kind {
            VoiceKind::Builtin => "acoustic".into(),
            VoiceKind::Designed => "prebuilt".into(),
            VoiceKind::Cloned => "cloned".into(),
        },
        is_builtin: p.kind == VoiceKind::Builtin,
        speed: p.default_params.speed,
        pitch: p.default_params.pitch,
        energy: p.default_params.energy,
        emotion: p.default_params.emotion.clone(),
        consent: p.consent.as_ref().map(|c| DesktopConsentDto {
            speaker_name: c.speaker_name.clone(),
            attested_by: c.attested_by.clone(),
            timestamp: c.timestamp,
            statement: c.statement.clone(),
        }),
    }
}

pub fn list_voice_profiles() -> Result<Vec<DesktopVoiceProfileDto>, String> {
    let store = ProfileStore::default_store().map_err(|e| e.to_string())?;
    Ok(store
        .list_profiles()
        .iter()
        .map(voice_profile_dto)
        .collect())
}

/// Request payload for creating a cloned voice profile with human consent.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CreateVoiceProfileRequestDto {
    pub name: String,
    pub language: String,
    pub tags: Vec<String>,
    pub speed: f32,
    pub pitch: f32,
    pub energy: f32,
    pub emotion: String,
    pub consent: DesktopConsentDto,
}

/// Create a cloned voice profile and persist its consent record in the real
/// profile store. Validation matches `ConsentRecord::new` (speaker, attester,
/// statement >= 10 chars); the stored timestamp is server-side, not the
/// client's. No audio embedding is claimed: the profile carries the consent
/// record until reference-audio processing lands.
pub fn create_voice_profile(
    request: CreateVoiceProfileRequestDto,
) -> Result<DesktopVoiceProfileDto, String> {
    let store = ProfileStore::default_store().map_err(|e| e.to_string())?;
    create_voice_profile_in_store(&store, request)
}

/// Store-seamed core of [`create_voice_profile`] (unit-testable without
/// touching the user's real library).
pub fn create_voice_profile_in_store(
    store: &ProfileStore,
    request: CreateVoiceProfileRequestDto,
) -> Result<DesktopVoiceProfileDto, String> {
    let consent = alp_voice::ConsentRecord::new(
        request.consent.speaker_name.clone(),
        request.consent.attested_by.clone(),
        request.consent.statement.clone(),
    )
    .map_err(|e| e.to_string())?;
    let name = request.name.trim().to_string();
    if name.is_empty() {
        return Err("voice name cannot be empty".to_string());
    }
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let profile = alp_voice::VoiceProfile {
        id: format!("cloned-{}", uuid::Uuid::new_v4()),
        name,
        kind: VoiceKind::Cloned,
        backend: "builtin-acoustic".into(),
        reference_audio: None,
        transcript: None,
        cached_embedding: None,
        tags: request.tags,
        default_params: alp_voice::VoiceParams {
            speed: request.speed,
            pitch: request.pitch,
            energy: request.energy,
            emotion: request.emotion.clone(),
        },
        created_at: now,
        consent: Some(consent),
        locked: false,
    };
    store.save_profile(&profile).map_err(|e| e.to_string())?;
    Ok(voice_profile_dto(&profile))
}

fn unix_now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

fn get_profile_or_err(store: &ProfileStore, id: &str) -> Result<alp_voice::VoiceProfile, String> {
    store
        .get_profile(id)
        .ok_or_else(|| format!("voice profile '{id}' not found"))
}

/// Delete a user voice profile from the store. Built-ins are refused: they
/// are seeded by the store itself and are not the user's to remove.
pub fn delete_voice_profile(id: &str) -> Result<(), String> {
    let store = ProfileStore::default_store().map_err(|e| e.to_string())?;
    delete_voice_profile_in_store(&store, id)
}

pub fn delete_voice_profile_in_store(store: &ProfileStore, id: &str) -> Result<(), String> {
    let profile = get_profile_or_err(store, id)?;
    if profile.kind == VoiceKind::Builtin {
        return Err(format!(
            "built-in voice '{}' cannot be deleted",
            profile.name
        ));
    }
    store.delete_profile(id).map_err(|e| e.to_string())?;
    Ok(())
}

/// Rename a user voice profile. Built-ins are refused (see delete).
pub fn rename_voice_profile(id: &str, name: &str) -> Result<DesktopVoiceProfileDto, String> {
    let store = ProfileStore::default_store().map_err(|e| e.to_string())?;
    rename_voice_profile_in_store(&store, id, name)
}

pub fn rename_voice_profile_in_store(
    store: &ProfileStore,
    id: &str,
    name: &str,
) -> Result<DesktopVoiceProfileDto, String> {
    let mut profile = get_profile_or_err(store, id)?;
    if profile.kind == VoiceKind::Builtin {
        return Err(format!(
            "built-in voice '{}' cannot be renamed",
            profile.name
        ));
    }
    let name = name.trim();
    if name.is_empty() {
        return Err("voice name cannot be empty".to_string());
    }
    if name.chars().count() > 128 {
        return Err("voice name must be at most 128 characters".to_string());
    }
    profile.name = name.to_string();
    store.save_profile(&profile).map_err(|e| e.to_string())?;
    Ok(voice_profile_dto(&profile))
}

/// Duplicate a voice profile (built-ins included) as a new user-owned copy
/// carrying its reference audio/embedding payloads. A duplicated built-in
/// becomes `Designed` so it stays editable and deletable; a cloned copy
/// keeps its kind and consent record (same speaker).
pub fn duplicate_voice_profile(id: &str) -> Result<DesktopVoiceProfileDto, String> {
    let store = ProfileStore::default_store().map_err(|e| e.to_string())?;
    duplicate_voice_profile_in_store(&store, id)
}

pub fn duplicate_voice_profile_in_store(
    store: &ProfileStore,
    id: &str,
) -> Result<DesktopVoiceProfileDto, String> {
    let source = get_profile_or_err(store, id)?;
    let stamp = unix_now();
    let mut new_id = format!("{id}-copy-{stamp}");
    let mut suffix = 2u32;
    while store.get_profile(&new_id).is_some() {
        new_id = format!("{id}-copy-{stamp}-{suffix}");
        suffix += 1;
    }
    let mut copy = source.clone();
    copy.id = new_id;
    copy.name = format!("{} copy", source.name);
    copy.created_at = stamp;
    if copy.kind == VoiceKind::Builtin {
        copy.kind = VoiceKind::Designed;
        copy.consent = None;
    }
    store.save_profile(&copy).map_err(|e| e.to_string())?;
    // Carry payload files (reference.wav, ...) into the copy's directory.
    let src_dir = store.root_dir().join(id);
    let dst_dir = store.root_dir().join(&copy.id);
    if let Ok(entries) = std::fs::read_dir(&src_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() && entry.file_name() != "profile.json" {
                let _ = std::fs::copy(&path, dst_dir.join(entry.file_name()));
            }
        }
    }
    Ok(voice_profile_dto(&copy))
}

/// Export a voice profile (built-in or user) to a `.alpvoice` bundle at
/// `dest_path` (chosen by the user in a save dialog).
pub fn export_voice_profile(id: &str, dest_path: &str) -> Result<(), String> {
    let store = ProfileStore::default_store().map_err(|e| e.to_string())?;
    export_voice_profile_in_store(&store, id, dest_path)
}

pub fn export_voice_profile_in_store(
    store: &ProfileStore,
    id: &str,
    dest_path: &str,
) -> Result<(), String> {
    store
        .export_bundle(id, Path::new(dest_path))
        .map_err(|e| e.to_string())
}

/// Import a voice profile from a `.alpvoice` bundle. Imports never overwrite
/// an existing profile: when the bundle's id is already taken (or it is a
/// built-in), the bundle is rewritten under a fresh id — and a built-in
/// becomes a user-owned `Designed` copy — before the store installs it.
/// Consent rules are enforced by the store import either way.
pub fn import_voice_profile(bundle_path: &str) -> Result<DesktopVoiceProfileDto, String> {
    let store = ProfileStore::default_store().map_err(|e| e.to_string())?;
    import_voice_profile_in_store(&store, bundle_path)
}

pub fn import_voice_profile_in_store(
    store: &ProfileStore,
    bundle_path: &str,
) -> Result<DesktopVoiceProfileDto, String> {
    let path = Path::new(bundle_path);
    let bytes = std::fs::read(path).map_err(|e| format!("cannot read bundle: {e}"))?;
    let reader =
        alp_voice::zip::ZipReader::new(&bytes).map_err(|e| format!("invalid bundle: {e}"))?;
    let json = reader
        .get("profile.json")
        .ok_or_else(|| "invalid bundle: missing profile.json".to_string())?;
    let mut profile: alp_voice::VoiceProfile = serde_json::from_slice(json)
        .map_err(|e| format!("invalid bundle: bad profile.json: {e}"))?;
    if profile.name.trim().is_empty() {
        return Err("import rejected: profile name is empty".to_string());
    }
    let collides = store.get_profile(&profile.id).is_some();
    if profile.kind != VoiceKind::Builtin && !collides {
        let imported = store.import_bundle(path).map_err(|e| e.to_string())?;
        return Ok(voice_profile_dto(&imported));
    }
    let stamp = unix_now();
    profile.id = format!("{}-imported-{stamp}", profile.id);
    if profile.kind == VoiceKind::Builtin {
        profile.kind = VoiceKind::Designed;
        profile.consent = None;
    }
    let temp_path = std::env::temp_dir().join(format!("alp-voice-import-{stamp}.alpvoice"));
    let rebuilt = (|| -> Result<(), String> {
        let file =
            std::fs::File::create(&temp_path).map_err(|e| format!("cannot stage import: {e}"))?;
        let mut zip = alp_voice::zip::ZipWriter::new(file);
        let json =
            serde_json::to_vec_pretty(&profile).map_err(|e| format!("cannot stage import: {e}"))?;
        zip.add_file("profile.json", &json)
            .map_err(|e| e.to_string())?;
        if let Some(reference) = reader.get("reference.wav") {
            zip.add_file("reference.wav", reference)
                .map_err(|e| e.to_string())?;
        }
        if let Some(embedding) = reader.get("embedding.bin") {
            zip.add_file("embedding.bin", embedding)
                .map_err(|e| e.to_string())?;
        }
        zip.finish().map_err(|e| e.to_string())
    })();
    let result = rebuilt.and_then(|()| store.import_bundle(&temp_path).map_err(|e| e.to_string()));
    let _ = std::fs::remove_file(&temp_path);
    let imported = result?;
    Ok(voice_profile_dto(&imported))
}

/// Synthesize a speech take via `ApiSession` (`alp-infer` daemon first, built-in fallback).
/// Directory where rendered takes persist (`<data>/takes`), created on use.
fn takes_dir() -> Result<PathBuf, String> {
    let dirs = AppDirs::discover().map_err(|e| e.to_string())?;
    let dir = dirs.data.join("takes");
    std::fs::create_dir_all(&dir).map_err(|e| format!("failed to prepare takes dir: {e}"))?;
    Ok(dir)
}

fn sanitize_file_stem(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect();
    cleaned.trim_matches('-').to_string()
}

/// Saved take file in the persistent takes library.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TakeFileDto {
    pub name: String,
    pub path: String,
    pub duration_secs: f64,
    pub sample_rate: u32,
    pub modified_unix: u64,
}

/// List persisted takes (newest first), with real durations decoded from disk.
#[must_use]
pub fn list_takes() -> Vec<TakeFileDto> {
    let Ok(dir) = takes_dir() else {
        return Vec::new();
    };
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut takes = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
        if !matches!(ext, "wav" | "flac" | "ogg") {
            continue;
        }
        let (duration_secs, sample_rate) = match decode(&path) {
            Ok(buffer) => (buffer.duration_secs(), buffer.sample_rate()),
            Err(_) => continue,
        };
        let modified_unix = std::fs::metadata(&path)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_secs());
        takes.push(TakeFileDto {
            name: path.file_name().map_or_else(
                || path.display().to_string(),
                |n| n.to_string_lossy().into_owned(),
            ),
            path: path.display().to_string(),
            duration_secs,
            sample_rate,
            modified_unix,
        });
    }
    takes.sort_by_key(|t| std::cmp::Reverse(t.modified_unix));
    takes
}

/// Delete one persisted take. Refuses anything outside the takes directory.
pub fn delete_take(path: &str) -> Result<(), String> {
    let dir = takes_dir()?;
    let canonical_dir = std::fs::canonicalize(&dir).map_err(|e| e.to_string())?;
    let target = Path::new(path);
    let canonical = std::fs::canonicalize(target).map_err(|e| e.to_string())?;
    if canonical.parent() != Some(canonical_dir.as_path()) {
        return Err("refusing to delete a file outside the takes directory".to_string());
    }
    std::fs::remove_file(&canonical).map_err(|e| format!("failed to delete take: {e}"))
}

pub fn synthesize_tts_preview(
    voice_id: &str,
    text: &str,
    speed: f32,
) -> Result<DesktopTtsReportDto, String> {
    let mut session = temp_desktop_api_session(Vec::new())?;
    let report = session
        .tts_generate(text, voice_id, Some(speed))
        .map_err(|e| e.to_string())?;
    // Persist the take under <data>/takes so it survives restarts (best
    // effort: keep the original path if the copy fails).
    let persisted_path = match takes_dir() {
        Ok(dir) => {
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |d| d.as_secs());
            let stem = sanitize_file_stem(voice_id);
            let dest = dir.join(format!("{stem}-{stamp}.wav"));
            match std::fs::copy(&report.path, &dest) {
                Ok(_) => dest.display().to_string(),
                Err(_) => report.path.clone(),
            }
        }
        Err(_) => report.path.clone(),
    };
    Ok(DesktopTtsReportDto {
        path: persisted_path,
        duration_secs: report.duration_secs,
        sample_rate: report.sample_rate,
        engine: report.engine,
        voice_id: voice_id.to_string(),
    })
}

/// Apply pronunciation dictionary replacements and parse inline `[pause=...]` / `[emphasis]` markup.
#[must_use]
pub fn preview_lexicon_markup(rules: Vec<LexiconRuleDto>, text: &str) -> LexiconPreviewDto {
    let mut dict = PronunciationDictionary::new();
    for rule in rules {
        if !rule.word.trim().is_empty() && !rule.replacement.trim().is_empty() {
            dict.add(rule.word.trim(), rule.replacement.trim());
        }
    }
    let output_text = dict.apply(text);
    let tokens = MarkupParser::parse(&output_text)
        .into_iter()
        .map(|tok| match tok {
            SpeechToken::Words(w) => format!("TEXT: {w}"),
            SpeechToken::PauseMs(ms) => format!("PAUSE: {ms} ms"),
            SpeechToken::Emphasis(w) => format!("EMPHASIS: {w}"),
        })
        .collect();
    LexiconPreviewDto {
        output_text,
        tokens,
    }
}

/// Run offline notch or harmonic spectral repair on an audio file.
pub fn desktop_spectral_repair_file(
    request: &SpectralRepairRequestDto,
) -> Result<SpectralRepairReport, String> {
    let mut session =
        temp_desktop_api_session(parent_roots(&[&request.input_path, &request.output_path]))?;
    session
        .dsp_spectral_repair(request)
        .map_err(|e| e.to_string())
}

/// Run offline WSOLA time-stretching on an audio file.
pub fn desktop_time_stretch_file(
    request: &TimeStretchRequestDto,
) -> Result<TimeStretchReport, String> {
    let mut session =
        temp_desktop_api_session(parent_roots(&[&request.input_path, &request.output_path]))?;
    session.dsp_time_stretch(request).map_err(|e| e.to_string())
}

/// Run offline resample+WSOLA pitch shift on an audio file, preserving duration.
pub fn desktop_pitch_shift_file(
    request: &PitchShiftRequestDto,
) -> Result<PitchShiftReport, String> {
    let mut session =
        temp_desktop_api_session(parent_roots(&[&request.input_path, &request.output_path]))?;
    session
        .dsp_pitch_shift(request)
        .map_err(|error| error.to_string())
}

/// Measure integrated LUFS, sample peak, and true peak of a local audio file.
pub fn analyze_file_loudness(path: &str) -> Result<FileLoudnessDto, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("audio path cannot be empty".into());
    }
    let pcm = decode(Path::new(trimmed)).map_err(|e| e.to_string())?;
    let integrated_lufs = measure_lufs(pcm.samples(), pcm.sample_rate(), pcm.channels());
    let sample_peak = pcm.peak().max(1e-6);
    let peak_dbfs = 20.0 * sample_peak.log10();
    let true_peak_dbfs = measure_true_peak_dbfs(pcm.samples(), pcm.sample_rate(), pcm.channels());
    Ok(FileLoudnessDto {
        path: trimmed.to_string(),
        integrated_lufs,
        peak_dbfs,
        true_peak_dbfs,
        duration_secs: pcm.duration_secs(),
        sample_rate: pcm.sample_rate(),
        channels: pcm.channels(),
    })
}

/// Transcribe a local audio file via `ApiSession` (`alp-infer` Moonshine first, built-in fallback).
pub fn desktop_transcribe_audio(path: &str) -> Result<TranscriptionReport, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("audio path cannot be empty".into());
    }
    let mut session = temp_desktop_api_session(parent_roots(&[trimmed]))?;
    session
        .transcribe(trimmed, None, None)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lexicon_applies_rules_and_markup() {
        let out = preview_lexicon_markup(
            vec![LexiconRuleDto {
                word: "ALSA".into(),
                replacement: "ahl-sah".into(),
            }],
            "Testing ALSA [pause=300ms] now.",
        );
        assert!(out.output_text.contains("ahl-sah"));
        assert!(out.tokens.iter().any(|t| t == "PAUSE: 300 ms"));
    }

    #[test]
    fn hardware_and_models_return_real_catalogue() {
        let hw = probe_hardware_profile();
        assert!(hw.cpu_cores >= 1);
        let models = list_model_catalogue();
        assert!(models.iter().any(|m| m.id == "demucs-4stem"));
    }

    #[test]
    fn empty_loudness_path_returns_error() {
        assert!(analyze_file_loudness("  ").is_err());
    }

    fn test_store() -> (tempfile::TempDir, ProfileStore) {
        let dir = tempfile::tempdir().expect("tempdir");
        let store = ProfileStore::new(dir.path()).expect("store");
        (dir, store)
    }

    fn make_cloned(store: &ProfileStore, name: &str) -> DesktopVoiceProfileDto {
        create_voice_profile_in_store(
            store,
            CreateVoiceProfileRequestDto {
                name: name.into(),
                language: "English".into(),
                tags: vec!["custom".into()],
                speed: 1.0,
                pitch: 0.0,
                energy: 1.0,
                emotion: "neutral".into(),
                consent: DesktopConsentDto {
                    speaker_name: name.into(),
                    attested_by: "Tester".into(),
                    timestamp: 0,
                    statement: "I have explicit permission to clone this voice.".into(),
                },
            },
        )
        .expect("create cloned profile")
    }

    #[test]
    fn builtin_profiles_cannot_be_deleted_or_renamed() {
        let (_dir, store) = test_store();
        let builtin = store.get_profile("aura").expect("seeded builtin");
        assert_eq!(builtin.kind, VoiceKind::Builtin);
        assert!(delete_voice_profile_in_store(&store, "aura").is_err());
        assert!(rename_voice_profile_in_store(&store, "aura", "New Aura").is_err());
        assert!(store.get_profile("aura").is_some(), "builtin untouched");
        assert!(delete_voice_profile_in_store(&store, "missing-id").is_err());
    }

    #[test]
    fn user_profile_rename_duplicate_delete_roundtrip() {
        let (_dir, store) = test_store();
        let created = make_cloned(&store, "Roundtrip Voice");

        let renamed = rename_voice_profile_in_store(&store, &created.id, "  Renamed Voice  ")
            .expect("rename");
        assert_eq!(renamed.name, "Renamed Voice");
        assert_eq!(
            store.get_profile(&created.id).expect("still there").name,
            "Renamed Voice"
        );
        assert!(rename_voice_profile_in_store(&store, &created.id, "   ").is_err());

        let copy = duplicate_voice_profile_in_store(&store, &created.id).expect("duplicate");
        assert_ne!(copy.id, created.id);
        assert_eq!(copy.name, "Renamed Voice copy");
        assert_eq!(copy.kind, "cloned", "cloned copy keeps kind + consent");
        assert!(copy.consent.is_some());

        delete_voice_profile_in_store(&store, &created.id).expect("delete original");
        assert!(store.get_profile(&created.id).is_none());
        assert!(store.get_profile(&copy.id).is_some(), "copy survives");
    }

    #[test]
    fn duplicate_of_builtin_becomes_user_owned() {
        let (_dir, store) = test_store();
        let copy = duplicate_voice_profile_in_store(&store, "atlas").expect("duplicate builtin");
        assert!(!copy.is_builtin);
        assert_eq!(copy.kind, "prebuilt");
        // The copy is deletable even though its source is not.
        delete_voice_profile_in_store(&store, &copy.id).expect("delete copy");
        assert!(
            store.get_profile("atlas").is_some(),
            "builtin source untouched"
        );
    }

    #[test]
    fn export_import_roundtrip_never_overwrites_existing() {
        let (dir, store) = test_store();
        let created = make_cloned(&store, "Export Voice");
        let bundle = dir.path().join("export-voice.alpvoice");
        export_voice_profile_in_store(&store, &created.id, &bundle.display().to_string())
            .expect("export");

        // Importing back over the same id installs a fresh copy instead of
        // overwriting the existing profile.
        let imported =
            import_voice_profile_in_store(&store, &bundle.display().to_string()).expect("import");
        assert_ne!(imported.id, created.id);
        assert!(imported.id.contains("-imported-"));
        assert_eq!(imported.name, "Export Voice");
        assert!(store.get_profile(&created.id).is_some(), "original intact");
        assert!(store.get_profile(&imported.id).is_some());

        // Exporting a built-in and importing it yields a user-owned copy.
        let builtin_bundle = dir.path().join("atlas.alpvoice");
        export_voice_profile_in_store(&store, "atlas", &builtin_bundle.display().to_string())
            .expect("export builtin");
        let builtin_copy =
            import_voice_profile_in_store(&store, &builtin_bundle.display().to_string())
                .expect("import builtin");
        assert_ne!(builtin_copy.id, "atlas");
        assert!(!builtin_copy.is_builtin);
        assert_eq!(
            store.get_profile("atlas").expect("builtin").name,
            "Atlas",
            "builtin profile.json untouched"
        );
    }

    #[test]
    fn cloned_profile_persists_with_consent() {
        let dir = tempfile::tempdir().expect("tempdir");
        let store = ProfileStore::new(dir.path()).expect("store");
        let dto = create_voice_profile_in_store(
            &store,
            CreateVoiceProfileRequestDto {
                name: "Test Speaker".into(),
                language: "English".into(),
                tags: vec!["custom".into()],
                speed: 1.0,
                pitch: 0.0,
                energy: 1.0,
                emotion: "neutral".into(),
                consent: DesktopConsentDto {
                    speaker_name: "Test Speaker".into(),
                    attested_by: "Tester".into(),
                    timestamp: 0,
                    statement: "I have explicit permission to clone this voice.".into(),
                },
            },
        )
        .expect("create cloned profile");
        assert_eq!(dto.kind, "cloned");
        assert!(dto.id.starts_with("cloned-"));
        let saved = store.get_profile(&dto.id).expect("persisted profile");
        assert_eq!(saved.consent.expect("consent").speaker_name, "Test Speaker");
    }

    #[test]
    fn cloned_profile_without_consent_is_refused() {
        let dir = tempfile::tempdir().expect("tempdir");
        let store = ProfileStore::new(dir.path()).expect("store");
        let result = create_voice_profile_in_store(
            &store,
            CreateVoiceProfileRequestDto {
                name: "Nobody".into(),
                language: "English".into(),
                tags: vec![],
                speed: 1.0,
                pitch: 0.0,
                energy: 1.0,
                emotion: "neutral".into(),
                consent: DesktopConsentDto {
                    speaker_name: "  ".into(),
                    attested_by: "Tester".into(),
                    timestamp: 0,
                    statement: "short".into(),
                },
            },
        );
        assert!(result.is_err());
    }

    #[test]
    fn system_stats_are_sane() {
        let stats = get_system_stats();
        assert!(stats.ram_total_gb > 0.0);
        assert!((0.0..=100.0).contains(&stats.ram_used_percent));
        assert!(stats.cpu_cores >= 1);
        if let Some(load) = stats.cpu_load_percent {
            assert!((0.0..=100.0).contains(&load), "cpu load {load}");
        }
        if let Some(temp) = stats.cpu_temp_celsius {
            assert!((-50.0..=150.0).contains(&temp), "cpu temp {temp}");
        }
    }
}
