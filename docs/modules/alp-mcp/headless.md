# `alp-mcp::headless`

## Purpose

Headless stdio entry point behind the desktop binary's `--mcp` flag
(Starship Control contract, task 17.36). The desktop shell dispatches here
before any GUI or tracing boot so stdout stays pure JSON-RPC; the session
is a real `ApiSession` at the least-privilege Observe tier over a dedicated
MCP workspace (never a user project).

## Public API

- `run_stdio(workspace) -> Result<(), Box<dyn Error>>` — builds the session
  exactly like the `alp-mcp` binary's `main` (layout, load-or-create
  project, sandbox, audit log), then loops over stdin lines dispatching
  through `McpServer::handle_request`. Notifications (no `id`) get no
  response; diagnostics go to stderr only.
- `alp_session::run_headless_mcp_server(workspace)` — facade re-exported
  through `alp-session` because dependency law allows `alp-desktop` to
  depend only on `alp-session` (`scripts/check-deps.sh`).

## Data flow

1. `audio-labs-pro --mcp` (desktop `main.rs`) resolves the MCP workspace
   under `$XDG_DATA_HOME/audio-labs-pro/mcp-workspace` and calls the facade.
2. `run_stdio` opens/creates the session project there and serves
   `initialize`, `starship/hello`, `tools/list`, `tools/call`, resources
   and prompts until stdin closes.

## Allowed dependencies

`alp-api`, `alp-core` (session/project/sandbox/audit construction, same as
the `alp-mcp` binary), plus `std` only for the loop itself. Reached from
`alp-desktop` exclusively through the `alp-session` facade
(`scripts/check-deps.sh` dependency directions).

## Threading / real-time notes

Single-threaded blocking read loop on the calling thread; no audio-thread
interaction exists headless (no engine is started). The session mutex is
the same one the `alp-mcp` binary uses; tool dispatch may block the loop
for the configured call budget, after which the server reports
`over_budget` instead of a fabricated success.

## Error handling

Session-construction failures propagate as `Box<dyn Error>` to the desktop
dispatcher, which prints to stderr and exits non-zero before any JSON-RPC
is emitted. Per-line parse failures answer `-32700` with a null id;
notifications (no `id`) are silently skipped. Nothing is written to stdout
except JSON-RPC responses.

## Testing

- `headless::tests::starship_hello_and_safe_call_work_at_observe_tier` —
  real session in a temp workspace: hello shape, PluginTool-compatible
  `parameters`/`riskTier` on every tool, and a real `project_info` call.
- External contract: `cargo xtask app-contract alp --binary <desktop build>`
  from Starship Control (handshake + tools/list + safe call over stdio).

## Known limits

- Observe tier only: mutating/export tools are not advertised headless.
  The GUI attach bridge remains the full-fidelity surface.
- One client per process; stdin EOF ends the session (the desktop GUI is
  never started in this mode).
