# `alp-session::ai::protocol`

## Purpose

Control-protocol helpers shared by the AI manager: response framing under the control message-size cap, attach metadata injection, summary keys for change detection, and monotonic timestamps. Split out of `ai.rs` (2026-12-06).

## Public API

- `pub(crate) fn send_mcp_response` — serialize an MCP response for the control socket; replies `response_too_large` or `serialization_failed` instead of truncating.
- `pub(crate) fn add_attach_meta` — inject `_meta` (snapshot/live revision, queue-to-commit ms, committed flag) into a tool result.
- `pub(crate) fn summary_key` — canonical string of a `ProjectSummary` for change detection.
- `pub(crate) fn current_timestamp` / `current_timestamp_ms` — UTC activity-log strings and epoch milliseconds.
- `pub(crate) fn elapsed_ms` — `Instant` to milliseconds, saturating.

## Data flow

`AiControlManager::tick` and its handlers call these helpers while draining control events and worker completions; `send_mcp_response` is the single exit path for MCP replies on the control socket.

## Allowed dependencies

`alp_api` (control types, `ProjectSummary`), `alp_mcp::JsonRpcResponse`, `std::sync::mpsc`, `std::time`.

## Threading / real-time notes

Pure functions, no locking or I/O beyond the reply send; safe to call from the UI tick.

## Error handling

Serialization failures and over-cap responses become structured `ControlResponse::error` values; the manager never drops a reply silently.

## Testing

Exercised indirectly by the `ai::tests` suite through full control-socket round trips (frame cap and attach metadata appear in recorded responses).

## Known limits

- The frame cap is `MAX_CONTROL_MESSAGE_BYTES`; large tool results must paginate or narrow arguments.
- Timestamps come from the system clock; ordering across restarts is not guaranteed.