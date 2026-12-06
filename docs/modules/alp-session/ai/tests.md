# `alp-session::ai::tests`

## Purpose

Test suite for the AI control manager: native control-request dispatch, permission-tier enforcement, revision conflicts, the attached MCP JSON-RPC protocol, approval flow and activity logging. Moved verbatim from the inline `mod tests` in `ai.rs` (2026-12-06); it remains a child of `crate::ai`, so private items stay reachable via `use super::*`.

## Public API

No public API; `#[cfg(test)]` module compiled only for tests.

## Data flow

Tests spin up real Unix control sockets (`write_request` / `read_response`), drive `AiControlManager::tick` against an `EditSession::demo`, and assert on the reply frames.

## Allowed dependencies

`super::*` (the `ai` module), `alp_api::control` test helpers, `std::io`, `std::os::unix::net::UnixStream`, `std::time`.

## Threading / real-time notes

Tests may start real worker threads through the manager; worker completion is drained by polling `tick` with a deadline.

## Error handling

Tests assert structured error codes (`permission_denied`, `revision_conflict`, `session_revoked`) rather than substring matching where possible.

## Testing

Run with `cargo test -p alp-session` (49 tests at the time of the split; unchanged by the refactor).

## Known limits

- Timing-sensitive assertions use generous deadlines; extremely loaded CI machines may need larger ones.
- The attached-transport round trip lives in `crates/alp-session/tests/attached_transport.rs`, not here.