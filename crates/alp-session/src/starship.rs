//! Live desktop Starship Control bridge adapter for `EditSession`.

use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex};

use alp_api::{ApiSession, AuditLogger, PermissionTier, WorkspaceSandbox};
use alp_core::ProjectPaths;
use alp_mcp::{
    StarshipBridgeHandle, StarshipSessionRunner, default_alp_project_root,
    serve_alp_starship_socket, serve_alp_starship_stdio,
};
use serde_json::Value;

use crate::EditSession;

type RevisionHook = Box<dyn Fn(u64, bool) + Send + Sync>;

struct CachedDesktopApi {
    api: ApiSession,
    synced_live_revision: u64,
}

struct DesktopStarshipRunner {
    session: Arc<Mutex<EditSession>>,
    api_cache: Mutex<Option<CachedDesktopApi>>,
    on_revision: RevisionHook,
}

impl StarshipSessionRunner for DesktopStarshipRunner {
    fn run(
        &self,
        op: &mut dyn FnMut(&mut ApiSession) -> Result<Value, String>,
    ) -> Result<Value, String> {
        let (live_state, base_rev) = {
            let guard = self
                .session
                .lock()
                .map_err(|_| "Desktop edit session lock is poisoned".to_string())?;
            let state = guard.attached_project_state().unwrap_or_else(|| {
                let paths = ProjectPaths::new(default_alp_project_root());
                alp_api::AttachedProjectState {
                    project: guard.project().clone(),
                    paths,
                    revision: guard.revision(),
                    dirty: guard.is_dirty(),
                }
            });
            let rev = guard.revision();
            (state, rev)
        };

        let mut cache_guard = self
            .api_cache
            .lock()
            .map_err(|_| "Desktop Starship cache lock is poisoned".to_string())?;

        if let Some(cached) = cache_guard.as_mut() {
            if cached.synced_live_revision != base_rev {
                cached
                    .api
                    .rebase_attached(live_state.clone())
                    .map_err(|e| format!("Failed syncing desktop project state: {e}"))?;
                cached.synced_live_revision = base_rev;
            }
        } else {
            let sandbox = WorkspaceSandbox::new([live_state.paths.root()])
                .map_err(|e| format!("Sandbox init failed: {e}"))?;
            let audit = AuditLogger::new(live_state.paths.root().join("audit.jsonl"))
                .map_err(|e| format!("Audit log init failed: {e}"))?;
            let api = ApiSession::new(
                live_state.project.clone(),
                live_state.paths.clone(),
                PermissionTier::Export,
                sandbox,
                audit,
                "starship-desktop-bridge",
            )
            .map_err(|e| format!("API session init failed: {e}"))?;
            *cache_guard = Some(CachedDesktopApi {
                api,
                synced_live_revision: base_rev,
            });
        }

        let cached = cache_guard
            .as_mut()
            .ok_or_else(|| "API cache missing after initialization".to_string())?;
        let api_rev_before = cached.api.attached_state().revision;
        let result = op(&mut cached.api)?;
        let after_state = cached.api.attached_state();

        if after_state.revision != api_rev_before {
            let (new_rev, new_dirty) = {
                let mut guard = self
                    .session
                    .lock()
                    .map_err(|_| "Desktop edit session lock is poisoned".to_string())?;
                guard.commit_attached_project(
                    base_rev,
                    after_state,
                    HashMap::new(),
                    "starship_mcp",
                )?;
                (guard.revision(), guard.is_dirty())
            };
            cached.synced_live_revision = new_rev;
            (self.on_revision)(new_rev, new_dirty);
        }

        Ok(result)
    }
}

/// Starts the live desktop Starship UDS bridge (`alp.json` + `alp.sock`) backed
/// by `EditSession`.
pub fn start_starship_bridge(
    session: Arc<Mutex<EditSession>>,
    on_revision: impl Fn(u64, bool) + Send + Sync + 'static,
) -> Result<StarshipBridgeHandle, String> {
    let runner = Arc::new(DesktopStarshipRunner {
        session,
        api_cache: Mutex::new(None),
        on_revision: Box::new(on_revision),
    });
    serve_alp_starship_socket(runner)
}

/// Runs headless `--mcp` Starship stdio server against the specified project root.
pub fn serve_starship_stdio(project_root: &Path) -> Result<(), String> {
    serve_alp_starship_stdio(project_root)
}
