//! Persistenza locale di `roomie` (`config.toml` e schema SQLite `roomie.db`).
//!
//! Invariante di sicurezza: nessun segreto o API key in chiaro deve mai essere
//! scritto in `config.toml` o in `roomie.db`. I segreti vivono solo nel keyring OS.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::acp::types::{CustomAdapterConfig, McpServerConfig};
use crate::drawer::DrawerSettings;
use crate::error::{AppError, AppResult};
use crate::providers::CustomProviderConfig;
use crate::stt::SttConfig;

pub mod db;

/// Preferito fissato in alto nel quick switcher (`harness + model + reasoning`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PinnedFavorite {
    pub id: String,
    pub label: String,
    pub harness_id: String,
    pub model_id: String,
    #[serde(default)]
    pub mode: Option<String>,
    #[serde(default)]
    pub reasoning: Option<String>,
}

/// Template prompt / comando `/` personalizzato dall'utente.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptSnippet {
    pub id: String,
    pub trigger: String,
    pub title: String,
    pub content: String,
    #[serde(default)]
    pub show_in_starter: bool,
}

impl PromptSnippet {
    /// Normalizza il trigger assicurando il prefisso `/` e valida tutti i campi.
    pub fn normalized_and_validated(mut self) -> AppResult<Self> {
        self.id = self.id.trim().to_string();
        if self.id.is_empty()
            || !self
                .id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return Err(AppError::Validation(
                "ID snippet non valido: usa solo lettere, numeri, '-' o '_'.".into(),
            ));
        }

        let raw_trigger = self.trigger.trim().trim_start_matches('/').to_lowercase();
        if raw_trigger.is_empty()
            || !raw_trigger
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return Err(AppError::Validation(
                "Trigger snippet non valido: usa solo lettere, numeri, '-' o '_' (es. /review)."
                    .into(),
            ));
        }
        self.trigger = format!("/{raw_trigger}");

        self.title = self.title.trim().to_string();
        if self.title.is_empty() {
            return Err(AppError::Validation(
                "Inserisci un titolo per lo snippet.".into(),
            ));
        }

        if self.content.trim().is_empty() {
            return Err(AppError::Validation(
                "Inserisci il testo del template per lo snippet.".into(),
            ));
        }
        Ok(self)
    }
}

/// Percorsi runtime canonici di `roomie` (Linux / Windows).
#[derive(Debug, Clone)]
pub struct StoragePaths {
    pub config_file: PathBuf,
    pub skills_dir: PathBuf,
    pub mascots_dir: PathBuf,
    pub data_dir: PathBuf,
    pub history_file: PathBuf,
    pub roomie_db: PathBuf,
    pub opencode_db: PathBuf,
    pub whisper_dir: PathBuf,
}

impl StoragePaths {
    /// Risolve i percorsi runtime rispettando le variabili d'ambiente standard OS.
    pub fn resolve() -> AppResult<Self> {
        let config_dir = resolve_config_dir()?;
        let data_dir = resolve_data_dir()?;

        Ok(Self {
            config_file: config_dir.join("config.toml"),
            skills_dir: config_dir.join("skills"),
            mascots_dir: config_dir.join("mascots"),
            history_file: data_dir.join("history.json"),
            roomie_db: data_dir.join("roomie.db"),
            opencode_db: data_dir.join("opencode-roomie.db"),
            whisper_dir: data_dir.join("whisper"),
            data_dir,
        })
    }
}

/// Carica lo storico delle conversazioni salvato in `history.json`.
/// Se il file non esiste restituisce una lista vuota.
pub fn load_history_json(path: &Path) -> AppResult<Vec<serde_json::Value>> {
    if !path.exists() {
        return Ok(Vec::new());
    }
    let raw = fs::read_to_string(path)?;
    let parsed: serde_json::Value = serde_json::from_str(&raw)
        .map_err(|e| AppError::Storage(format!("history.json non valido: {e}")))?;
    match parsed {
        serde_json::Value::Array(items) => Ok(items),
        _ => Err(AppError::Storage(
            "history.json non contiene un array JSON valido".into(),
        )),
    }
}

/// Salva in modo atomico (`tmp` + `rename`) lo storico delle conversazioni in `history.json`.
pub fn save_history_json(path: &Path, items: &[serde_json::Value]) -> AppResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
        crate::platform::restrict_private_dir_permissions(parent);
    }
    let serialized = serde_json::to_string_pretty(items)
        .map_err(|e| AppError::Storage(format!("impossibile serializzare history.json: {e}")))?;
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("history.json");
    let tmp_path = path.with_file_name(format!(".{file_name}.tmp.{}", uuid::Uuid::new_v4()));
    if let Err(err) = fs::write(&tmp_path, serialized) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err.into());
    }
    crate::platform::restrict_private_file_permissions(&tmp_path);
    if let Err(err) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err.into());
    }
    crate::platform::restrict_private_file_permissions(path);
    Ok(())
}

/// ID riservato del meta-harness orchestratore cross-harness.
pub const ORCHESTRATOR_HARNESS_ID: &str = "orchestrator";

/// Configurazione di un ruolo (Orchestratore o Esecutore) nella modalità orchestratore.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrchestratorRoleConfig {
    #[serde(default)]
    pub harness_id: String,
    #[serde(default)]
    pub model_id: String,
    #[serde(default)]
    pub reasoning: Option<String>,
}

impl OrchestratorRoleConfig {
    pub fn normalized_and_validated(mut self, role_label: &str) -> AppResult<Self> {
        self.harness_id = self.harness_id.trim().to_string();
        self.model_id = self.model_id.trim().to_string();
        self.reasoning = self
            .reasoning
            .map(|r| r.trim().to_string())
            .filter(|r| !r.is_empty());
        if self
            .harness_id
            .eq_ignore_ascii_case(ORCHESTRATOR_HARNESS_ID)
        {
            return Err(AppError::Validation(format!(
                "Il ruolo '{role_label}' non può usare '{ORCHESTRATOR_HARNESS_ID}' come harness."
            )));
        }
        Ok(self)
    }
}

fn default_orchestrator_mode() -> String {
    "plan".to_string()
}

fn default_orchestrator_max_iterations() -> u8 {
    5
}

/// Configurazione globale della modalità orchestratore cross-harness.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrchestratorConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub orchestrator: OrchestratorRoleConfig,
    #[serde(default)]
    pub executor: OrchestratorRoleConfig,
    #[serde(default = "default_orchestrator_mode")]
    pub default_mode: String,
    #[serde(default = "default_orchestrator_max_iterations")]
    pub max_iterations: u8,
}

impl Default for OrchestratorConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            orchestrator: OrchestratorRoleConfig::default(),
            executor: OrchestratorRoleConfig::default(),
            default_mode: default_orchestrator_mode(),
            max_iterations: default_orchestrator_max_iterations(),
        }
    }
}

impl OrchestratorConfig {
    pub fn normalized_and_validated(mut self) -> AppResult<Self> {
        self.orchestrator = self.orchestrator.normalized_and_validated("orchestrator")?;
        self.executor = self.executor.normalized_and_validated("executor")?;
        self.default_mode = if self.default_mode.trim().eq_ignore_ascii_case("build") {
            "build".to_string()
        } else {
            "plan".to_string()
        };
        self.max_iterations = if self.max_iterations == 0 {
            default_orchestrator_max_iterations()
        } else {
            self.max_iterations.clamp(1, 10)
        };
        Ok(self)
    }
}

/// Struttura radice serializzata in `config.toml` (nessun segreto in chiaro).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct RoomieConfig {
    #[serde(default)]
    pub drawer: DrawerSettings,
    #[serde(default)]
    pub custom_providers: Vec<CustomProviderConfig>,
    #[serde(default)]
    pub custom_adapters: Vec<CustomAdapterConfig>,
    #[serde(default)]
    pub mcp_servers: Vec<McpServerConfig>,
    #[serde(default)]
    pub disabled_skills: Vec<String>,
    #[serde(default)]
    pub extra_skill_dirs: Vec<String>,
    #[serde(default)]
    pub pinned_favorites: Vec<PinnedFavorite>,
    #[serde(default)]
    pub prompt_snippets: Vec<PromptSnippet>,
    #[serde(default)]
    pub stt: SttConfig,
    #[serde(default)]
    pub orchestrator: OrchestratorConfig,
    #[serde(default)]
    pub recent_cwds: Vec<String>,
    #[serde(default)]
    pub pinned_cwds: Vec<String>,
}

impl RoomieConfig {
    /// Carica `config.toml` se esiste, altrimenti restituisce i valori predefiniti.
    pub fn load(path: &Path) -> AppResult<Self> {
        if !path.exists() {
            return Ok(Self::default());
        }
        let raw = fs::read_to_string(path)?;
        let mut config: Self = toml::from_str(&raw)
            .map_err(|e| AppError::Validation(format!("config.toml non valido: {e}")))?;
        config.drawer.width_percent = config.drawer.width_percent.clamp(35, 70);
        config.drawer.hover_delay_ms = config.drawer.hover_delay_ms.clamp(100, 1500);
        config.drawer.collapse_hysteresis_ms =
            config.drawer.collapse_hysteresis_ms.clamp(150, 1000);
        config.drawer.height_px = config
            .drawer
            .height_px
            .clamp(360, crate::drawer::MAX_DRAWER_HEIGHT_PX);
        config.drawer.adapter_idle_timeout_mins =
            config.drawer.adapter_idle_timeout_mins.min(240);
        config.drawer.monospace_font =
            crate::drawer::sanitize_monospace_font(&config.drawer.monospace_font);
        config.stt.threads = if config.stt.threads == 0 {
            crate::stt::default_cpu_threads()
        } else {
            config.stt.threads.clamp(1, 256)
        };
        config.orchestrator = config.orchestrator.normalized_and_validated()?;
        config.drawer.validate()?;
        Ok(config)
    }

    /// Salva `config.toml` in modo atomico (file temporaneo + rename).
    pub fn save(&self, path: &Path) -> AppResult<()> {
        self.drawer.validate()?;
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
            crate::platform::restrict_private_dir_permissions(parent);
        }
        let serialized = toml::to_string_pretty(self)
            .map_err(|e| AppError::State(format!("impossibile serializzare config.toml: {e}")))?;
        let file_name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("config.toml");
        let tmp_path = path.with_file_name(format!(".{file_name}.tmp.{}", uuid::Uuid::new_v4()));
        if let Err(err) = fs::write(&tmp_path, serialized) {
            let _ = fs::remove_file(&tmp_path);
            return Err(err.into());
        }
        crate::platform::restrict_private_file_permissions(&tmp_path);
        if let Err(err) = fs::rename(&tmp_path, path) {
            let _ = fs::remove_file(&tmp_path);
            return Err(err.into());
        }
        crate::platform::restrict_private_file_permissions(path);
        Ok(())
    }
}

fn resolve_config_dir() -> AppResult<PathBuf> {
    crate::platform::resolve_config_dir()
}

fn resolve_data_dir() -> AppResult<PathBuf> {
    crate::platform::resolve_data_dir()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::drawer::PermissionProfile;

    #[test]
    fn roundtrip_config_toml_in_temp_dir() {
        let dir = std::env::temp_dir().join(format!("roomie-config-test-{}", std::process::id()));
        let path = dir.join("config.toml");

        let mut cfg = RoomieConfig::default();
        cfg.drawer.width_percent = 70;
        cfg.drawer.collapse_hysteresis_ms = 450;
        cfg.drawer.permission_profile = PermissionProfile::AutoEdit;
        assert_eq!(cfg.drawer.language, crate::drawer::Language::En);
        cfg.drawer.language = crate::drawer::Language::It;
        cfg.drawer
            .last_models
            .insert("opencode".into(), "anthropic/claude-sonnet-4".into());
        cfg.drawer
            .last_models
            .insert("agy".into(), "gemini-2.5-pro".into());
        let mut agy_opts = std::collections::BTreeMap::new();
        agy_opts.insert("model".into(), "gemini-helium".into());
        agy_opts.insert("thought_level".into(), "medium".into());
        cfg.drawer
            .last_config_options
            .insert("agy".into(), agy_opts.clone());

        cfg.save(&path).expect("save config");
        let loaded = RoomieConfig::load(&path).expect("load config");

        assert_eq!(loaded.drawer.width_percent, 70);
        assert_eq!(loaded.drawer.collapse_hysteresis_ms, 450);
        assert_eq!(loaded.drawer.permission_profile, PermissionProfile::AutoEdit);
        assert_eq!(loaded.drawer.language, crate::drawer::Language::It);
        assert_eq!(
            loaded.drawer.last_models.get("opencode").map(String::as_str),
            Some("anthropic/claude-sonnet-4")
        );
        assert_eq!(
            loaded.drawer.last_models.get("agy").map(String::as_str),
            Some("gemini-2.5-pro")
        );
        assert_eq!(loaded.drawer.last_config_options.get("agy"), Some(&agy_opts));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn legacy_config_without_model_enabled_defaults_true() {
        let dir = std::env::temp_dir().join(format!("roomie-legacy-cfg-test-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let legacy_path = dir.join("legacy.toml");
        let legacy_toml = r#"
[[custom_providers]]
id = "acme"
displayName = "Acme"
protocol = "openai-compatible"
baseUrl = "https://api.acme.test/v1"
secretRef = "provider:acme"

[[custom_providers.models]]
id = "acme-1"
label = "Acme 1"
supportsImages = false
pinned = true
"#;
        fs::write(&legacy_path, legacy_toml).expect("write legacy");
        let legacy_loaded = RoomieConfig::load(&legacy_path).expect("load legacy");
        assert_eq!(legacy_loaded.custom_providers.len(), 1);
        assert!(legacy_loaded.custom_providers[0].models[0].enabled);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn roundtrip_history_json_in_temp_dir() {
        let dir = std::env::temp_dir().join(format!("roomie-history-test-{}", std::process::id()));
        let path = dir.join("history.json");

        assert!(load_history_json(&path).expect("missing file returns empty").is_empty());

        let sample = vec![serde_json::json!({
            "id": "session-1",
            "title": "Test chat",
            "messages": [{ "id": "m1", "role": "user", "content": "Ciao" }]
        })];
        save_history_json(&path, &sample).expect("save history");
        let loaded = load_history_json(&path).expect("load history");

        assert_eq!(loaded, sample);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn roundtrip_mcp_servers_and_validation() {
        use crate::acp::types::{McpServerTransport, BUILTIN_SCREEN_MCP_ID};
        use std::collections::BTreeMap;

        let dir = std::env::temp_dir().join(format!("roomie-mcp-cfg-test-{}", std::process::id()));
        let path = dir.join("config.toml");

        let mut env = BTreeMap::new();
        env.insert("API_KEY".into(), "{env:MY_API_KEY}".into());

        let stdio_srv = McpServerConfig {
            id: "filesystem".into(),
            transport: McpServerTransport::Stdio,
            enabled: true,
            command: Some("npx".into()),
            args: vec!["-y".into(), "@modelcontextprotocol/server-filesystem".into()],
            env,
            url: None,
            headers: BTreeMap::new(),
        };
        stdio_srv.validate().expect("valid stdio server");

        let acp_entry = stdio_srv.to_acp_entry(false).expect("acp entry");
        assert_eq!(acp_entry["name"], "filesystem");
        assert_eq!(acp_entry["command"], "npx");
        assert_eq!(acp_entry["env"][0]["name"], "API_KEY");

        let oc_entry = stdio_srv.to_opencode_entry().expect("opencode entry");
        assert_eq!(oc_entry["type"], "local");
        assert_eq!(oc_entry["command"][0], "npx");

        let http_srv = McpServerConfig {
            id: "remote-docs".into(),
            transport: McpServerTransport::Http,
            enabled: true,
            command: None,
            args: vec![],
            env: BTreeMap::new(),
            url: Some("https://mcp.example.com/mcp".into()),
            headers: BTreeMap::new(),
        };
        http_srv.validate().expect("valid http server");
        assert!(http_srv.to_acp_entry(false).is_none());
        assert_eq!(
            http_srv.to_acp_entry(true).expect("http acp entry")["type"],
            "http"
        );

        let mut reserved = http_srv.clone();
        reserved.id = BUILTIN_SCREEN_MCP_ID.into();
        assert!(reserved.validate().is_err());

        let cfg = RoomieConfig {
            mcp_servers: vec![stdio_srv.clone(), http_srv.clone()],
            ..RoomieConfig::default()
        };
        cfg.save(&path).expect("save config");
        let loaded = RoomieConfig::load(&path).expect("load config");
        assert_eq!(loaded.mcp_servers, vec![stdio_srv, http_srv]);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn legacy_config_clamps_out_of_range_drawer_values() {
        let dir = std::env::temp_dir().join(format!(
            "roomie-legacy-clamp-test-{}",
            uuid::Uuid::new_v4()
        ));
        let _ = fs::create_dir_all(&dir);
        let path = dir.join("config.toml");
        fs::write(
            &path,
            "[drawer]\nautoHide = true\nhoverDelayMs = 500\ncollapseHysteresisMs = 50\noverlayHistory = true\ntheme = \"dark\"\nhotkey = \"Ctrl+Alt+Space\"\nwidthPercent = 95\nheightPx = 9999\npauseHover = false\npermissionProfile = \"ask\"\n",
        )
        .expect("write legacy");
        let loaded = RoomieConfig::load(&path).expect("load should clamp and succeed");
        assert_eq!(loaded.drawer.width_percent, 70);
        assert_eq!(loaded.drawer.collapse_hysteresis_ms, 150);
        assert_eq!(loaded.drawer.height_px, crate::drawer::MAX_DRAWER_HEIGHT_PX);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn mcp_config_rejects_plaintext_secrets_and_allows_env_placeholder() {
        use crate::acp::types::McpServerTransport;
        use std::collections::BTreeMap;

        let mut bad_env = BTreeMap::new();
        bad_env.insert("OPENAI_API_KEY".into(), "sk-1234567890abcdef".into());
        let bad_stdio = McpServerConfig {
            id: "bad-stdio".into(),
            transport: McpServerTransport::Stdio,
            enabled: true,
            command: Some("npx".into()),
            args: vec![],
            env: bad_env,
            url: None,
            headers: BTreeMap::new(),
        };
        assert!(bad_stdio.validate().is_err());

        let mut bad_headers = BTreeMap::new();
        bad_headers.insert("Authorization".into(), "Bearer ghp_1234567890abcdef".into());
        let bad_http = McpServerConfig {
            id: "bad-http".into(),
            transport: McpServerTransport::Http,
            enabled: true,
            command: None,
            args: vec![],
            env: BTreeMap::new(),
            url: Some("https://example.com/mcp".into()),
            headers: bad_headers,
        };
        assert!(bad_http.validate().is_err());

        let mut good_headers = BTreeMap::new();
        good_headers.insert("Authorization".into(), "Bearer {env:MY_MCP_TOKEN}".into());
        let good_http = McpServerConfig {
            id: "good-http".into(),
            transport: McpServerTransport::Http,
            enabled: true,
            command: None,
            args: vec![],
            env: BTreeMap::new(),
            url: Some("https://example.com/mcp".into()),
            headers: good_headers,
        };
        assert!(good_http.validate().is_ok());
    }

    #[test]
    fn prompt_snippets_and_favorites_roundtrip_and_validate() {
        let dir = std::env::temp_dir().join(format!(
            "roomie-snippets-favs-test-{}",
            uuid::Uuid::new_v4()
        ));
        let path = dir.join("config.toml");

        let snippet = PromptSnippet {
            id: "snip-review".into(),
            trigger: "Review".into(),
            title: "Code Review".into(),
            content: "Review these changes for bugs and security issues.".into(),
            show_in_starter: true,
        }
        .normalized_and_validated()
        .expect("valid snippet");
        assert_eq!(snippet.trigger, "/review");

        let bad_snippet = PromptSnippet {
            id: "bad snip".into(),
            trigger: "/ok".into(),
            title: "Bad".into(),
            content: "Body".into(),
            show_in_starter: false,
        };
        assert!(bad_snippet.normalized_and_validated().is_err());

        let fav = PinnedFavorite {
            id: "fav-1".into(),
            label: "OpenCode · Sonnet".into(),
            harness_id: "opencode".into(),
            model_id: "anthropic/claude-sonnet-4".into(),
            mode: None,
            reasoning: Some("high".into()),
        };

        let cfg = RoomieConfig {
            pinned_favorites: vec![fav.clone()],
            prompt_snippets: vec![snippet.clone()],
            ..RoomieConfig::default()
        };
        cfg.save(&path).expect("save config");
        let loaded = RoomieConfig::load(&path).expect("load config");
        assert_eq!(loaded.pinned_favorites, vec![fav]);
        assert_eq!(loaded.prompt_snippets, vec![snippet]);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn orchestrator_config_roundtrip_and_validation() {
        let dir = std::env::temp_dir().join(format!(
            "roomie-orch-config-test-{}",
            uuid::Uuid::new_v4()
        ));
        let path = dir.join("config.toml");

        let valid = OrchestratorConfig {
            enabled: true,
            orchestrator: OrchestratorRoleConfig {
                harness_id: " opencode ".into(),
                model_id: " anthropic/claude-opus-4-6 ".into(),
                reasoning: Some(" high ".into()),
            },
            executor: OrchestratorRoleConfig {
                harness_id: "agy".into(),
                model_id: "gemini-2.5-pro".into(),
                reasoning: Some("   ".into()),
            },
            default_mode: "BUILD".into(),
            max_iterations: 99,
        }
        .normalized_and_validated()
        .expect("valid orchestrator config");

        assert!(valid.enabled);
        assert_eq!(valid.orchestrator.harness_id, "opencode");
        assert_eq!(valid.orchestrator.model_id, "anthropic/claude-opus-4-6");
        assert_eq!(valid.orchestrator.reasoning.as_deref(), Some("high"));
        assert_eq!(valid.executor.reasoning, None);
        assert_eq!(valid.default_mode, "build");
        assert_eq!(valid.max_iterations, 10);

        let cfg = RoomieConfig {
            orchestrator: valid.clone(),
            ..RoomieConfig::default()
        };
        cfg.save(&path).expect("save config");
        let loaded = RoomieConfig::load(&path).expect("load config");
        assert_eq!(loaded.orchestrator, valid);

        let invalid = OrchestratorConfig {
            enabled: true,
            orchestrator: OrchestratorRoleConfig {
                harness_id: ORCHESTRATOR_HARNESS_ID.into(),
                model_id: "".into(),
                reasoning: None,
            },
            ..OrchestratorConfig::default()
        };
        assert!(invalid.normalized_and_validated().is_err());

        let _ = fs::remove_dir_all(&dir);
    }
}
