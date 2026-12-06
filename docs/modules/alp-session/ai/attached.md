# `alp-session::ai::attached`

## Purpose

Attached MCP worker plumbing: per-client engine state, the work items sent to background worker threads, and the completion/transaction records the UI-thread tick commits. Split out of `ai.rs` (2026-12-06) so the parent module stays under the 1,500-line guard.

## Public API

- `pub(crate) struct AttachedMcpState` — lazily created completion channel, per-client worker senders, and commit timing counters.
- `pub(crate) struct AttachedCall` — one inbound MCP request plus the scratch project snapshot it operates on.
- `pub(crate) struct AttachedWork` — a call handed to a worker thread with its permission tier, limits and reply sender.
- `pub(crate) struct AttachedCompletion` — a finished call, with the prepared transaction (project edit or save) and timing.
- `pub(crate) enum PreparedTransaction` — `Edit { base_revision, state, audio }` or `Saved { base_revision }`.
- `struct AttachedEngine` (private) — per-client `ApiSession` + `McpServer` pair, replaying each call against a fresh snapshot.
- `fn run_client` — worker thread loop; constructs the engine on first work and streams completions back.

## Data flow

1. `AiControlManager::handle_mcp_request` builds an `AttachedCall` and calls `AttachedMcpState::dispatch`.
2. `dispatch` clamps limits, checks the payload cap, spawns or reuses the client worker, and sends an `AttachedWork` item.
3. `run_client` → `AttachedEngine::handle` runs the MCP request against a scratch snapshot, compares before/after, and produces an `AttachedCompletion` with `PreparedTransaction::Edit` (project changed) or `Saved` (only dirty flag).
4. `AiControlManager::handle_mcp_completion` destructures the completion and commits the transaction into the live `EditSession`.

## Allowed dependencies

`alp_api` (control protocol, `ApiSession`, sandbox/audit), `alp_core`, `alp_engine`, `alp_mcp` (`McpServer`, `live`, `Limits`), `serde_json`, `std::sync`/`std::sync::mpsc`.

## Threading / real-time notes

`run_client` and `AttachedEngine::handle` run on background worker threads (`alp-attached-mcp-<client>`), never on audio callbacks or the UI thread. File decode of changed sources happens here, off the UI tick.

## Error handling

Engine creation failure replies `session_initialization_failed`; worker stops surface as `dispatch_failed`; a permission or limits change mid-stream fails the call with an explicit message. No silent success.

## Testing

Covered by the transferred `ai::tests` suite (`cargo test -p alp-session`), including protocol-level JSON-RPC round trips over a real Unix control socket.

## Known limits

- One worker thread per attached client id; clients that disconnect leave no cleanup hook beyond `clear_clients` on stop.
- Payload and rate limits are clamped to `ControlLimits::default()` per call.