use std::collections::BTreeMap;
use std::path::Path;

use crate::acp::adapters::{AdapterContext, HarnessAdapter, SpawnSpec};
use crate::acp::types::{
    AdapterConnectionState, AgentCapabilities, AuthMethod, HarnessDescriptor, SessionCapabilities,
};
use crate::error::AppResult;

/// Harness #4: Claude Code (`claude-agent-acp` / `@agentclientprotocol/claude-agent-acp`).
pub struct ClaudeCodeAdapter;

impl HarnessAdapter for ClaudeCodeAdapter {
    fn id(&self) -> &str {
        "claude_code"
    }

    fn display_name(&self) -> &str {
        "Claude Code"
    }

    fn priority(&self) -> u8 {
        4
    }

    fn auth_hint(&self) -> Option<&str> {
        Some("Native `claude` login or Anthropic API key")
    }

    fn descriptor(&self) -> HarnessDescriptor {
        HarnessDescriptor {
            id: self.id().into(),
            display_name: self.display_name().into(),
            priority: self.priority(),
            command: "claude-agent-acp".into(),
            args: vec![],
            supports_custom_models: false,
            state: AdapterConnectionState::Stopped,
            available: false,
            resolved_binary: None,
            auth_hint: self.auth_hint().map(str::to_string),
            capabilities: AgentCapabilities {
                protocol_version: 1,
                agent_name: Some("claude-code".into()),
                agent_version: None,
                supports_images: true,
                supports_mcp_http: false,
                session: SessionCapabilities {
                    load_session: true,
                    resume: true,
                    list: true,
                    close: true,
                    delete: false,
                    title: true,
                    fork: true,
                },
                auth_methods: vec![AuthMethod {
                    id: "claude-login".into(),
                    name: "Claude Login".into(),
                    kind: "terminal-auth".into(),
                    description: Some("Native Claude Code authentication".into()),
                    command: Some("claude".into()),
                }],
            },
        }
    }

    fn spawn_spec(&self, _ctx: &AdapterContext, cwd: &Path) -> AppResult<SpawnSpec> {
        Ok(SpawnSpec {
            command: "claude-agent-acp".into(),
            args: vec![],
            env: BTreeMap::new(),
            cwd: Some(cwd.to_string_lossy().into_owned()),
        })
    }

    fn resume_command(&self, _ctx: &AdapterContext, session_id: &str) -> String {
        format!(
            "claude --resume {}",
            crate::platform::quote_shell_arg(session_id)
        )
    }
}
