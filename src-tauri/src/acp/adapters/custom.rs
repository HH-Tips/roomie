use std::path::Path;

use crate::acp::adapters::{AdapterContext, HarnessAdapter, SpawnSpec};
use crate::acp::types::{
    AdapterConnectionState, AgentCapabilities, CustomAdapterConfig, HarnessDescriptor,
    SessionCapabilities,
};
use crate::error::{AppError, AppResult};

/// Harness #5: Adapter ACP v1 generico (`command + args + env`), configurato esplicitamente dall'utente.
pub struct CustomAcpAdapter {
    config: CustomAdapterConfig,
}

impl CustomAcpAdapter {
    pub fn new(config: CustomAdapterConfig) -> Self {
        Self { config }
    }
}

impl HarnessAdapter for CustomAcpAdapter {
    fn id(&self) -> &str {
        &self.config.id
    }

    fn display_name(&self) -> &str {
        &self.config.display_name
    }

    fn priority(&self) -> u8 {
        5
    }

    fn descriptor(&self) -> HarnessDescriptor {
        HarnessDescriptor {
            id: self.config.id.clone(),
            display_name: self.config.display_name.clone(),
            priority: self.priority(),
            command: self.config.command.clone(),
            args: self.config.args.clone(),
            supports_custom_models: false,
            state: AdapterConnectionState::Stopped,
            available: false,
            resolved_binary: None,
            auth_hint: None,
            capabilities: AgentCapabilities {
                protocol_version: 1,
                agent_name: Some(self.config.id.clone()),
                agent_version: None,
                supports_images: false,
                supports_mcp_http: false,
                session: SessionCapabilities {
                    load_session: false,
                    resume: false,
                    list: false,
                    close: true,
                    delete: false,
                    title: false,
                    fork: false,
                },
                auth_methods: vec![],
            },
        }
    }

    fn spawn_spec(&self, _ctx: &AdapterContext, cwd: &Path) -> AppResult<SpawnSpec> {
        if self.config.command.trim().is_empty() {
            return Err(AppError::Validation(
                "comando dell'adapter custom non può essere vuoto".into(),
            ));
        }

        Ok(SpawnSpec {
            command: self.config.command.clone(),
            args: self.config.args.clone(),
            env: self.config.env.clone(),
            cwd: Some(cwd.to_string_lossy().into_owned()),
        })
    }

    fn resume_command(&self, _ctx: &AdapterContext, session_id: &str) -> String {
        let quoted_id = crate::platform::quote_shell_arg(session_id);
        if let Some(ref template) = self.config.resume_template {
            return template.replace("{sessionId}", &quoted_id);
        }
        format!(
            "{} --session {}",
            crate::platform::quote_shell_arg(&self.config.command),
            quoted_id
        )
    }
}
