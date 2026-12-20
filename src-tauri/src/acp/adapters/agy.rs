use std::collections::BTreeMap;
use std::path::Path;

use crate::acp::adapters::{AdapterContext, HarnessAdapter, SpawnSpec};
use crate::acp::types::{
    AdapterConnectionState, AgentCapabilities, AuthMethod, HarnessDescriptor, SessionCapabilities,
};
use crate::error::AppResult;

/// Harness #2: Antigravity CLI (`agy acp --stdio`).
///
/// Capability e `authMethods` verificati rispetto al handshake `initialize`
/// di Antigravity ACP Server v1.6.0.
pub struct AgyAdapter;

impl HarnessAdapter for AgyAdapter {
    fn id(&self) -> &str {
        "agy"
    }

    fn display_name(&self) -> &str {
        "Antigravity CLI"
    }

    fn priority(&self) -> u8 {
        2
    }

    fn auth_hint(&self) -> Option<&str> {
        Some("agy acp --login (Google OAuth, Gemini API key, or Agent Platform)")
    }

    fn descriptor(&self) -> HarnessDescriptor {
        HarnessDescriptor {
            id: self.id().into(),
            display_name: self.display_name().into(),
            priority: self.priority(),
            command: "agy".into(),
            args: vec!["acp".into(), "--stdio".into()],
            supports_custom_models: false,
            state: AdapterConnectionState::Stopped,
            available: false,
            resolved_binary: None,
            auth_hint: self.auth_hint().map(str::to_string),
            capabilities: AgentCapabilities {
                protocol_version: 1,
                agent_name: Some("Antigravity ACP Server".into()),
                agent_version: Some("1.6.0".into()),
                supports_images: true,
                supports_mcp_http: true,
                session: SessionCapabilities {
                    load_session: true,
                    resume: true,
                    list: true,
                    close: true,
                    delete: false,
                    title: false,
                    fork: true,
                },
                auth_methods: vec![
                    AuthMethod {
                        id: "oauth-personal".into(),
                        name: "Continue with Google".into(),
                        kind: "terminal-auth".into(),
                        description: Some("Log in with your Google account".into()),
                        command: Some("agy acp --login".into()),
                    },
                    AuthMethod {
                        id: "gemini-api-key".into(),
                        name: "Gemini API key".into(),
                        kind: "api-key".into(),
                        description: Some("Use an API key with Gemini Developer API".into()),
                        command: None,
                    },
                    AuthMethod {
                        id: "agent-platform".into(),
                        name: "Gemini Enterprise Agent Platform".into(),
                        kind: "adc".into(),
                        description: Some(
                            "Use Gemini Enterprise Agent Platform with Application Default Credentials"
                                .into(),
                        ),
                        command: None,
                    },
                ],
            },
        }
    }

    fn spawn_spec(&self, _ctx: &AdapterContext, cwd: &Path) -> AppResult<SpawnSpec> {
        let cwd_str = cwd.to_string_lossy().into_owned();
        Ok(SpawnSpec {
            command: "agy".into(),
            args: vec![
                "acp".into(),
                "--stdio".into(),
                "--add-dir".into(),
                cwd_str.clone(),
            ],
            env: BTreeMap::new(),
            cwd: Some(cwd_str),
        })
    }

    fn resume_command(&self, _ctx: &AdapterContext, session_id: &str) -> String {
        format!(
            "agy --conversation {}",
            crate::platform::quote_shell_arg(session_id)
        )
    }
}
