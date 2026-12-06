use super::*;
use alp_api::control::{CONTROL_PROTOCOL_VERSION, read_response, write_request};
use std::io::BufReader;
use std::os::unix::net::UnixStream;
use std::time::{Duration, Instant};

#[test]
fn test_ai_control_observe_tier_blocks_edits() {
    let mut session = EditSession::demo();
    let initial_tracks = session.tracks().len();
    let response = dispatch_control(
        &mut session,
        PermissionTier::Observe,
        &ControlRequest::TrackAdd {
            name: "BlockedTrack".into(),
            expected_revision: None,
        },
    );
    assert!(matches!(
        response,
        ControlResponse::Error { ref code, .. } if code == "permission_denied"
    ));
    assert_eq!(session.tracks().len(), initial_tracks);
}

#[test]
fn test_ai_control_edit_tier_adds_track_and_is_undoable() {
    let mut session = EditSession::demo();
    let initial_tracks = session.tracks().len();
    let revision = session.revision();
    let response = dispatch_control(
        &mut session,
        PermissionTier::Edit,
        &ControlRequest::TrackAdd {
            name: "AgentTrack".into(),
            expected_revision: Some(revision),
        },
    );
    assert!(matches!(response, ControlResponse::TrackAdded { .. }));
    assert_eq!(session.tracks().len(), initial_tracks + 1);
    assert_eq!(session.revision(), revision + 1);

    // Stale revision is rejected
    let stale = dispatch_control(
        &mut session,
        PermissionTier::Edit,
        &ControlRequest::TrackAdd {
            name: "StaleTrack".into(),
            expected_revision: Some(revision),
        },
    );
    assert!(matches!(
        stale,
        ControlResponse::Error { ref code, .. } if code == "revision_conflict"
    ));
    assert_eq!(session.tracks().len(), initial_tracks + 1);

    // Human/operator undo removes the AI track
    session.undo();
    assert_eq!(session.tracks().len(), initial_tracks);
}

#[test]
fn test_ai_control_manager_socket_lifecycle_and_tick() {
    let temp_dir = tempfile::tempdir().expect("tempdir");
    let mut manager = AiControlManager::default();
    let status = manager
        .start(temp_dir.path(), PermissionTier::Edit)
        .expect("start host");
    assert!(status.enabled);
    assert!(status.token.is_some());
    assert!(status.socket_path.is_some());

    let mut stream = UnixStream::connect(status.socket_path.unwrap()).expect("connect");
    stream
        .set_read_timeout(Some(Duration::from_secs(2)))
        .expect("read timeout");
    let mut reader = BufReader::new(stream.try_clone().expect("clone"));

    write_request(
        &mut stream,
        &ControlRequest::Authenticate {
            protocol_version: CONTROL_PROTOCOL_VERSION,
            token: status.token.unwrap(),
            client_id: "test-client".into(),
        },
    )
    .expect("write auth");

    // First response is approval required
    assert!(matches!(
        read_response(&mut reader).expect("approval"),
        Some(ControlResponse::ApprovalRequired { .. })
    ));

    let mut session = EditSession::demo();
    let deadline = std::time::Instant::now() + Duration::from_secs(3);
    let mut approved = false;
    while std::time::Instant::now() < deadline {
        let events = manager.tick(&mut session);
        if events.iter().any(
            |e| matches!(e, AiEvent::ApprovalRequired { client_id } if client_id == "test-client"),
        ) {
            approved = manager.respond_approval("test-client", ApprovalDecision::Session, true);
            break;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(approved, "client should be approved");

    // Read authenticated response
    assert!(matches!(
        read_response(&mut reader).expect("authenticated"),
        Some(ControlResponse::Authenticated { .. })
    ));

    // Send a ProjectInfo request
    write_request(&mut stream, &ControlRequest::ProjectInfo).expect("write info");
    let deadline = std::time::Instant::now() + Duration::from_secs(3);
    let mut got_info = false;
    while std::time::Instant::now() < deadline {
        let _ = manager.tick(&mut session);
        if let Ok(Some(ControlResponse::ProjectInfo { .. })) = read_response(&mut reader) {
            got_info = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(got_info, "should receive project info response");

    manager.stop("test complete");
    assert!(!manager.is_enabled());
}

#[test]
fn test_attached_mcp_full_catalog_and_tool_commit() {
    let temp_dir = tempfile::tempdir().expect("tempdir");
    let project_dir = temp_dir.path().join("saved_proj");
    let mut session = EditSession::open_or_demo(project_dir);
    let initial_tracks = session.tracks().len();
    let initial_undo = session.undo_steps();

    let mut trusted = BTreeSet::new();
    trusted.insert("mcp-agent".into());
    let mut manager = AiControlManager::new(trusted);
    let status = manager
        .start(temp_dir.path(), PermissionTier::Edit)
        .expect("start host");

    let mut stream = UnixStream::connect(status.socket_path.unwrap()).expect("connect");
    stream
        .set_read_timeout(Some(Duration::from_secs(5)))
        .expect("read timeout");
    let mut reader = BufReader::new(stream.try_clone().expect("clone"));

    // Authenticate trusted client (no interactive approval required)
    write_request(
        &mut stream,
        &ControlRequest::Authenticate {
            protocol_version: CONTROL_PROTOCOL_VERSION,
            token: status.token.unwrap(),
            client_id: "mcp-agent".into(),
        },
    )
    .expect("write auth");

    assert!(matches!(
        read_response(&mut reader).expect("auth response"),
        Some(ControlResponse::Authenticated { .. })
    ));

    let (responses_tx, responses_rx) = mpsc::channel();
    std::thread::spawn(move || {
        while let Ok(Some(resp)) = read_response(&mut reader) {
            if responses_tx.send(resp).is_err() {
                break;
            }
        }
    });

    fn call_mcp(
        stream: &mut UnixStream,
        rx: &Receiver<ControlResponse>,
        manager: &mut AiControlManager,
        session: &mut EditSession,
        req: JsonRpcRequest,
    ) -> JsonRpcResponse {
        write_request(
            stream,
            &ControlRequest::Mcp {
                message: serde_json::to_value(req).unwrap(),
                limits: Default::default(),
            },
        )
        .expect("write mcp");

        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let _ = manager.tick(session);
            match rx.try_recv() {
                Ok(ControlResponse::Mcp { response }) => {
                    return serde_json::from_value(response).expect("decode jsonrpc");
                }
                Ok(other) => panic!("unexpected response: {other:?}"),
                Err(TryRecvError::Empty) => {}
                Err(TryRecvError::Disconnected) => panic!("reader disconnected"),
            }
            assert!(Instant::now() < deadline, "call timed out");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    // 1. Test tools/list
    let list_resp = call_mcp(
        &mut stream,
        &responses_rx,
        &mut manager,
        &mut session,
        JsonRpcRequest {
            jsonrpc: "2.0".into(),
            id: Some(serde_json::json!(1)),
            method: "tools/list".into(),
            params: serde_json::json!({}),
        },
    );
    let tools = list_resp.result.unwrap()["tools"]
        .as_array()
        .unwrap()
        .clone();
    assert!(tools.len() > 4, "expected full MCP tool catalog");

    // 2. Test tools/call track_add
    let call_resp = call_mcp(
        &mut stream,
        &responses_rx,
        &mut manager,
        &mut session,
        JsonRpcRequest {
            jsonrpc: "2.0".into(),
            id: Some(serde_json::json!(2)),
            method: "tools/call".into(),
            params: serde_json::json!({
                "name": "track_add",
                "arguments": { "name": "AI MCP Synth Lead" }
            }),
        },
    );
    let result = call_resp.result.unwrap();
    assert_eq!(result["_meta"]["committed"], true);
    assert_eq!(session.tracks().len(), initial_tracks + 1);
    assert_eq!(session.undo_steps(), initial_undo + 1);
    assert_eq!(manager.status().commits, 1);

    // 3. Test history_undo via MCP
    let undo_resp = call_mcp(
        &mut stream,
        &responses_rx,
        &mut manager,
        &mut session,
        JsonRpcRequest {
            jsonrpc: "2.0".into(),
            id: Some(serde_json::json!(3)),
            method: "tools/call".into(),
            params: serde_json::json!({
                "name": "history_undo",
                "arguments": {}
            }),
        },
    );
    let undo_res = undo_resp.result.unwrap();
    assert_eq!(undo_res["structuredContent"]["undone"], true);
    assert_eq!(session.tracks().len(), initial_tracks);
    assert_eq!(session.undo_steps(), initial_undo);

    manager.stop("done");
}
