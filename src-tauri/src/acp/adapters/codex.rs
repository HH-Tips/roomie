use std::collections::BTreeMap;
use std::path::Path;

use crate::acp::adapters::{AdapterContext, HarnessAdapter, SpawnSpec};
use crate::acp::types::{
    AdapterConnectionState, AgentCapabilities, AuthMethod, HarnessDescriptor, SessionCapabilities,
};
use crate::error::AppResult;

/// Harness #3: Codex (adapter ACP v1 `codex-acp` / configurabile).
pub struct CodexAdapter;

impl HarnessAdapter for CodexAdapter {
    fn id(&self) -> &str {
        "codex"
    }

    fn display_name(&self) -> &str {
        "Codex"
    }

    fn priority(&self) -> u8 {
        3
    }

    fn auth_hint(&self) -> Option<&str> {
        Some("Native `codex` login or OpenAI API key configured in Codex")
    }

    fn descriptor(&self) -> HarnessDescriptor {
        HarnessDescriptor {
            id: self.id().into(),
            display_name: self.display_name().into(),
            priority: self.priority(),
            command: "codex-acp".into(),
            args: vec![],
            supports_custom_models: false,
            state: AdapterConnectionState::Stopped,
            available: false,
            resolved_binary: None,
            auth_hint: self.auth_hint().map(str::to_string),
            capabilities: AgentCapabilities {
                protocol_version: 1,
                agent_name: Some("codex".into()),
                agent_version: None,
                supports_images: true,
                supports_mcp_http: false,
                session: SessionCapabilities {
                    load_session: true,
                    resume: true,
                    list: true,
                    close: true,
                    delete: false,
                    title: false,
                    fork: false,
                },
                auth_methods: vec![AuthMethod {
                    id: "codex-login".into(),
                    name: "Codex Auth".into(),
                    kind: "terminal-auth".into(),
                    description: Some("Native Codex CLI authentication".into()),
                    command: Some("codex login".into()),
                }],
            },
        }
    }

    fn spawn_spec(&self, _ctx: &AdapterContext, cwd: &Path) -> AppResult<SpawnSpec> {
        Ok(SpawnSpec {
            command: "codex-acp".into(),
            args: vec![],
            env: BTreeMap::new(),
            cwd: Some(cwd.to_string_lossy().into_owned()),
        })
    }

    fn resume_command(&self, _ctx: &AdapterContext, session_id: &str) -> String {
        format!(
            "codex resume {}",
            crate::platform::quote_shell_arg(session_id)
        )
    }
}
