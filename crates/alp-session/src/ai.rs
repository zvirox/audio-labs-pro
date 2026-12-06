//! Headless AI control host and attached Model Context Protocol (MCP) server.
//!
//! Owns the Unix domain control socket listener, permission tiers, client approval,
//! background MCP worker threads, scratch snapshot isolation, and live project commit.

use std::collections::{BTreeSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, Sender, SyncSender, TryRecvError};
use std::sync::{Arc, Mutex};

use crate::ai::attached::{
    AttachedCall, AttachedCompletion, AttachedMcpState, PreparedTransaction,
};
use crate::ai::protocol::{
    add_attach_meta, current_timestamp, current_timestamp_ms, elapsed_ms, send_mcp_response,
    summary_key,
};
use crate::{EditSession, TransportController};
use alp_api::control::{
    ApprovalDecision, ControlEvent, ControlHost, ControlLimits, ControlRequest, ControlResponse,
    ProjectChange,
};
use alp_api::{PermissionTier, TrackSummary};
use alp_mcp::{JsonRpcRequest, JsonRpcResponse, live};
use serde::{Deserialize, Serialize};
use serde_json::Value;

mod attached;
mod protocol;
#[cfg(test)]
mod tests;
mod transport_control;

/// Status descriptor for the AI control socket and attached client bridge.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AiControlStatus {
    pub enabled: bool,
    pub socket_path: Option<String>,
    pub token: Option<String>,
    pub tier: PermissionTier,
    pub trusted_clients: Vec<String>,
    pub pending_clients: Vec<String>,
    pub commits: u64,
    pub last_commit_ms: Option<u64>,
    pub max_commit_ms: u64,
    pub last_status: String,
}

/// An audit entry representing one autonomous or operator action.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AiActivityEntry {
    pub timestamp: String,
    pub client_id: String,
    pub operation: String,
    pub outcome: String,
    pub queue_to_commit_ms: Option<u64>,
    pub committed: bool,
}

/// Events emitted during an AI control tick.
#[derive(Debug, Clone)]
pub enum AiEvent {
    RevisionChanged(u64),
    ApprovalRequired { client_id: String },
    Activity(AiActivityEntry),
}

struct PendingApproval {
    client_id: String,
    response: SyncSender<ApprovalDecision>,
}

/// Headless coordinator for the native Unix control socket and attached MCP workers.
pub struct AiControlManager {
    sender: Sender<ControlEvent>,
    receiver: Receiver<ControlEvent>,
    host: Option<ControlHost>,
    pending: VecDeque<PendingApproval>,
    trusted: Arc<Mutex<BTreeSet<String>>>,
    mcp: AttachedMcpState,
    tier: PermissionTier,
    transport: Option<Arc<Mutex<TransportController>>>,
    last_publication: Option<String>,
    socket_path: Option<PathBuf>,
    token: Option<String>,
    last_status: String,
    activity_log: Vec<AiActivityEntry>,
}

impl Default for AiControlManager {
    fn default() -> Self {
        Self::new(BTreeSet::new())
    }
}

impl AiControlManager {
    /// Create a new headless AI control manager with optional pre-trusted clients.
    #[must_use]
    pub fn new(trusted: BTreeSet<String>) -> Self {
        let (sender, receiver) = mpsc::channel();
        Self {
            sender,
            receiver,
            host: None,
            pending: VecDeque::new(),
            trusted: Arc::new(Mutex::new(trusted)),
            mcp: AttachedMcpState::default(),
            tier: PermissionTier::Edit,
            transport: None,
            last_publication: None,
            socket_path: None,
            token: None,
            last_status: "AI attach standby: socket inactive".into(),
            activity_log: Vec::new(),
        }
    }

    /// Whether the control socket listener is currently active.
    #[must_use]
    pub fn is_enabled(&self) -> bool {
        self.host.is_some()
    }

    /// The current permission tier for attached clients.
    #[must_use]
    pub fn tier(&self) -> PermissionTier {
        self.tier
    }

    /// Attach the live transport controller so `transport_*` MCP tools can
    /// control real playback instead of returning a headless-only error.
    pub fn set_transport(&mut self, transport: Arc<Mutex<TransportController>>) {
        self.transport = Some(transport);
    }

    /// Update the permission tier.
    pub fn set_tier(&mut self, tier: PermissionTier) {
        self.tier = tier;
        self.activity_log.push(AiActivityEntry {
            timestamp: current_timestamp(),
            client_id: "operator".into(),
            operation: "set_permission_tier".into(),
            outcome: format!("{:?}", tier),
            queue_to_commit_ms: None,
            committed: false,
        });
    }

    /// Start listening on `$XDG_RUNTIME_DIR/alp/control.sock`.
    pub fn start(
        &mut self,
        runtime_dir: &Path,
        tier: PermissionTier,
    ) -> Result<AiControlStatus, String> {
        if self.is_enabled() {
            return Ok(self.status());
        }
        self.tier = tier;
        match ControlHost::bind(runtime_dir, Arc::clone(&self.trusted), self.sender.clone()) {
            Ok(host) => {
                let path = host.socket_path().to_path_buf();
                let token = host.token().to_owned();
                self.socket_path = Some(path.clone());
                self.token = Some(token);
                self.host = Some(host);
                self.last_status = format!("Live control socket active at {}", path.display());
                self.activity_log.push(AiActivityEntry {
                    timestamp: current_timestamp(),
                    client_id: "operator".into(),
                    operation: "start_ai_control".into(),
                    outcome: format!("bound {} with {:?}", path.display(), tier),
                    queue_to_commit_ms: None,
                    committed: false,
                });
                Ok(self.status())
            }
            Err(error) => {
                let message = format!("could not bind control socket: {error}");
                self.last_status = message.clone();
                Err(message)
            }
        }
    }

    /// Stop the control socket listener and revoke all connected clients.
    pub fn stop(&mut self, reason: &str) {
        self.host.take();
        self.mcp.clear_clients();
        self.last_publication = None;
        self.socket_path = None;
        self.token = None;
        for pending in self.pending.drain(..) {
            let _ = pending.response.send(ApprovalDecision::Deny);
        }
        self.last_status = reason.into();
        self.activity_log.push(AiActivityEntry {
            timestamp: current_timestamp(),
            client_id: "operator".into(),
            operation: "stop_ai_control".into(),
            outcome: reason.into(),
            queue_to_commit_ms: None,
            committed: false,
        });
    }

    /// Snapshot of current status for UI inspection.
    #[must_use]
    pub fn status(&self) -> AiControlStatus {
        let trusted_clients = self
            .trusted
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .iter()
            .cloned()
            .collect();
        let pending_clients = self.pending.iter().map(|p| p.client_id.clone()).collect();
        AiControlStatus {
            enabled: self.is_enabled(),
            socket_path: self.socket_path.as_ref().map(|p| p.display().to_string()),
            token: self.token.clone(),
            tier: self.tier,
            trusted_clients,
            pending_clients,
            commits: self.mcp.commits,
            last_commit_ms: self.mcp.last_commit_ms,
            max_commit_ms: self.mcp.max_commit_ms,
            last_status: self.last_status.clone(),
        }
    }

    /// Retrieve the recent AI activity entries.
    #[must_use]
    pub fn activity_log(&self) -> Vec<AiActivityEntry> {
        self.activity_log.clone()
    }

    /// Respond to a pending client authentication request.
    pub fn respond_approval(
        &mut self,
        client_id: &str,
        decision: ApprovalDecision,
        remember: bool,
    ) -> bool {
        if let Some(pos) = self.pending.iter().position(|p| p.client_id == client_id) {
            let pending = self.pending.remove(pos).expect("position verified");
            if remember && decision != ApprovalDecision::Deny {
                self.trusted
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .insert(client_id.to_string());
            }
            let _ = pending.response.send(decision);
            self.activity_log.push(AiActivityEntry {
                timestamp: current_timestamp(),
                client_id: client_id.into(),
                operation: "approval_decision".into(),
                outcome: format!("{:?} (remember={remember})", decision),
                queue_to_commit_ms: None,
                committed: false,
            });
            true
        } else {
            false
        }
    }

    /// Poll incoming control events and attached MCP worker completions,
    /// committing approved transactions to the live `EditSession`.
    pub fn tick(&mut self, session: &mut EditSession) -> Vec<AiEvent> {
        let mut events = Vec::new();

        // 1. Drain incoming socket requests (bounded to 64 per tick)
        for _ in 0..64 {
            match self.receiver.try_recv() {
                Ok(event) => {
                    if let Some(ai_event) = self.handle_control_event(event, session) {
                        events.push(ai_event);
                    }
                }
                Err(TryRecvError::Empty | TryRecvError::Disconnected) => break,
            }
        }

        // 2. Drain completed worker MCP transactions
        for completion in self.mcp.drain() {
            if let Some(ai_event) = self.handle_mcp_completion(completion, session) {
                events.push(ai_event);
            }
        }

        // 3. Check for operator edits and broadcast change notifications
        if self.is_enabled() {
            let summary = session.project_summary();
            let key = summary_key(&summary);
            if self.last_publication.as_ref() != Some(&key) {
                self.last_publication = Some(key);
                let change = ProjectChange {
                    origin: "operator".into(),
                    operation: "GUI edit".into(),
                    summary,
                    committed_at_ms: current_timestamp_ms(),
                    queue_to_commit_ms: None,
                };
                if let Some(host) = &self.host {
                    host.publish(change);
                }
            }
        }

        events
    }

    fn handle_control_event(
        &mut self,
        event: ControlEvent,
        session: &mut EditSession,
    ) -> Option<AiEvent> {
        match event {
            ControlEvent::ApprovalRequest {
                host_id,
                client_id,
                response,
            } => {
                if !self.is_enabled()
                    || !self.host.as_ref().is_some_and(|host| host.id() == host_id)
                {
                    let _ = response.send(ApprovalDecision::Deny);
                    return None;
                }
                self.activity_log.push(AiActivityEntry {
                    timestamp: current_timestamp(),
                    client_id: client_id.clone(),
                    operation: "approval_requested".into(),
                    outcome: "pending operator approval".into(),
                    queue_to_commit_ms: None,
                    committed: false,
                });
                self.pending.push_back(PendingApproval {
                    client_id: client_id.clone(),
                    response,
                });
                Some(AiEvent::ApprovalRequired { client_id })
            }
            ControlEvent::Request {
                host_id,
                client_id,
                request,
                response,
            } => {
                if let ControlRequest::Mcp { message, limits } = request {
                    self.handle_mcp_request(host_id, client_id, message, limits, response, session);
                    return None;
                }
                let operation = request.operation_name().to_string();
                let live = self.is_enabled()
                    && self.host.as_ref().is_some_and(|host| host.id() == host_id);
                let before_revision = session.revision();
                let result = if live {
                    dispatch_control(session, self.tier, &request)
                } else {
                    ControlResponse::error("session_revoked", "the operator stopped AI control")
                };
                let outcome = match &result {
                    ControlResponse::Error { code, message } => {
                        format!("refused ({code}: {message})")
                    }
                    _ => "ok".to_owned(),
                };
                let committed = session.revision() != before_revision;
                let entry = AiActivityEntry {
                    timestamp: current_timestamp(),
                    client_id: client_id.clone(),
                    operation: operation.clone(),
                    outcome,
                    queue_to_commit_ms: None,
                    committed,
                };
                self.activity_log.push(entry.clone());
                let _ = response.send(result);
                if committed {
                    self.publish_change(&client_id, &operation, None, session);
                    Some(AiEvent::RevisionChanged(session.revision()))
                } else {
                    Some(AiEvent::Activity(entry))
                }
            }
        }
    }

    fn handle_mcp_request(
        &mut self,
        host_id: u64,
        client_id: String,
        message: Value,
        limits: ControlLimits,
        response: SyncSender<ControlResponse>,
        session: &EditSession,
    ) {
        let live = self.is_enabled() && self.host.as_ref().is_some_and(|host| host.id() == host_id);
        if !live {
            let _ = response.send(ControlResponse::error(
                "session_revoked",
                "the operator stopped AI control",
            ));
            return;
        }
        if let Ok(request) = serde_json::from_value::<JsonRpcRequest>(message.clone())
            && live::tool_name(&request).is_some_and(|name| name.starts_with("transport_"))
        {
            transport_control::handle_transport_call(self, &request, &response, session);
            return;
        }
        let Some(state) = session.attached_project_state() else {
            let _ = response.send(ControlResponse::error(
                "project_not_saved",
                "save the live project before using the full MCP attach surface",
            ));
            return;
        };
        if let Err(error) = self.mcp.dispatch(AttachedCall {
            host_id,
            client_id,
            request_value: message,
            limits,
            state,
            summary: session.project_summary(),
            tier: self.tier,
            response: response.clone(),
        }) {
            let _ = response.send(ControlResponse::error("dispatch_failed", error));
        }
    }

    fn handle_mcp_completion(
        &mut self,
        completion: AttachedCompletion,
        session: &mut EditSession,
    ) -> Option<AiEvent> {
        let AttachedCompletion {
            base_revision,
            tier,
            host_id,
            client_id,
            request,
            mut response,
            transaction,
            original_response,
            queued,
        } = completion;
        let operation = live::tool_name(&request)
            .unwrap_or(request.method.as_str())
            .to_owned();
        let live = self.is_enabled()
            && self.tier == tier
            && self.host.as_ref().is_some_and(|host| host.id() == host_id);
        if !live {
            let _ = original_response.send(ControlResponse::error(
                "session_revoked",
                "the operator stopped AI control or changed its permission tier",
            ));
            return None;
        }

        let mut committed = false;
        let mut failed = response_failed(&response);
        if !failed && transaction.is_none() && base_revision != session.revision() {
            let live_revision = session.revision();
            let message = format!(
                "revision conflict: this call read project snapshot {base_revision}, but the live project is {live_revision}; the result is stale. Call project_info and retry"
            );
            if request.method == "tools/call" {
                live::fail_commit(&mut response, message);
            } else {
                response = JsonRpcResponse::error(
                    request.id.clone().unwrap_or(Value::Null),
                    -32000,
                    message,
                    Some(serde_json::json!({
                        "code": "revision_conflict",
                        "snapshotRevision": base_revision,
                        "liveRevision": live_revision
                    })),
                );
            }
            failed = true;
        }

        if !failed
            && let Some(tool) = live::tool_name(&request)
            && matches!(tool, "history_undo" | "history_redo" | "history_list")
        {
            match tool {
                "history_undo" | "history_redo" => {
                    let expected = request.params["arguments"]["expected_revision"].as_u64();
                    if expected.is_some_and(|revision| revision != session.revision()) {
                        live::fail_commit(
                            &mut response,
                            format!(
                                "revision conflict: expected {}, live project is {}; call project_info and retry",
                                expected.unwrap_or_default(),
                                session.revision()
                            ),
                        );
                        failed = true;
                    } else {
                        let before = if tool == "history_undo" {
                            session.undo_steps()
                        } else {
                            session.redo_steps()
                        };
                        if tool == "history_undo" {
                            session.undo();
                        } else {
                            session.redo();
                        }
                        let changed = if tool == "history_undo" {
                            session.undo_steps() < before
                        } else {
                            session.redo_steps() < before
                        };
                        let result = if tool == "history_undo" {
                            live::history_undo_result(changed)
                        } else {
                            live::history_redo_result(changed)
                        };
                        response = JsonRpcResponse::success(
                            request.id.clone().unwrap_or(Value::Null),
                            serde_json::to_value(result).unwrap_or_default(),
                        );
                        if changed {
                            committed = true;
                        }
                    }
                }
                "history_list" => {
                    let arguments = request.params["arguments"].clone();
                    let result = live::history_list_result(session.history_entries(), &arguments);
                    response = JsonRpcResponse::success(
                        request.id.clone().unwrap_or(Value::Null),
                        serde_json::to_value(result).unwrap_or_default(),
                    );
                }
                _ => unreachable!(),
            }
        } else if let Some(transaction) = transaction {
            match transaction {
                PreparedTransaction::Saved {
                    base_revision: base,
                } => {
                    if base == session.revision() {
                        session.mark_attached_saved();
                    } else {
                        live::fail_commit(
                            &mut response,
                            format!(
                                "save raced a live edit: the worker wrote a revision {base} snapshot, but the GUI is now revision {}; no GUI state was replaced. Re-read project_info and save again",
                                session.revision()
                            ),
                        );
                        failed = true;
                    }
                }
                PreparedTransaction::Edit {
                    base_revision: base,
                    state,
                    audio,
                } => match session.commit_attached_project(base, *state, audio, &operation) {
                    Ok(()) => {
                        committed = true;
                    }
                    Err(error) => {
                        live::fail_commit(
                            &mut response,
                            format!(
                                "revision conflict or invalid attached edit: {error}; no live project edit was committed. Call project_info and retry"
                            ),
                        );
                        failed = true;
                    }
                },
            }
        }

        let elapsed = elapsed_ms(queued);
        if committed {
            self.mcp.last_commit_ms = Some(elapsed);
            self.mcp.max_commit_ms = self.mcp.max_commit_ms.max(elapsed);
            self.mcp.commits += 1;
            self.publish_change(&client_id, &operation, Some(elapsed), session);
        } else {
            failed |= response_failed(&response);
        }
        add_attach_meta(
            &mut response,
            base_revision,
            session.revision(),
            elapsed,
            committed,
        );
        let entry = AiActivityEntry {
            timestamp: current_timestamp(),
            client_id: client_id.clone(),
            operation,
            outcome: if committed {
                format!("committed ({elapsed} ms)")
            } else if failed {
                "failed".into()
            } else {
                "ok".into()
            },
            queue_to_commit_ms: if committed { Some(elapsed) } else { None },
            committed,
        };
        self.activity_log.push(entry.clone());
        send_mcp_response(&original_response, response);

        if committed {
            Some(AiEvent::RevisionChanged(session.revision()))
        } else {
            Some(AiEvent::Activity(entry))
        }
    }

    fn publish_change(
        &mut self,
        origin: &str,
        operation: &str,
        queue_to_commit_ms: Option<u64>,
        session: &EditSession,
    ) {
        let summary = session.project_summary();
        self.last_publication = Some(summary_key(&summary));
        if let Some(host) = &self.host {
            host.publish(ProjectChange {
                origin: origin.into(),
                operation: operation.into(),
                summary,
                committed_at_ms: current_timestamp_ms(),
                queue_to_commit_ms,
            });
        }
    }
}

fn response_failed(response: &JsonRpcResponse) -> bool {
    response.error.is_some()
        || response
            .result
            .as_ref()
            .is_some_and(|result| result.get("isError").and_then(Value::as_bool) == Some(true))
}

/// Dispatch native typed requests directly into the live `EditSession`.
fn dispatch_control(
    session: &mut EditSession,
    tier: PermissionTier,
    request: &ControlRequest,
) -> ControlResponse {
    if !tier.allows(request.required_tier()) {
        return ControlResponse::error(
            "permission_denied",
            format!(
                "{} requires {:?} tier; call project_info, then ask the operator to raise the UI tier",
                request.operation_name(),
                request.required_tier()
            ),
        );
    }
    if let Some(expected) = request.expected_revision()
        && expected != session.revision()
    {
        return ControlResponse::error(
            "revision_conflict",
            format!(
                "expected revision {expected}, but the live project is {}; call project_info and retry with its revision",
                session.revision()
            ),
        );
    }

    match request {
        ControlRequest::ProjectInfo => ControlResponse::ProjectInfo {
            summary: Box::new(session.project_summary()),
        },
        ControlRequest::TrackList => {
            let tracks = session
                .tracks()
                .iter()
                .enumerate()
                .map(|(index, track)| TrackSummary {
                    id: track.id.to_string(),
                    name: track.name.clone(),
                    index,
                    gain: track.gain,
                    pan: track.pan,
                    muted: track.muted,
                    solo: track.solo,
                    armed: track.armed,
                    clip_count: track.clips.len(),
                })
                .collect();
            ControlResponse::TrackList { tracks }
        }
        ControlRequest::TrackAdd { name, .. } => match session.add_track(name) {
            Ok(track) => ControlResponse::TrackAdded {
                track: Box::new(track),
                revision: session.revision(),
            },
            Err(message) => ControlResponse::error("validation", message),
        },
        ControlRequest::ClipSplit {
            clip_id,
            split_secs,
            ..
        } => match session.split_clip_at(clip_id, *split_secs) {
            Ok(()) => ControlResponse::ClipSplit {
                revision: session.revision(),
            },
            Err(message) => ControlResponse::error("validation", message),
        },
        ControlRequest::Authenticate { .. } | ControlRequest::Mcp { .. } => ControlResponse::error(
            "bad_request",
            "authentication and MCP are handled outside the native project dispatcher",
        ),
        ControlRequest::Subscribe => ControlResponse::error(
            "bad_request",
            "change subscriptions are handled by the socket host",
        ),
    }
}
