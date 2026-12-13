//! Reusable Model Context Protocol server for Audio Labs Pro.
//!
//! Both the headless binary and the desktop attach bridge use this dispatcher;
//! attached operation never gets a reduced or separately maintained tool list.

mod coverage_ext_dispatch;
mod dispatch;
pub mod headless;
pub mod limits;
pub mod live;
mod macro_dispatch;
pub mod protocol;
pub mod server;
pub mod starship;
mod studio_dispatch;
pub mod tool_defs;
mod transport_dispatch;
mod transport_tools;

pub use protocol::{JsonRpcRequest, JsonRpcResponse, ToolCallResult};
pub use server::McpServer;
pub use starship::{
    StandaloneStarshipRunner, StarshipBridgeHandle, StarshipSessionRunner, build_alp_bridge,
    build_alp_bridge_with_runner, default_alp_project_root, serve_alp_starship_socket,
    serve_alp_starship_stdio,
};
pub use tool_defs::tools_for_tier;
