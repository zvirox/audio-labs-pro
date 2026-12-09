# Audio Labs Pro: Function Fix Plan (beta.10)

Reviewed: `origin/main` at `5505a16` (2026-12-08), 28 commits since `ff6248e`.
Method: read the repo code and ran the five `scripts/check-*.sh` guards (all pass). I did not run `cargo` or `npm`, and I did not launch the app, so everything below comes from reading code, not from running the app.

## 1. What the latest commits did

| Area | Result |
|---|---|
| Fake-data removal | `client.ts` sample records removed; start-up is an empty untitled project (`EditSession::empty`; `demo()` is `#[cfg(test)]` only); path inputs became native pickers; `check-no-placeholders.sh` added to CI; eval scripts isolated and a `--yes` cleanup helper added |
| UI | 3x3 launcher, then 6 hero + 3 compact cards; sidebar sub-menus; System Health page with 1 Hz `get_system_stats` (unavailable sensors show an em dash) |
| Releases | beta.8, beta.9, beta.10 |
| Guards | deps, docs, ui, file-length, no-placeholders all OK. `alp-mcp/src/tool_defs.rs` is 1,405 lines (limit 1,500) |

Good: the app no longer shows invented demo audio or names, and System Health reports real values.

## 2. Fake-data removal is incomplete

The guard only matches literal strings, so these slipped through:

| # | Where | Problem |
|---|---|---|
| F1 | `ipc/voice.ts` `createVoiceProfile` (used by `CloningConsentModal.tsx`) | Builds a `kind: 'cloned'` profile in a local array (`mockVoiceProfiles`) with `id: voice-<timestamp>`. There is no `create_voice_profile` command in the registered IPC list. The clone never exists and disappears on restart. The consent check runs only in the browser |
| F2 | `CapturesWorkspace.tsx` `handleToggleRecord` | "Record" fabricates a take with `peak_db: -1.2`, `rms_db: -16.4`, timestamp "This session". The input meter is `sin(Date.now())`. No record command exists in the IPC list |
| F3 | `ipc/ai.ts`, `session.ts`, `timeline.ts`, `transport.ts`, `voice.ts` | Browser mock state is still inline (`mockAiStatus`, `mockTimeline` with `Math.random()` noise, `mockTransport`). They are gated by `isTauriEnvironment()`, but the earlier plan said to move them to `ipc/mock/` and that directory does not exist. `voice.ts` also swallows `invoke` errors and falls back to the mock list |
| F4 | `trigger_demo_edit`, `get_benchmark_1hour_peaks` | Still registered in the shipped IPC. I did not check callers |
| F5 | `DockedPlayer.tsx` | The Record button toggles local state only |
| F6 | `ModelsWorkspace.tsx` | The "Offline Enforcement" toggle is local React state. It is not saved and not sent to `ModelManager`. "Fast (Lightweight)" is a hardcoded fallback |

## 3. Functional problems you reported: root causes

### A. Model catalogue has no Download or Remove
- The backend already has everything: `ModelDownloader` (resumable `.part` files, SHA-256, license and offline gates), `ModelManager::accept_license`, `::remove`, `::set_offline`. The CLI uses them.
- The desktop registers only `get_model_catalogue` and `verify_model_integrity_cmd`. The page has only "Verify Hash", and its text says to place files manually.
- **Workaround today** (if `alp-cli` is installed; it is in `nfpm.yaml`): `alp-cli model list`, then `alp-cli model accept-license <id>`, then `alp-cli model download <id>`. Check exact flags with `alp-cli model --help`. Files go to `<data>/models/<id>/`, which is `~/.local/share/alp/models/<id>/` unless `XDG_DATA_HOME` or `ALP_DATA_HOME` is set. Then press "Verify Hash" in the app.
- **Remove:** `ModelManager::remove` exists but is not exposed. Today you can only delete the model folder by hand.

### B. 32 voices but no way to test them
- The library list is real (`get_voice_profiles`). The ▶ button and "Synthesize Test Take" call `desktop_tts_synthesize`, which renders a WAV in a throwaway session under `<tmp>/alp-desktop-ops/`. The UI only shows "Rendered X s … -> /tmp/….wav".
- Nothing plays that file. There is no audio element and no asset protocol (the CSP is now strict, with no `media-src`). There is no preview-player command, and the docked player drives only the project timeline.
- Generate workspace take ▶ is `setTimeout(1200 ms)` swapping an icon. It never plays audio.
- Rendered takes live in `/tmp`, so they are lost on reboot. There is no delete, no save to the project, and no "add to timeline".

### C. Player has no remove button, and the app has no way to open, import or export audio
- `DockedPlayer` has no eject or clear control and no "now playing" source. It can only play the project timeline.
- The registered IPC list has timeline edit commands but no project new, open, save or close, no import-audio command, and no export or render-mix command. Those exist only as MCP tools (`project_open`, `project_save`, `export_audio`).
- Since start-up became an empty project, a user has no way to put audio on the timeline from the UI. Cleaning the demo data exposed this gap.
- Many `invoke` calls use `catch {}` and hide errors.

## 4. Fix plan

Order matters: P0 and P1 first, because the app is not usable without them.

### P0: Trust and cleanup (size S)
1. Remove F1: wire cloning to a real `create_voice_profile` backend command that stores the consent record. Until that exists, disable "Clone" with a one-line reason. Never create a local fake.
2. Remove F2: disable the Record button in Captures until P3. Delete the fabricated take, the sine meter and the hardcoded dB values.
3. Move all browser mocks into `frontend/src/ipc/mock/`, loaded only when `import.meta.env.DEV` is true and Tauri is absent. Confirm they are not in `dist/` with a bundle grep.
4. Remove `trigger_demo_edit` and `get_benchmark_1hour_peaks` from the registered commands (or gate them behind `cfg(debug_assertions)`) after checking callers.
5. Replace silent `catch {}` fallbacks with visible error notices.
6. Extend `check-no-placeholders.sh`: fail on `mock[A-Z]` declarations outside `ipc/mock/`, `Math.random(`, `peak_db: -`, and `Date.now()` used to build ids for records shown as real data.
7. Fix F5 (remove or wire the player Record button) and F6 (persist the offline setting through the model manager; remove the hardcoded tier).

**Done when:** no UI action creates data the backend does not hold, and the guard fails on a re-introduced mock.

### P1: Core audio loop (size M, the biggest user impact)
1. **Project lifecycle IPC:** new, open (picker), save, save as, recent list, close. The app reopens the last project or its autosave at start-up. Wire to the existing `alp-session` and `alp-api` project operations.
2. **Import audio** to the timeline (picker or drag-drop), using the existing conversion and import code. Add an Export or Render action (WAV and FLAC) to the Multitrack page.
3. **Preview player in the backend**, separate from the project timeline:
   - Commands: `preview_load(path)`, `preview_play`, `preview_pause`, `preview_stop`, `preview_seek`, `preview_clear`, plus a state/meter event.
   - Use the engine's output path so device routing and meters match the rest of the app.
   - The docked player gets a source chip ("Project" or the preview file name) with an × button that clears the preview and returns to the project. Keep the play/stop/seek controls.
   - I chose this over the webview `<audio>` tag because WebKitGTK needs GStreamer WAV support and a `media-src`/asset-protocol setup under the strict CSP; it also would not use the app's output device.
4. **Voice audition:** every voice ▶ renders if needed, then loads and plays through the preview player. Show a clear loading state and a clear error if synthesis or the speech model fails. Stop any previous preview before starting a new one.
5. **Takes:** save rendered takes under `<data>/takes/` (not `/tmp`), list them in Generate, with Play, Delete, "Add to timeline" and "Reveal file". Remove the fake `setTimeout` play.

**Done when:** from an empty app you can import a file, play it, remove it from the player, save the project, and export it. Pressing ▶ on any library voice audibly plays a line.

### P2: Models: download, remove, manage (size M)
1. IPC commands: `model_accept_license(id)`, `model_download(id)` (with progress events and cancel), `model_remove(id)`, `model_set_offline(bool)` (persisted), `model_storage_info()` (path, free space).
2. Catalogue card states: Not installed → Download (shows size and license first) → Downloading (progress, Cancel) → Installed (Verify, Remove) → Corrupt (Re-download). Built-in models show "Built-in", no actions.
3. Offline mode really blocks the downloader (the backend already refuses). The disabled Download button explains why in one line.
4. Remove asks for confirmation and shows the freed size. Refuse to remove a model that is in use, or stop the worker first.
5. Show the storage folder with an "Open folder" button. Fix the card text that says to place files manually.
6. The same actions appear wherever a model is required (for example, when TTS or clone is not ready, show a "Set up" action that opens the right model).

**Done when:** a fresh install can download, verify, use and remove a model without a terminal, and a failed or cancelled download resumes.

### P3: Real recording (size M)
Add record start and stop commands over the engine's existing capture path (chunked spool, recovery ledger). Real input meters through the existing meter stream. Takes list built from real files in the project. Remove the fake UI from P0 only when this lands.
**Done when:** a recorded take plays back, appears on the timeline, and survives a forced kill (recovery already exists in the engine; keep the existing soak/recover tests).

### P4: Voice library management (size S–M)
Delete, rename and duplicate profile; import and export `.alpvoice` bundles (the README promises drop-on-window); a visible "Built-in vs yours" split. Real cloning with consent stored in the profile (builds on P0.1). Do not filter any profile by name in the UI.

### P5: Prevent regressions (size S)
1. A script that lists every `invoke('<name>')` in `frontend/src/ipc` and fails if the name is not in `generate_handler!`.
2. A dead-control check: every `<Button>` has an `onClick`, a `disabled` reason, or is a submit.
3. A first-run smoke checklist (empty app → import → play → clear → export; download → remove a model; audition a voice) in `docs/`, run before each release tag. Automate it later with `tauri-driver`.

## 5. Agent prompts

Run them in order. Do not combine P0 with P1.

### Prompt A: P0
```text
TASK: Implement Phase P0 from FUNCTION_FIX_PLAN.md (put the file in the repo root first). Branch fix/p0-trust-cleanup, one commit per numbered item, no push or tag.

Read first: AGENTS.md, frontend/src/ipc/*.ts, frontend/src/workspaces/{CapturesWorkspace,CloningConsentModal,ModelsWorkspace}.tsx, frontend/src/layout/DockedPlayer.tsx, crates/alp-desktop/src/main.rs, scripts/check-no-placeholders.sh.

Do items P0.1 to P0.7 exactly as written. Rules:
- No fake or local-only data may be shown as real. If a backend command does not exist, disable the control with a one-line reason; do not invent a front-end stand-in.
- Do not add new backend features in this task except the minimal create_voice_profile command if the existing alp-voice profile store and consent API already support it; otherwise disable Clone and report it.
- Keep locked UI tokens and copy budgets (DESIGN.md).
- Update docs/modules pages and AGENTS.md in the same commits.

Verify and paste real output: cargo fmt/clippy/test, npm check:linear/test/build, scripts/check-*.sh, plus a bundle grep proving frontend/dist contains none of: mockVoiceProfiles, mockTimeline, Math.random, peak_db: -1.2.
Final report max 25 lines: per item what changed, anything unverified.
```

### Prompt B: P1
```text
TASK: Implement Phase P1 from FUNCTION_FIX_PLAN.md. Branch feat/p1-audio-loop, one commit per numbered item, no push or tag. Start only after P0 is merged.

Read first: AGENTS.md, docs/architecture/ARCHITECTURE.md, crates/alp-session/src/{session,transport,studio_bridges}.rs, crates/alp-api/src/{project_ops,export_ops,media}.rs, crates/alp-engine (play_scene_live), crates/alp-desktop/src/*.rs, frontend/src/layout/DockedPlayer.tsx, frontend/src/hooks/useTransport.ts, VoicesWorkspace.tsx, GenerateWorkspace.tsx.

Implement P1.1 to P1.5. Constraints:
- Real-time rules from AGENTS.md: no allocation, locks or logging in the audio callback; decode and synthesis stay off it.
- Preview player is independent of the project transport and must never mutate the project. Starting a preview stops project playback and vice versa.
- Reuse existing session/api code for open, save, import and export; do not duplicate logic in alp-desktop. IPC errors are typed DTOs shown to the user.
- No fake or placeholder data. Empty states are one line plus one action.
- Document every new command in docs/modules and docs/USER_GUIDE.md, and add it to the P5 handler check.

Verify: cargo fmt/clippy/test, npm check:linear/test/build, scripts/check-*.sh. If you cannot run the app with an audio device, say so and list which items are unverified (playback, device routing). Add unit tests for preview state transitions and for project open/save round trips.
Final report max 30 lines.
```

### Prompt C: P2
```text
TASK: Implement Phase P2 (Models) from FUNCTION_FIX_PLAN.md. Branch feat/p2-model-manager, one commit per numbered item, no push or tag. Start after P1.

Read first: crates/alp-voice/src/{manager,download,model}.rs, crates/alp-cli/src/commands/voice.rs (model_download, accept-license), crates/alp-session/src/studio_bridges.rs, crates/alp-desktop/src/{main,studio_commands}.rs, frontend/src/workspaces/ModelsWorkspace.tsx, frontend/src/ipc/voice.ts.

Implement P2.1 to P2.6 by calling the existing ModelDownloader and ModelManager. Constraints:
- Run downloads on a worker thread; progress and completion as events; support cancel; resumable .part files are already implemented, do not change them.
- Downloads only start from an explicit user click after the license and size are shown. Offline mode blocks them in the backend, not just in the UI. No silent network traffic.
- Remove must refuse built-in models and models in use, and delete only inside the models directory (path-traversal safe).
- No fake progress or sizes: all values come from the manifest or the downloader.

Verify: cargo fmt/clippy/test (add tests for offline refusal, cancel, remove-in-use), npm check:linear/test/build, scripts/check-*.sh. A real download needs network; if you cannot run one, say so and test with the existing mock ByteSource in download.rs.
Final report max 25 lines.
```

## 6. Open questions for the owner
- Is "no remove button on the player" meant as "clear the loaded file" (as I assumed), or "delete the clip from the project"? Both are covered, but the UI differs.
- Should a downloaded model be removable while the daemon has it loaded? The plan refuses; say if you want auto-unload instead.
- Cloning: the plan disables Clone until a real backend command stores consent. Say if you want it kept visible but disabled, or hidden.
