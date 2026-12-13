//! Starship Control plugin bridge implementation for Audio Labs Pro.
//!
//! Exposes canonical tools, progress reporting, and checkpoint rollbacks
//! over `$XDG_RUNTIME_DIR/starship/bridges/alp.sock` and publishes the manifest
//! at `$XDG_DATA_HOME/starship/plugins/alp.json`.

use alp_api::{
    ApiSession, AuditLogger, DubbingStemsRequestDto, PageRequest, PermissionTier, WorkspaceSandbox,
};
use alp_core::{Project, ProjectPaths};
use serde_json::{Value, json};
use starship_plugin::{AppManifest, BridgeServer, PluginBridge, PluginTool, bridge_dir};
use std::fs;
use std::os::unix::fs::MetadataExt;
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use crate::dispatch::dispatch;
use crate::protocol::McpContent;

/// Backend session runner backing the Starship bridge.
///
/// Desktop mode binds this to the live `EditSession` with optimistic revision
/// commits; `--mcp` stdio mode and tests bind a standalone `ApiSession`.
pub trait StarshipSessionRunner: Send + Sync {
    fn run(
        &self,
        op: &mut dyn FnMut(&mut ApiSession) -> Result<Value, String>,
    ) -> Result<Value, String>;
}

/// Standalone `ApiSession` runner for headless `--mcp` and tests.
pub struct StandaloneStarshipRunner {
    session: Mutex<ApiSession>,
}

impl StandaloneStarshipRunner {
    pub fn new(session: ApiSession) -> Self {
        Self {
            session: Mutex::new(session),
        }
    }

    pub fn open_default(root: &Path) -> Result<Self, String> {
        let session = open_api_session(root)?;
        Ok(Self::new(session))
    }
}

impl StarshipSessionRunner for StandaloneStarshipRunner {
    fn run(
        &self,
        op: &mut dyn FnMut(&mut ApiSession) -> Result<Value, String>,
    ) -> Result<Value, String> {
        let mut guard = self
            .session
            .lock()
            .map_err(|_| "Audio Labs Pro session lock is poisoned".to_string())?;
        op(&mut guard)
    }
}

/// Guard keeping the Unix domain socket bridge server alive until drop.
pub struct StarshipBridgeHandle {
    _bridge: Arc<PluginBridge>,
    _server: BridgeServer,
}

/// Returns the canonical XDG desktop project root used when `--mcp` launches
/// without an open GUI project.
#[must_use]
pub fn default_alp_project_root() -> PathBuf {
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

fn open_api_session(root: &Path) -> Result<ApiSession, String> {
    fs::create_dir_all(root).map_err(|e| {
        format!(
            "Failed creating ALP project directory {}: {e}",
            root.display()
        )
    })?;
    let paths = ProjectPaths::new(root.to_path_buf());
    paths
        .ensure_layout()
        .map_err(|e| format!("Failed preparing ALP project layout: {e}"))?;
    let project = match paths.load() {
        Ok(existing) => existing,
        Err(_) => {
            let fresh = Project::new("Audio Labs Pro Session")
                .map_err(|e| format!("Failed initializing ALP project: {e}"))?;
            paths
                .save(&fresh)
                .map_err(|e| format!("Failed saving initial ALP project: {e}"))?;
            fresh
        }
    };
    let sandbox =
        WorkspaceSandbox::new([paths.root()]).map_err(|e| format!("Sandbox init failed: {e}"))?;
    let audit = AuditLogger::new(paths.root().join("audit.jsonl"))
        .map_err(|e| format!("Audit log init failed: {e}"))?;
    ApiSession::new(
        project,
        paths,
        PermissionTier::Export,
        sandbox,
        audit,
        "starship-bridge",
    )
    .map_err(|e| format!("Failed starting ALP API session: {e}"))
}

fn manifest() -> AppManifest {
    let socket_path = bridge_dir().join("alp.sock");
    AppManifest {
        schema_version: "1.0".to_string(),
        app_id: "alp".to_string(),
        name: "Audio Labs Pro".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        binary_path: "/usr/bin/audio-labs-pro".to_string(),
        launch_args: vec![],
        mcp_cli_args: vec!["--mcp".to_string()],
        socket_path: Some(socket_path.to_string_lossy().to_string()),
        capabilities: json!({
            "voiceStudio": true,
            "audioMastering": true,
            "noiseRemoval": true,
            "podcastWorkflow": true,
            "tools": true
        }),
    }
}

fn dispatch_json(session: &mut ApiSession, tool_name: &str, args: &Value) -> Result<Value, String> {
    let result = dispatch(session, tool_name, args);
    if result.is_error {
        let msg = result
            .content
            .into_iter()
            .map(|McpContent::Text { text }| text)
            .collect::<Vec<_>>()
            .join("; ");
        Err(if msg.is_empty() {
            format!("Tool '{tool_name}' failed")
        } else {
            msg
        })
    } else {
        Ok(result.structured_content.unwrap_or_else(|| json!({})))
    }
}

fn resolve_track_id(session: &ApiSession, params: &Value) -> Result<String, String> {
    let page = session
        .list_tracks_page(PageRequest::resolve(Some(200), None).map_err(|e| e.to_string())?)
        .map_err(|e| format!("Failed reading tracks: {e}"))?;
    if page.items.is_empty() {
        return Err(
            "No tracks exist in the active Audio Labs Pro project; import audio or create a track first."
                .to_string(),
        );
    }

    if let Some(id_str) = params.get("trackId").and_then(Value::as_str) {
        if let Some(found) = page.items.iter().find(|t| t.id == id_str) {
            return Ok(found.id.clone());
        }
        return Err(format!("Track '{id_str}' not found in active project"));
    }

    let one_based = params
        .get("trackId")
        .and_then(Value::as_u64)
        .unwrap_or(1)
        .max(1) as usize;
    page.items
        .get(one_based - 1)
        .map(|t| t.id.clone())
        .ok_or_else(|| {
            format!(
                "Track index {one_based} is out of range ({} track(s) in project)",
                page.items.len()
            )
        })
}

/// Builds a `PluginBridge` wired against a custom `StarshipSessionRunner`.
#[must_use]
pub fn build_alp_bridge_with_runner(runner: Arc<dyn StarshipSessionRunner>) -> PluginBridge {
    let mut bridge = PluginBridge::new(manifest());

    // 1. alp.audio.cleanup_preset
    let runner_cleanup = Arc::clone(&runner);
    bridge.register_tool(
        PluginTool {
            name: "alp.audio.cleanup_preset".to_string(),
            description: "Applies Voice Cleanup, 60 Hz De-Hum, or Podcast Master processing preset to a project track."
                .to_string(),
            risk_tier: 2,
            parameters: json!({
                "type": "object",
                "properties": {
                    "preset": {
                        "type": "string",
                        "enum": ["voice_clean", "dehum_60hz", "podcast_master"],
                        "default": "voice_clean"
                    },
                    "trackId": { "type": ["integer", "string"], "default": 1 }
                }
            }),
            resource_profile: None,
        },
        move |params, _reporter| {
            let preset = params
                .get("preset")
                .and_then(Value::as_str)
                .unwrap_or("voice_clean")
                .to_string();
            runner_cleanup.run(&mut |session| {
                let track_id = resolve_track_id(session, &params)?;
                let resolved = match preset.as_str() {
                    "voice_clean" => {
                        session
                            .preset_apply(&track_id, "voice_cleanup")
                            .map_err(|e| format!("Preset apply failed: {e}"))?;
                        "voice_cleanup".to_string()
                    }
                    "podcast_master" => {
                        session
                            .preset_apply(&track_id, "podcast_master")
                            .map_err(|e| format!("Preset apply failed: {e}"))?;
                        "podcast_master".to_string()
                    }
                    "dehum_60hz" => {
                        session
                            .effect_apply(&track_id, "de_hum", json!({ "base_freq": 60.0 }))
                            .map_err(|e| format!("De-Hum effect apply failed: {e}"))?;
                        "de_hum".to_string()
                    }
                    other => {
                        session
                            .preset_apply(&track_id, other)
                            .map_err(|e| format!("Preset apply failed: {e}"))?;
                        other.to_string()
                    }
                };
                let summary = session
                    .project_info()
                    .map_err(|e| format!("Project info unavailable: {e}"))?;
                Ok(json!({
                    "status": "applied",
                    "preset": preset,
                    "resolvedPreset": resolved,
                    "trackId": track_id,
                    "revision": summary.revision
                }))
            })
        },
    );

    // 2. alp.voice.separate_tracks
    let runner_stems = Arc::clone(&runner);
    bridge.register_tool(
        PluginTool {
            name: "alp.voice.separate_tracks".to_string(),
            description: "Performs AI stem separation on an audio file via alp-infer, isolating vocals and accompaniment."
                .to_string(),
            risk_tier: 1,
            parameters: json!({
                "type": "object",
                "properties": {
                    "sourcePath": { "type": "string", "description": "Path to input audio file inside the workspace" },
                    "outputDir": { "type": "string", "description": "Optional output directory inside the workspace" }
                },
                "required": ["sourcePath"]
            }),
            resource_profile: None,
        },
        move |params, _reporter| {
            let src = params
                .get("sourcePath")
                .or_else(|| params.get("audio_path"))
                .and_then(Value::as_str)
                .ok_or_else(|| "Missing required parameter 'sourcePath'".to_string())?
                .to_string();
            let explicit_out = params
                .get("outputDir")
                .or_else(|| params.get("output_dir"))
                .and_then(Value::as_str)
                .map(str::to_string);
            runner_stems.run(&mut |session| {
                let output_dir = explicit_out.clone().unwrap_or_else(|| {
                    session
                        .attached_state()
                        .paths
                        .root()
                        .join("stems")
                        .to_string_lossy()
                        .to_string()
                });
                let report = session
                    .dubbing_separate_stems(&DubbingStemsRequestDto {
                        audio_path: src.clone(),
                        output_dir,
                    })
                    .map_err(|e| format!("Stem separation failed: {e}"))?;
                serde_json::to_value(report)
                    .map_err(|e| format!("Failed serializing stem separation report: {e}"))
            })
        },
    );

    // 3. analyze_loudness
    let runner_loudness = Arc::clone(&runner);
    bridge.register_tool(
        PluginTool {
            name: "analyze_loudness".to_string(),
            description: "Measure integrated loudness (LUFS, ITU-R BS.1770), sample peak, noise floor, active-frame ratio and clipping on the project mix."
                .to_string(),
            risk_tier: 1,
            parameters: json!({
                "type": "object",
                "properties": {}
            }),
            resource_profile: None,
        },
        move |params, _reporter| {
            runner_loudness.run(&mut |session| dispatch_json(session, "analyze_loudness", &params))
        },
    );

    // 4. track_list
    let runner_tracks = Arc::clone(&runner);
    bridge.register_tool(
        PluginTool {
            name: "track_list".to_string(),
            description: "List all tracks in the active project timeline.".to_string(),
            risk_tier: 1,
            parameters: json!({
                "type": "object",
                "properties": {
                    "limit": { "type": "integer" },
                    "cursor": { "type": "string" }
                }
            }),
            resource_profile: None,
        },
        move |params, _reporter| {
            runner_tracks.run(&mut |session| dispatch_json(session, "track_list", &params))
        },
    );

    // 5. project_info
    let runner_info = Arc::clone(&runner);
    bridge.register_tool(
        PluginTool {
            name: "project_info".to_string(),
            description: "Get summary information about the active project (sample rate, tracks, clips, revision, duration)."
                .to_string(),
            risk_tier: 1,
            parameters: json!({
                "type": "object",
                "properties": {}
            }),
            resource_profile: None,
        },
        move |params, _reporter| {
            runner_info.run(&mut |session| dispatch_json(session, "project_info", &params))
        },
    );

    // Enable real session checkpoints backed by ApiSession::CheckpointManager
    let runner_create = Arc::clone(&runner);
    let runner_restore = Arc::clone(&runner);
    bridge.enable_checkpoints(
        move |step_id| {
            let val = runner_create.run(&mut |session| {
                let id = session
                    .create_checkpoint(format!("starship:{step_id}"))
                    .map_err(|e| format!("Checkpoint creation failed: {e}"))?;
                Ok(Value::String(id))
            })?;
            val.as_str()
                .map(str::to_string)
                .ok_or_else(|| "Invalid checkpoint ID".to_string())
        },
        move |ckpt_id| {
            let ckpt_id = ckpt_id.to_string();
            runner_restore
                .run(&mut |session| {
                    session
                        .restore_checkpoint(&ckpt_id)
                        .map_err(|e| format!("Checkpoint restore failed: {e}"))?;
                    Ok(json!({ "restored": true }))
                })
                .map(|_| ())
        },
        move |_ckpt_id| Ok(()),
    );

    bridge
}

/// Builds a standalone `PluginBridge` backed by the default ALP workspace project.
pub fn build_alp_bridge() -> PluginBridge {
    let root = default_alp_project_root();
    match StandaloneStarshipRunner::open_default(&root) {
        Ok(runner) => build_alp_bridge_with_runner(Arc::new(runner)),
        Err(err) => {
            tracing::warn!(
                error = %err,
                "Falling back to in-memory default ALP project for Starship bridge"
            );
            let fallback_dir = std::env::temp_dir().join("alp-starship-fallback");
            let runner = StandaloneStarshipRunner::open_default(&fallback_dir)
                .expect("temporary ALP project initialization failed");
            build_alp_bridge_with_runner(Arc::new(runner))
        }
    }
}

fn current_uid() -> Option<u32> {
    fs::metadata("/proc/self").ok().map(|m| m.uid())
}

fn peer_allowed(stream: &UnixStream) -> bool {
    match (alp_api::control::peer_uid(stream), current_uid()) {
        (Ok(peer), Some(owner)) => peer == owner,
        _ => false,
    }
}

/// Serves the Starship plugin bridge over `$XDG_RUNTIME_DIR/starship/bridges/alp.sock`
/// and publishes `$XDG_DATA_HOME/starship/plugins/alp.json`.
pub fn serve_alp_starship_socket(
    runner: Arc<dyn StarshipSessionRunner>,
) -> Result<StarshipBridgeHandle, String> {
    let bridge = Arc::new(build_alp_bridge_with_runner(runner));
    let server = bridge
        .serve_socket()
        .map_err(|e| format!("Failed starting ALP Starship socket bridge: {e}"))?;
    let listener = server
        .listener()
        .try_clone()
        .map_err(|e| format!("Failed cloning ALP Starship socket listener: {e}"))?;

    let bridge_thread = Arc::clone(&bridge);
    std::thread::Builder::new()
        .name("alp-starship-bridge".to_string())
        .spawn(move || {
            for stream in listener.incoming() {
                match stream {
                    Ok(stream) => {
                        if !peer_allowed(&stream) {
                            tracing::warn!("Rejected ALP Starship connection: peer UID mismatch");
                            continue;
                        }
                        let bridge_client = Arc::clone(&bridge_thread);
                        std::thread::spawn(move || {
                            if let Err(err) = bridge_client.handle_client(stream) {
                                tracing::debug!(error = %err, "ALP Starship client disconnected");
                            }
                        });
                    }
                    Err(err) => {
                        tracing::warn!(error = %err, "ALP Starship accept loop ended");
                        break;
                    }
                }
            }
        })
        .map_err(|e| format!("Failed spawning ALP Starship bridge thread: {e}"))?;

    Ok(StarshipBridgeHandle {
        _bridge: bridge,
        _server: server,
    })
}

/// Runs the headless `--mcp` stdio Starship server against `project_root`.
pub fn serve_alp_starship_stdio(project_root: &Path) -> Result<(), String> {
    let runner = Arc::new(StandaloneStarshipRunner::open_default(project_root)?);
    let bridge = build_alp_bridge_with_runner(runner);
    let _ = bridge.publish_manifest();
    bridge
        .serve_stdio()
        .map_err(|e| format!("ALP Starship stdio server error: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use alp_core::{AddTrack, Track, TrackId};

    fn test_bridge_with_track() -> (tempfile::TempDir, PluginBridge) {
        let temp = tempfile::tempdir().expect("tempdir");
        let paths = ProjectPaths::new(temp.path().to_path_buf());
        paths.ensure_layout().expect("layout");
        let project = Project::new("Starship Test Project").expect("project");
        let sandbox = WorkspaceSandbox::new([paths.root()]).expect("sandbox");
        let audit = AuditLogger::new(paths.root().join("audit.jsonl")).expect("audit");
        let mut session = ApiSession::new(
            project,
            paths,
            PermissionTier::Export,
            sandbox,
            audit,
            "test-starship",
        )
        .expect("session");
        session
            .execute_command(
                "add_track",
                Box::new(AddTrack::new(Track::new(TrackId::new(), "Vocals"), 0)),
            )
            .expect("add track");
        let bridge = build_alp_bridge_with_runner(Arc::new(StandaloneStarshipRunner::new(session)));
        (temp, bridge)
    }

    #[test]
    fn test_alp_bridge_manifest_and_handshake() {
        let (_temp, bridge) = test_bridge_with_track();
        let manifest = bridge.manifest();
        assert_eq!(manifest.app_id, "alp");
        assert_eq!(manifest.name, "Audio Labs Pro");
        assert_eq!(manifest.version, env!("CARGO_PKG_VERSION"));
        assert_eq!(manifest.mcp_cli_args, vec!["--mcp"]);

        let hello_req = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "starship/hello"
        })
        .to_string();

        let resp_str = bridge.handle_request(&hello_req).expect("response");
        let resp: Value = serde_json::from_str(&resp_str).expect("parse response");
        let result = resp.get("result").expect("result field");
        assert_eq!(result.get("appId").and_then(Value::as_str), Some("alp"));

        let tools = result
            .get("tools")
            .and_then(Value::as_array)
            .expect("tools array");
        assert!(
            tools
                .iter()
                .any(|t| t.get("name").and_then(Value::as_str) == Some("alp.audio.cleanup_preset"))
        );
        assert!(tools.iter().any(|t| t.get("name").and_then(Value::as_str) == Some("alp.voice.separate_tracks")));
        assert!(
            tools
                .iter()
                .any(|t| t.get("name").and_then(Value::as_str) == Some("analyze_loudness"))
        );
        assert!(
            tools
                .iter()
                .any(|t| t.get("name").and_then(Value::as_str) == Some("track_list"))
        );
        assert!(
            tools
                .iter()
                .any(|t| t.get("name").and_then(Value::as_str) == Some("project_info"))
        );
    }

    #[test]
    fn test_alp_bridge_real_cleanup_and_checkpoint_rollback() {
        let (_temp, bridge) = test_bridge_with_track();

        let info_req = json!({
            "jsonrpc": "2.0",
            "id": 10,
            "method": "tools/call",
            "params": { "name": "project_info", "arguments": {} }
        })
        .to_string();
        let info_resp: Value =
            serde_json::from_str(&bridge.handle_request(&info_req).expect("info")).expect("json");
        let initial_rev = info_resp["result"]["revision"].as_u64().expect("rev");
        assert_eq!(info_resp["result"]["track_count"].as_u64(), Some(1));

        // Create real checkpoint before applying preset
        let ckpt_req = json!({
            "jsonrpc": "2.0",
            "id": 20,
            "method": "tools/call",
            "params": {
                "name": "checkpoint.create",
                "arguments": { "stepId": "step_vocal_clean" }
            }
        })
        .to_string();
        let ckpt_resp: Value =
            serde_json::from_str(&bridge.handle_request(&ckpt_req).expect("ckpt")).expect("json");
        let ckpt_id = ckpt_resp["result"]["checkpointId"]
            .as_str()
            .expect("ckpt id")
            .to_string();

        // Apply real cleanup preset to track 1
        let call_req = json!({
            "jsonrpc": "2.0",
            "id": 30,
            "method": "tools/call",
            "params": {
                "name": "alp.audio.cleanup_preset",
                "arguments": { "preset": "voice_clean", "trackId": 1 }
            }
        })
        .to_string();
        let call_resp: Value =
            serde_json::from_str(&bridge.handle_request(&call_req).expect("apply")).expect("json");
        assert_eq!(call_resp["result"]["status"].as_str(), Some("applied"));
        assert_eq!(
            call_resp["result"]["resolvedPreset"].as_str(),
            Some("voice_cleanup")
        );
        assert!(call_resp["result"]["revision"].as_u64().expect("rev") > initial_rev);

        // Missing sourcePath for stem separation must fail honestly, never fabricate outputs
        let stem_req = json!({
            "jsonrpc": "2.0",
            "id": 35,
            "method": "tools/call",
            "params": {
                "name": "alp.voice.separate_tracks",
                "arguments": { "sourcePath": "does_not_exist.wav" }
            }
        })
        .to_string();
        let stem_resp: Value =
            serde_json::from_str(&bridge.handle_request(&stem_req).expect("stem")).expect("json");
        assert!(stem_resp.get("error").is_some(), "missing file must error");

        // Restore real checkpoint
        let restore_req = json!({
            "jsonrpc": "2.0",
            "id": 40,
            "method": "tools/call",
            "params": {
                "name": "checkpoint.restore",
                "arguments": { "checkpointId": ckpt_id }
            }
        })
        .to_string();
        let restore_resp: Value =
            serde_json::from_str(&bridge.handle_request(&restore_req).expect("restore"))
                .expect("json");
        assert!(restore_resp.get("result").is_some());
    }
}
