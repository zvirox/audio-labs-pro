//! Control-protocol helpers shared by the AI manager: response framing with the
//! control message-size cap, attach metadata injection, summary keys and
//! monotonic timestamps. Split out of `ai.rs` (2026-12-06).

use std::sync::mpsc::SyncSender;

use alp_api::ProjectSummary;
use alp_api::control::{ControlResponse, MAX_CONTROL_MESSAGE_BYTES};
use alp_mcp::JsonRpcResponse;
use std::time::Instant;

pub(crate) fn elapsed_ms(started: Instant) -> u64 {
    u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX)
}

pub(crate) fn current_timestamp() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs_f64();
    alp_api::format_timestamp(secs)
}

pub(crate) fn current_timestamp_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

pub(crate) fn summary_key(summary: &ProjectSummary) -> String {
    serde_json::to_string(summary)
        .unwrap_or_else(|_| format!("{}:{}", summary.id, summary.revision))
}

pub(crate) fn add_attach_meta(
    response: &mut JsonRpcResponse,
    snapshot_revision: u64,
    live_revision: u64,
    queue_to_commit_ms: u64,
    committed: bool,
) {
    if let Some(result) = response
        .result
        .as_mut()
        .and_then(serde_json::Value::as_object_mut)
    {
        result.insert(
            "_meta".into(),
            serde_json::json!({
                "attached": true,
                "snapshotRevision": snapshot_revision,
                "liveRevision": live_revision,
                "queueToCommitMs": queue_to_commit_ms,
                "committed": committed
            }),
        );
    }
}

pub(crate) fn send_mcp_response(response: &SyncSender<ControlResponse>, value: JsonRpcResponse) {
    match serde_json::to_vec(&value) {
        Ok(bytes) if bytes.len() > MAX_CONTROL_MESSAGE_BYTES => {
            let _ = response.send(ControlResponse::error(
                "response_too_large",
                format!(
                    "MCP response is {} bytes, over the {}-byte frame cap; use pagination or narrower arguments",
                    bytes.len(),
                    MAX_CONTROL_MESSAGE_BYTES
                ),
            ));
        }
        Ok(_) => match serde_json::to_value(value) {
            Ok(value) => {
                let _ = response.send(ControlResponse::Mcp { response: value });
            }
            Err(error) => {
                let _ = response.send(ControlResponse::error(
                    "serialization_failed",
                    error.to_string(),
                ));
            }
        },
        Err(error) => {
            let _ = response.send(ControlResponse::error(
                "serialization_failed",
                error.to_string(),
            ));
        }
    }
}
