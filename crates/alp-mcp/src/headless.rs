//! Headless stdio entry point used by the desktop binary (`--mcp`, 17.36).
//!
//! The desktop shell dispatches here before any GUI/tracing boot so stdout
//! stays pure JSON-RPC. The session is a real `ApiSession` over a dedicated
//! MCP workspace (same construction as the `alp-mcp` binary's main), at the
//! least-privilege Observe tier: headless contract probes and status reads
//! never mutate a user project.

use std::io::{BufRead, Write};
use std::path::Path;
use std::sync::{Arc, Mutex};

use alp_api::{ApiSession, AuditLogger, PermissionTier, WorkspaceSandbox};
use alp_core::{Project, ProjectPaths};

use crate::{JsonRpcRequest, JsonRpcResponse, McpServer};

/// Runs the stdio JSON-RPC loop until stdin closes. `workspace` is the
/// project directory the session opens (created when missing).
pub fn run_stdio(workspace: &Path) -> Result<(), Box<dyn std::error::Error>> {
    std::fs::create_dir_all(workspace)?;
    let proj_paths = ProjectPaths::new(workspace);
    proj_paths.ensure_layout()?;
    let project = match proj_paths.load() {
        Ok(p) => p,
        Err(_) => {
            let p = Project::new("MCP Session Project")?;
            proj_paths.save(&p)?;
            p
        }
    };
    let sandbox = WorkspaceSandbox::new([workspace])?;
    let audit = AuditLogger::new(workspace.join("audit.jsonl"))?;
    let session = ApiSession::new(
        project,
        proj_paths,
        PermissionTier::Observe,
        sandbox,
        audit,
        "starship-control",
    )?;
    let server = McpServer::new(Arc::new(Mutex::new(session)), PermissionTier::Observe);

    eprintln!("[ALP-MCP] Headless stdio loop initialized. Ready for JSON-RPC 2.0 messages.");
    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout().lock();
    for line in stdin.lock().lines() {
        let Ok(line) = line else {
            eprintln!("[ALP-MCP] stdin read error; exiting");
            break;
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        // Notifications (no `id`) get no response, per JSON-RPC.
        if serde_json::from_str::<serde_json::Value>(trimmed)
            .map(|value| value.get("id").is_none())
            .unwrap_or(false)
        {
            continue;
        }
        let response = match serde_json::from_str::<JsonRpcRequest>(trimmed) {
            Ok(req) => server.handle_request(req),
            Err(err) => JsonRpcResponse::error(
                serde_json::Value::Null,
                -32700,
                format!("Parse error: {err}"),
                None,
            ),
        };
        let json_out = serde_json::to_string(&response)?;
        writeln!(stdout, "{json_out}")?;
        stdout.flush()?;
    }
    eprintln!("[ALP-MCP] stdin closed; exiting");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn starship_hello_and_safe_call_work_at_observe_tier() {
        let dir = tempfile::tempdir().expect("tempdir");
        let proj_paths = ProjectPaths::new(dir.path());
        proj_paths.ensure_layout().expect("layout");
        let project = Project::new("Contract Test").expect("project");
        let sandbox = WorkspaceSandbox::new([dir.path()]).expect("sandbox");
        let audit = AuditLogger::new(dir.path().join("audit.jsonl")).expect("audit");
        let session = ApiSession::new(
            project,
            proj_paths,
            PermissionTier::Observe,
            sandbox,
            audit,
            "contract-test",
        )
        .expect("session");
        let server = McpServer::new(Arc::new(Mutex::new(session)), PermissionTier::Observe);

        let hello = server.handle_request(JsonRpcRequest {
            jsonrpc: "2.0".into(),
            id: Some(json!(1)),
            method: "starship/hello".into(),
            params: serde_json::Value::Null,
        });
        let result = hello.result.expect("hello result");
        assert_eq!(result["appId"], "alp");
        let tools = result["tools"].as_array().expect("tools array");
        assert!(!tools.is_empty());
        // Starship PluginTool compatibility: parameters + riskTier present.
        for tool in tools {
            assert!(
                tool.get("parameters").is_some(),
                "missing parameters: {tool}"
            );
            assert!(tool.get("riskTier").is_some(), "missing riskTier: {tool}");
        }

        // Safe read-only call with no required parameters.
        let call = server.handle_request(JsonRpcRequest {
            jsonrpc: "2.0".into(),
            id: Some(json!(2)),
            method: "tools/call".into(),
            params: json!({ "name": "project_info", "arguments": {} }),
        });
        let call_result = call.result.expect("call result");
        assert_eq!(
            call_result["isError"], false,
            "project_info failed: {call_result}"
        );
    }
}
