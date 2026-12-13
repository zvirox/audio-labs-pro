# `alp-session` / `starship`

## Purpose

Live desktop Starship Control bridge adapter linking `alp-mcp` (`starship-plugin`) with `alp-session::EditSession` inside `alp-desktop`.

## Public API

- `start_starship_bridge(session: Arc<Mutex<EditSession>>, on_revision: impl Fn(u64, bool) + Send + Sync + 'static) -> Result<StarshipBridgeHandle, String>`
- `serve_starship_stdio(project_root: &Path) -> Result<(), String>`

## Data flow

1. Snapshots `EditSession::attached_project_state()` and maintains a synchronized `ApiSession` cache (preserving session checkpoints across edits).
2. Dispatches Starship tool calls through `alp_mcp::serve_alp_starship_socket`.
3. When a tool mutates the session revision, commits the new project state back via `EditSession::commit_attached_project` and emits the revision hook to Tauri.

## Allowed dependencies

- `alp_api`, `alp_core`, `alp_mcp`
- `serde_json::Value`
- `std::{collections::HashMap, path::Path, sync::{Arc, Mutex}}`

## Threading / real-time notes

Requests execute off the real-time audio callback and UI threads using brief mutex locks around snapshot capture and optimistic revision commit.

## Error handling

Lock poisoning, optimistic revision conflicts, and domain/sandbox rejections propagate as explicit strings converted to JSON-RPC errors; bridge startup failures degrade gracefully without aborting desktop startup.

## Testing

Compiled and verified via `alp-desktop` / `alp-session` builds and `alp-mcp` unit/live `--mcp` tests.

## Known limits

- Checkpoints live for the duration of the active desktop or `--mcp` session.
