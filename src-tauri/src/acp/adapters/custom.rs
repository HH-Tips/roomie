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

fn resolve_env_placeholders(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(start) = rest.find("{env:") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 5..];
        if let Some(end) = after.find('}') {
            let var_name = after[..end].trim();
            if !var_name.is_empty() {
                if let Ok(val) = std::env::var(var_name) {
                    out.push_str(&val);
                }
            }
            rest = &after[end + 1..];
        } else {
            out.push_str(&rest[start..]);
            rest = "";
        }
    }
    out.push_str(rest);
    out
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

        let resolved_env = self
            .config
            .env
            .iter()
            .map(|(k, v)| (k.clone(), resolve_env_placeholders(v)))
            .collect();

        Ok(SpawnSpec {
            command: self.config.command.clone(),
            args: self.config.args.clone(),
            env: resolved_env,
            cwd: Some(cwd.to_string_lossy().into_owned()),
        })
    }

    fn resume_command(&self, _ctx: &AdapterContext, session_id: &str) -> String {
        let quoted_id = crate::platform::quote_shell_arg(session_id);
        if let Some(ref template) = self.config.resume_template {
            let normalized = template
                .replace("'{sessionId}'", "{sessionId}")
                .replace("\"{sessionId}\"", "{sessionId}");
            return normalized.replace("{sessionId}", &quoted_id);
        }
        format!(
            "{} --session {}",
            crate::platform::quote_shell_arg(&self.config.command),
            quoted_id
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    #[test]
    fn custom_adapter_validation_and_env_placeholder_resolution() {
        let mut env = BTreeMap::new();
        env.insert("SAFE_VAR".into(), "{env:ROOMIE_TEST_CUSTOM_ENV}".into());
        let valid = CustomAdapterConfig {
            id: "my-agent".into(),
            display_name: "My Agent".into(),
            command: "my-agent-acp".into(),
            args: vec!["--stdio".into()],
            env,
            resume_template: Some("my-agent --resume {sessionId}".into()),
        };
        assert!(valid.validate().is_ok());

        let mut reserved = valid.clone();
        reserved.id = "opencode".into();
        assert!(reserved.validate().is_err());

        let mut secret_env = valid.clone();
        secret_env
            .env
            .insert("TOKEN".into(), "sk-1234567890abcdef".into());
        assert!(secret_env.validate().is_err());

        assert!(
            resolve_env_placeholders("prefix-{env:PATH}-suffix").contains("prefix-")
        );
        assert_eq!(
            resolve_env_placeholders("literal-value"),
            "literal-value"
        );

        let quoted_tmpl = CustomAdapterConfig {
            resume_template: Some("my-agent --resume '{sessionId}'".into()),
            ..valid
        };
        let adapter = CustomAcpAdapter::new(quoted_tmpl);
        let ctx = AdapterContext {
            opencode_db_path: String::new(),
            opencode_config_content: None,
            ephemeral_secret_env: BTreeMap::new(),
        };
        let cmd = adapter.resume_command(&ctx, "x; id");
        assert!(!cmd.contains("''x;"), "unexpected quote breakout: {cmd}");
    }
}
