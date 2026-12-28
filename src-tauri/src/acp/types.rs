//! Tipi ACP v1 (JSON-RPC su stdio) condivisi tra client, adapter e IPC frontend.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

use crate::providers::BootstrapCheckResult;

/// Versione protocollo contratto v1.
pub const ACP_PROTOCOL_VERSION: u32 = 1;

/// Nome canale eventi Tauri per lo streaming ACP v1 in tempo reale.
pub const ACP_STREAM_EVENT: &str = "roomie://acp-stream";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SessionCapabilities {
    #[serde(default)]
    pub load_session: bool,
    #[serde(default)]
    pub resume: bool,
    #[serde(default)]
    pub list: bool,
    #[serde(default)]
    pub close: bool,
    #[serde(default)]
    pub delete: bool,
    #[serde(default)]
    pub title: bool,
    #[serde(default)]
    pub fork: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AuthMethod {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub command: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AgentCapabilities {
    #[serde(default)]
    pub protocol_version: u32,
    #[serde(default)]
    pub agent_name: Option<String>,
    #[serde(default)]
    pub agent_version: Option<String>,
    #[serde(default)]
    pub supports_images: bool,
    #[serde(default)]
    pub supports_mcp_http: bool,
    #[serde(default)]
    pub session: SessionCapabilities,
    #[serde(default)]
    pub auth_methods: Vec<AuthMethod>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigOptionChoice {
    pub value: String,
    pub label: String,
    #[serde(default)]
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigOption {
    pub id: String,
    pub label: String,
    pub category: String,
    pub current_value: String,
    pub options: Vec<ConfigOptionChoice>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AvailableCommand {
    pub name: String,
    pub description: String,
    #[serde(default)]
    pub input_hint: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ContentBlock {
    Text {
        text: String,
    },
    Image {
        data: String,
        #[serde(rename = "mimeType")]
        mime_type: String,
    },
    ResourceLink {
        uri: String,
        name: String,
        #[serde(rename = "mimeType", default)]
        mime_type: Option<String>,
    },
    Resource {
        uri: String,
        text: String,
        #[serde(rename = "mimeType", default)]
        mime_type: Option<String>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolCallStatus {
    Pending,
    InProgress,
    Completed,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffBlock {
    pub path: String,
    pub old_text: Option<String>,
    pub new_text: Option<String>,
    pub unified: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolCallRecord {
    pub tool_call_id: String,
    pub title: String,
    pub kind: String,
    pub status: ToolCallStatus,
    #[serde(default)]
    pub command: Option<String>,
    #[serde(default)]
    pub output: Option<String>,
    #[serde(default)]
    pub diff: Option<DiffBlock>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PermissionDecision {
    AllowOnce,
    AllowAlways,
    RejectOnce,
    RejectAlways,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionRequestEvent {
    pub request_id: String,
    pub session_id: String,
    #[serde(default)]
    pub harness_id: Option<String>,
    pub tool_call_id: String,
    pub title: String,
    pub description: String,
    pub kind: String,
    #[serde(default)]
    pub command: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AdapterConnectionState {
    Stopped,
    Starting,
    Connected,
    AuthRequired,
    Disconnected,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessDescriptor {
    pub id: String,
    pub display_name: String,
    pub priority: u8,
    pub command: String,
    pub args: Vec<String>,
    pub supports_custom_models: bool,
    pub state: AdapterConnectionState,
    #[serde(default)]
    pub available: bool,
    #[serde(default)]
    pub resolved_binary: Option<String>,
    pub auth_hint: Option<String>,
    pub capabilities: AgentCapabilities,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSessionResponse {
    pub session_id: String,
    pub harness_id: String,
    pub cwd: String,
    #[serde(default)]
    pub config_options: Vec<ConfigOption>,
    #[serde(default)]
    pub available_commands: Vec<AvailableCommand>,
    pub capabilities: AgentCapabilities,
    #[serde(default)]
    pub bootstrap_check: Option<BootstrapCheckResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeInfo {
    pub default_cwd: String,
    pub opencode_db_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub session_id: String,
    pub harness_id: String,
    pub title: String,
    pub cwd: String,
    pub created_at: u64,
    pub updated_at: u64,
    pub is_running: bool,
    pub disconnected: bool,
    pub unread: bool,
    #[serde(default)]
    pub config_options: Vec<ConfigOption>,
    #[serde(default)]
    pub available_commands: Vec<AvailableCommand>,
}

/// Configurazione di un adapter ACP v1 generico definito dall'utente.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomAdapterConfig {
    pub id: String,
    pub display_name: String,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    #[serde(default)]
    pub resume_template: Option<String>,
}

impl CustomAdapterConfig {
    /// Valida ID, comando e variabili d'ambiente (no segreti in chiaro).
    pub fn validate(&self) -> crate::error::AppResult<()> {
        use crate::error::AppError;

        let id = self.id.trim();
        if id.is_empty()
            || !id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return Err(AppError::Validation(
                "ID adapter custom non valido: usa solo lettere, numeri, '-' o '_'.".into(),
            ));
        }
        if matches!(
            id.to_ascii_lowercase().as_str(),
            "opencode" | "agy" | "codex" | "claude_code"
        ) {
            return Err(AppError::Validation(format!(
                "L'ID '{id}' è riservato agli harness integrati."
            )));
        }
        if self.display_name.trim().is_empty() {
            return Err(AppError::Validation(
                "Inserisci un nome visualizzato per l'adapter custom.".into(),
            ));
        }
        if self.command.trim().is_empty() {
            return Err(AppError::Validation(
                "Inserisci un comando per l'adapter custom.".into(),
            ));
        }
        for (key, value) in &self.env {
            if key.trim().is_empty() {
                return Err(AppError::Validation(
                    "Le chiavi delle variabili d'ambiente dell'adapter non possono essere vuote."
                        .into(),
                ));
            }
            if !strip_env_placeholders(value)
                .trim()
                .is_empty()
                && !crate::context::scan_secrets(&strip_env_placeholders(value)).is_empty()
            {
                return Err(AppError::Validation(format!(
                    "La variabile '{}' sembra contenere un segreto in chiaro: usa un riferimento {{env:VAR_NAME}}.",
                    key.trim()
                )));
            }
        }
        Ok(())
    }
}

/// Rimuove i soli token validi `{env:VAR_NAME}` lasciando invariato il resto del testo
/// così da impedire bypass dello scanner anti-segreti tramite placeholder combinati.
pub fn strip_env_placeholders(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(start) = rest.find("{env:") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 5..];
        if let Some(end) = after.find('}') {
            let var_name = &after[..end];
            let valid_var = !var_name.is_empty()
                && var_name
                    .bytes()
                    .enumerate()
                    .all(|(i, b)| {
                        b.is_ascii_alphabetic() || b == b'_' || (i > 0 && b.is_ascii_digit())
                    });
            if valid_var {
                out.push(' ');
            } else {
                out.push_str(&rest[start..start + 5 + end + 1]);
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

/// Risolve i riferimenti `{env:VAR_NAME}` dalle variabili d'ambiente del processo a runtime.
pub fn resolve_env_placeholders_runtime(raw: &str) -> String {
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

/// Identificativo riservato del server MCP built-in `roomie-screen`.
pub const BUILTIN_SCREEN_MCP_ID: &str = "roomie-screen";

fn default_mcp_enabled() -> bool {
    true
}

/// Tipo di trasporto supportato per i server MCP configurati dall'utente.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum McpServerTransport {
    Stdio,
    Http,
}

/// Configurazione di un server MCP aggiunto dall'utente (persistita in `config.toml`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerConfig {
    pub id: String,
    pub transport: McpServerTransport,
    #[serde(default = "default_mcp_enabled")]
    pub enabled: bool,
    #[serde(default)]
    pub command: Option<String>,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
}

impl McpServerConfig {
    /// Valida campi, ID e trasporto di un server MCP utente.
    pub fn validate(&self) -> crate::error::AppResult<()> {
        use crate::error::AppError;

        let id = self.id.trim();
        if id.is_empty()
            || !id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return Err(AppError::Validation(
                "ID server MCP non valido: usa solo lettere, numeri, '-' o '_'.".into(),
            ));
        }
        if id.eq_ignore_ascii_case(BUILTIN_SCREEN_MCP_ID)
            || id.eq_ignore_ascii_case(crate::acp::skills_mcp::BUILTIN_SKILLS_MCP_ID)
            || id.eq_ignore_ascii_case(crate::acp::orchestrator_mcp::BUILTIN_ORCHESTRATOR_MCP_ID)
        {
            return Err(AppError::Validation(format!(
                "L'ID '{id}' è riservato a Roomie MCP."
            )));
        }

        match self.transport {
            McpServerTransport::Stdio => {
                let cmd = self.command.as_deref().map(str::trim).unwrap_or("");
                if cmd.is_empty() {
                    return Err(AppError::Validation(
                        "Inserisci un comando per il server MCP stdio.".into(),
                    ));
                }
                for (key, value) in &self.env {
                    if key.trim().is_empty() {
                        return Err(AppError::Validation(
                            "Le chiavi delle variabili d'ambiente MCP non possono essere vuote."
                                .into(),
                        ));
                    }
                    let stripped = strip_env_placeholders(value);
                    if !stripped.trim().is_empty()
                        && !crate::context::scan_secrets(&stripped).is_empty()
                    {
                        return Err(AppError::Validation(format!(
                            "La variabile d'ambiente MCP '{}' sembra contenere un segreto in chiaro: usa un riferimento {{env:VAR_NAME}}.",
                            key.trim()
                        )));
                    }
                }
            }
            McpServerTransport::Http => {
                let raw_url = self.url.as_deref().map(str::trim).unwrap_or("");
                if raw_url.is_empty() {
                    return Err(AppError::Validation(
                        "Inserisci un URL valido per il server MCP HTTP.".into(),
                    ));
                }
                let parsed = url::Url::parse(raw_url)
                    .map_err(|_| AppError::Validation("URL server MCP HTTP non valido.".into()))?;
                if parsed.scheme() != "http" && parsed.scheme() != "https" {
                    return Err(AppError::Validation(
                        "L'URL del server MCP HTTP deve iniziare con http:// o https://.".into(),
                    ));
                }
                for (key, value) in &self.headers {
                    if key.trim().is_empty() {
                        return Err(AppError::Validation(
                            "I nomi degli header HTTP MCP non possono essere vuoti.".into(),
                        ));
                    }
                    let stripped = strip_env_placeholders(value);
                    if !stripped.trim().is_empty()
                        && !crate::context::scan_secrets(&stripped).is_empty()
                    {
                        return Err(AppError::Validation(format!(
                            "L'header MCP '{}' sembra contenere un segreto in chiaro: usa un riferimento {{env:VAR_NAME}}.",
                            key.trim()
                        )));
                    }
                }
            }
        }
        Ok(())
    }

    /// Serializza la voce nel formato ACP v1 (`mcpServers` in `session/new`, `session/resume`, `session/load`).
    pub fn to_acp_entry(&self, prefer_http: bool) -> Option<serde_json::Value> {
        if !self.enabled {
            return None;
        }
        match self.transport {
            McpServerTransport::Stdio => {
                let command = self.command.as_deref()?.trim();
                if command.is_empty() {
                    return None;
                }
                let env: Vec<serde_json::Value> = self
                    .env
                    .iter()
                    .map(|(k, v)| {
                        serde_json::json!({
                            "name": k.trim(),
                            "value": resolve_env_placeholders_runtime(v)
                        })
                    })
                    .collect();
                Some(serde_json::json!({
                    "name": self.id.trim(),
                    "command": command,
                    "args": self.args,
                    "env": env
                }))
            }
            McpServerTransport::Http => {
                if !prefer_http {
                    return None;
                }
                let url = self.url.as_deref()?.trim();
                if url.is_empty() {
                    return None;
                }
                let headers: Vec<serde_json::Value> = self
                    .headers
                    .iter()
                    .map(|(k, v)| {
                        serde_json::json!({
                            "name": k.trim(),
                            "value": resolve_env_placeholders_runtime(v)
                        })
                    })
                    .collect();
                Some(serde_json::json!({
                    "type": "http",
                    "name": self.id.trim(),
                    "url": url,
                    "headers": headers
                }))
            }
        }
    }

    /// Serializza la voce nel formato OpenCode (`OPENCODE_CONFIG_CONTENT.mcp.<id>`).
    pub fn to_opencode_entry(&self) -> Option<serde_json::Value> {
        if !self.enabled {
            return None;
        }
        match self.transport {
            McpServerTransport::Stdio => {
                let command = self.command.as_deref()?.trim();
                if command.is_empty() {
                    return None;
                }
                let mut full_cmd = Vec::with_capacity(1 + self.args.len());
                full_cmd.push(command.to_string());
                full_cmd.extend(self.args.iter().cloned());
                let mut entry = serde_json::json!({
                    "type": "local",
                    "command": full_cmd,
                    "enabled": true
                });
                if !self.env.is_empty() {
                    if let Some(obj) = entry.as_object_mut() {
                        obj.insert("environment".into(), serde_json::json!(self.env));
                    }
                }
                Some(entry)
            }
            McpServerTransport::Http => {
                let url = self.url.as_deref()?.trim();
                if url.is_empty() {
                    return None;
                }
                let mut entry = serde_json::json!({
                    "type": "remote",
                    "url": url,
                    "enabled": true
                });
                if !self.headers.is_empty() {
                    if let Some(obj) = entry.as_object_mut() {
                        obj.insert("headers".into(), serde_json::json!(self.headers));
                    }
                }
                Some(entry)
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TurnUsage {
    #[serde(default)]
    pub input_tokens: Option<u64>,
    #[serde(default)]
    pub output_tokens: Option<u64>,
    #[serde(default)]
    pub total_tokens: Option<u64>,
    #[serde(default)]
    pub context_used: Option<u64>,
    #[serde(default)]
    pub context_limit: Option<u64>,
}

/// Evento normalizzato emesso dal backend verso il frontend React.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AcpStreamEvent {
    #[serde(rename_all = "camelCase")]
    SessionTextDelta {
        session_id: String,
        delta: String,
    },
    #[serde(rename_all = "camelCase")]
    SessionThoughtDelta {
        session_id: String,
        delta: String,
    },
    #[serde(rename_all = "camelCase")]
    ToolCallUpdate {
        session_id: String,
        tool_call: ToolCallRecord,
    },
    #[serde(rename_all = "camelCase")]
    ConfigOptionsUpdated {
        session_id: String,
        options: Vec<ConfigOption>,
    },
    #[serde(rename_all = "camelCase")]
    AvailableCommandsUpdated {
        session_id: String,
        commands: Vec<AvailableCommand>,
    },
    #[serde(rename_all = "camelCase")]
    SessionInfoUpdated {
        session_id: String,
        title: String,
    },
    #[serde(rename_all = "camelCase")]
    SessionStatusUpdated {
        session_id: String,
        status_kind: String,
        #[serde(default)]
        message: Option<String>,
        #[serde(default)]
        attempt: Option<u32>,
        #[serde(default)]
        max_attempts: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    PermissionRequested {
        request: PermissionRequestEvent,
    },
    #[serde(rename_all = "camelCase")]
    PromptCompleted {
        session_id: String,
        stop_reason: String,
        #[serde(default)]
        usage: Option<TurnUsage>,
    },
    #[serde(rename_all = "camelCase")]
    AdapterStateChanged {
        harness_id: String,
        state: AdapterConnectionState,
        message: Option<String>,
    },
}
