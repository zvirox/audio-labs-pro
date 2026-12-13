# `alp-mcp` / `starship`

## Purpose

Starship Control plugin bridge for Audio Labs Pro.
Exposes real `ApiSession` operations (`alp.audio.cleanup_preset`, `alp.voice.separate_tracks`, `analyze_loudness`, `track_list`, `project_info`, and session checkpoints) over `$XDG_RUNTIME_DIR/starship/bridges/alp.sock`, headless `--mcp` stdio, and publishes the discovery manifest at `$XDG_DATA_HOME/starship/plugins/alp.json`.

## Public API

- `StarshipSessionRunner`
- `StandaloneStarshipRunner`
- `StarshipBridgeHandle`
- `build_alp_bridge_with_runner(runner: Arc<dyn StarshipSessionRunner>) -> PluginBridge`
- `build_alp_bridge() -> PluginBridge`
- `default_alp_project_root() -> PathBuf`
- `serve_alp_starship_socket(runner: Arc<dyn StarshipSessionRunner>) -> Result<StarshipBridgeHandle, String>`
- `serve_alp_starship_stdio(project_root: &Path) -> Result<(), String>`

## Data flow

1. Builds an `AppManifest` identifying Audio Labs Pro (`app_id: "alp"`, `binary_path: "/usr/bin/audio-labs-pro"`, `mcp_cli_args: ["--mcp"]`).
2. Accepts connections over `$XDG_RUNTIME_DIR/starship/bridges/alp.sock` (after `SO_PEERCRED` UID verification) or stdin/stdout in `--mcp` mode.
3. Executes tool requests through `StarshipSessionRunner` against a live `ApiSession` and real `alp-api` dispatchers.

## Allowed dependencies

- `starship_plugin::{AppManifest, BridgeServer, PluginBridge, PluginTool, bridge_dir}`
- `alp_api`, `alp_core`
- `serde_json::{json, Value}`
- `std::{fs, os::unix, path, sync}`

## Threading / real-time notes

All socket accept loops and JSON-RPC client handlers spawn worker threads off the real-time audio callback thread.

## Error handling

- UDS listeners validate client `SO_PEERCRED` UID against the process owner via `alp_api::control::peer_uid` with zero `unsafe`.
- Empty projects, missing tracks, missing files, sandbox escapes, and unavailable `alp-infer` daemons return typed JSON-RPC errors rather than fabricated outputs.

## Testing

Unit tests in `crates/alp-mcp/src/starship.rs` verify `starship/hello`, real preset cleanup against a project track, honest error reporting on missing stem separation inputs, and checkpoint create/restore rollback.

## Known limits

- `alp.voice.separate_tracks` requires an active `alp-infer` daemon and input files within the workspace sandbox.
