//! Modulo ACP v1: wrapper protocollo, registry adapter, client stdio e multiplexer sessioni.

pub mod adapters;
pub mod client;
pub mod manager;
pub mod mcp_http;
pub mod orchestrator;
pub mod orchestrator_mcp;
pub mod screen_mcp;
pub mod skills_mcp;
pub mod stream_coalescer;
pub mod types;

pub use manager::AcpManager;
pub use stream_coalescer::StreamEventCoalescer;
pub use orchestrator::{
    OrchestratorEvent, OrchestratorManager, OrchestratorMode, OrchestratorPhase, OrchestratorRole,
    OrchestratorRunStatus, ORCHESTRATOR_EVENT,
};
pub use orchestrator_mcp::{
    OrchestratorMcpBridge, BUILTIN_ORCHESTRATOR_MCP_ID, MCP_ORCHESTRATOR_SERVER_FLAG,
};
pub use screen_mcp::{ScreenCaptureBridge, MCP_SCREEN_SERVER_FLAG};
pub use skills_mcp::{
    SkillEntry, SkillsMcpBridge, SkillsOverview, BUILTIN_SKILLS_MCP_ID, MCP_SKILLS_SERVER_FLAG,
};
pub use types::{
    AcpStreamEvent, AdapterConnectionState, AgentCapabilities, AvailableCommand, ConfigOption,
    ContentBlock, CreateSessionResponse, CustomAdapterConfig, DiffBlock, HarnessDescriptor,
    PermissionDecision, PermissionRequestEvent, RuntimeInfo, SessionInfo, ToolCallRecord,
    ToolCallStatus, ACP_STREAM_EVENT,
};
