//! Registry dei modelli API custom (OpenAI-compatibili, Anthropic-compatibili, locali).
//!
//! Invarianti di sicurezza:
//! - Nessuna API key in chiaro in `config.toml`, JSON, `roomie.db`, file di test o console.
//! - Le API key vivono solo nel keyring OS (service `roomie`) e vengono passate ad `opencode acp`
//!   come variabili d'ambiente effimere del solo subprocess figlio via `{env:VAR_NAME}`.
//! - Per `@ai-sdk/anthropic` (`anthropic-compatible`), `base_url` deve terminare con `/v1`
//!   e NON contenere `/messages`.

use std::collections::{BTreeMap, HashSet};
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::acp::client::extract_config_option_values;
use crate::acp::types::ConfigOption;
use crate::error::{AppError, AppResult};
use crate::platform::KeyringBackend;

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ProviderProtocol {
    OpenaiCompatible,
    AnthropicCompatible,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomModelConfig {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub context_limit: Option<u32>,
    #[serde(default)]
    pub supports_images: bool,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

/// Metadati persistibili in `config.toml` (zero segreti in chiaro).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomProviderConfig {
    pub id: String,
    pub display_name: String,
    pub protocol: ProviderProtocol,
    pub base_url: String,
    #[serde(default)]
    pub models: Vec<CustomModelConfig>,
    /// Riferimento logico nel keyring OS (`service = "roomie"`, `account = secret_ref`).
    pub secret_ref: String,
}

/// Vista IPC esposta al frontend con flag booleano sola lettura sul keyring (mai segreti).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomProviderView {
    #[serde(flatten)]
    pub config: CustomProviderConfig,
    pub has_secret: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalDiscoveryCandidate {
    pub id: String,
    pub label: String,
    pub protocol: ProviderProtocol,
    pub base_url: String,
    pub reachable: bool,
    pub detected_models: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapCheckResult {
    pub ok: bool,
    pub injected_provider_ids: Vec<String>,
    pub missing_provider_ids: Vec<String>,
    pub warning: Option<String>,
    pub fallback_available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OpencodeFallbackStatus {
    pub active: bool,
    pub config_path: String,
    pub managed_provider_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgenticSmokeTestResult {
    pub ok: bool,
    pub provider_id: String,
    pub model_id: String,
    pub supports_tool_calling: bool,
    pub latency_ms: u64,
    pub tool_name_called: Option<String>,
    pub summary: String,
}

/// Valida un `CustomProviderConfig` secondo le regole ACP / OpenCode.
pub fn validate_provider(provider: &CustomProviderConfig) -> AppResult<()> {
    let id = provider.id.trim();
    if id.is_empty()
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err(AppError::Validation(
            "id provider deve contenere solo caratteri alfanumerici, '-' o '_'".into(),
        ));
    }

    if provider.display_name.trim().is_empty() {
        return Err(AppError::Validation(
            "displayName del provider non può essere vuoto".into(),
        ));
    }

    let secret_ref = provider.secret_ref.trim();
    if !secret_ref.starts_with("provider:")
        || secret_ref.len() <= "provider:".len()
        || !secret_ref
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, ':' | '-' | '_'))
    {
        return Err(AppError::Validation(
            "secretRef provider non valido: deve iniziare con 'provider:' e usare solo caratteri alfanumerici, ':', '-' o '_'".into(),
        ));
    }

    let trimmed = provider.base_url.trim().trim_end_matches('/');
    let parsed = url::Url::parse(trimmed)
        .map_err(|_| AppError::Validation("baseUrl non è un URL valido".into()))?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err(AppError::Validation(
            "baseUrl deve iniziare con http:// o https://".into(),
        ));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(AppError::Validation(
            "baseUrl non deve contenere credenziali incorporate (user:pass@)".into(),
        ));
    }

    if provider.protocol == ProviderProtocol::AnthropicCompatible {
        let path = parsed.path().trim_end_matches('/');
        if path.contains("/messages") {
            return Err(AppError::Validation(
                "Per provider Anthropic-compatibili il baseUrl non deve includere /messages".into(),
            ));
        }
        if !path.ends_with("/v1") {
            return Err(AppError::Validation(
                "Per provider Anthropic-compatibili (@ai-sdk/anthropic) il baseUrl deve terminare con /v1".into(),
            ));
        }
    }

    Ok(())
}

/// Genera un nome variabile d'ambiente sicuro e deterministico per il subprocess figlio.
pub fn provider_env_var_name(provider_id: &str) -> String {
    let sanitized: String = provider_id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_uppercase()
            } else {
                '_'
            }
        })
        .collect();
    format!("ROOMIE_PROVIDER_KEY_{sanitized}")
}

const MAX_PROVIDER_JSON_BYTES: u64 = 8 * 1024 * 1024;

/// Interroga `GET <base_url>/models` per importare automaticamente tutti i modelli disponibili.
///
/// Invariante di sicurezza: non loggare né restituire mai l'API key o l'header `Authorization`.
pub fn fetch_remote_models(
    protocol: ProviderProtocol,
    base_url: &str,
    api_key: Option<&str>,
) -> AppResult<Vec<CustomModelConfig>> {
    use std::io::Read as _;
    let trimmed = base_url.trim().trim_end_matches('/');
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return Err(AppError::Validation(
            "baseUrl deve iniziare con http:// o https://".into(),
        ));
    }

    let url = format!("{trimmed}/models");
    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout_connect(Duration::from_secs(5))
        .timeout_read(Duration::from_secs(12))
        .timeout_write(Duration::from_secs(5))
        .build();

    let mut req = agent.get(&url);
    let cleaned_key = api_key.map(str::trim).filter(|s| !s.is_empty());
    match protocol {
        ProviderProtocol::OpenaiCompatible => {
            if let Some(key) = cleaned_key {
                req = req.set("Authorization", &format!("Bearer {key}"));
            }
        }
        ProviderProtocol::AnthropicCompatible => {
            if let Some(key) = cleaned_key {
                req = req.set("x-api-key", key);
            }
            req = req.set("anthropic-version", "2023-06-01");
        }
    }

    let resp = req.call().map_err(|e| {
        AppError::Provider(format!("impossibile interrogare {url}: {e}"))
    })?;
    let body: Value = serde_json::from_reader(resp.into_reader().take(MAX_PROVIDER_JSON_BYTES))
        .map_err(|e| AppError::Provider(format!("risposta JSON /models non valida: {e}")))?;

    let list = if let Some(arr) = body.get("data").and_then(Value::as_array) {
        arr.as_slice()
    } else if let Some(arr) = body.get("models").and_then(Value::as_array) {
        arr.as_slice()
    } else if let Some(arr) = body.as_array() {
        arr.as_slice()
    } else {
        return Err(AppError::Provider(
            "formato risposta /models non riconosciuto (atteso 'data', 'models' o array)".into(),
        ));
    };

    let has_image_modality = |arr: Option<&Vec<Value>>| -> bool {
        arr.map(|vals| {
            vals.iter()
                .filter_map(Value::as_str)
                .any(|s| s.eq_ignore_ascii_case("image"))
        })
        .unwrap_or(false)
    };

    let mut seen = HashSet::new();
    let mut models = Vec::new();
    for item in list {
        let Some(id) = item
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        if !seen.insert(id.to_string()) {
            continue;
        }
        let label = item
            .get("display_name")
            .or_else(|| item.get("name"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(id)
            .to_string();
        let context_limit = item
            .get("context_length")
            .or_else(|| item.get("max_context_length"))
            .or_else(|| item.get("context_window"))
            .and_then(Value::as_u64)
            .and_then(|n| u32::try_from(n).ok());
        let supports_images = has_image_modality(
            item.get("architecture")
                .and_then(|a| a.get("input_modalities"))
                .and_then(Value::as_array),
        ) || has_image_modality(
            item.get("modalities")
                .and_then(|m| m.get("input"))
                .and_then(Value::as_array),
        );

        models.push(CustomModelConfig {
            id: id.to_string(),
            label,
            context_limit,
            supports_images,
            pinned: false,
            enabled: true,
        });
    }

    Ok(models)
}

/// Unisce i modelli appena scaricati da `/models` con quelli esistenti, preservando
/// preferenze utente (`enabled`, `pinned`, `label`, `context_limit`, `supports_images`).
pub fn merge_remote_models(
    existing: &[CustomModelConfig],
    fetched: Vec<CustomModelConfig>,
) -> Vec<CustomModelConfig> {
    let mut out = Vec::with_capacity(fetched.len());
    for mut item in fetched {
        if let Some(prev) = existing.iter().find(|m| m.id == item.id) {
            item.enabled = prev.enabled;
            item.pinned = prev.pinned;
            item.label = prev.label.clone();
            if prev.context_limit.is_some() {
                item.context_limit = prev.context_limit;
            }
            if prev.supports_images {
                item.supports_images = true;
            }
        }
        out.push(item);
    }
    out
}

fn build_model_meta_json(
    label: &str,
    context_limit: Option<u32>,
    supports_images: bool,
) -> Value {
    let mut model_meta = serde_json::Map::new();
    model_meta.insert("name".into(), json!(label));
    model_meta.insert("attachment".into(), json!(supports_images));
    let input_modalities = if supports_images {
        json!(["text", "image"])
    } else {
        json!(["text"])
    };
    model_meta.insert(
        "modalities".into(),
        json!({
            "input": input_modalities,
            "output": ["text"]
        }),
    );
    if let Some(ctx) = context_limit {
        let output = (ctx / 4).clamp(4096, 32768).min(ctx);
        model_meta.insert(
            "limit".into(),
            json!({
                "context": ctx,
                "output": output
            }),
        );
    }
    Value::Object(model_meta)
}

/// Costruisce `OPENCODE_CONFIG_CONTENT` (JSON) per i provider custom remoti,
/// usando esclusivamente placeholder `{env:VAR_NAME}` per le API key (passate via
/// mappa effimera al solo subprocess figlio).
pub fn build_opencode_injection(
    providers: &[CustomProviderConfig],
    keyring: &dyn KeyringBackend,
) -> AppResult<(Option<String>, BTreeMap<String, String>)> {
    if providers.is_empty() {
        return Ok((None, BTreeMap::new()));
    }

    let mut provider_map = serde_json::Map::new();
    let mut ephemeral_env = BTreeMap::new();
    let mut seen_env_vars = HashSet::new();

    for p in providers {
        validate_provider(p)?;
        if !p.models.iter().any(|m| m.enabled) {
            continue;
        }

        let env_var = provider_env_var_name(&p.id);
        if !seen_env_vars.insert(env_var.clone()) {
            return Err(AppError::Validation(format!(
                "Collisione del nome variabile d'ambiente '{env_var}' tra provider custom distinti"
            )));
        }
        if let Some(secret) = keyring.get_secret(&p.secret_ref)? {
            ephemeral_env.insert(env_var.clone(), secret);
        }

        let npm_pkg = match p.protocol {
            ProviderProtocol::OpenaiCompatible => "@ai-sdk/openai-compatible",
            ProviderProtocol::AnthropicCompatible => "@ai-sdk/anthropic",
        };

        let mut models_obj = serde_json::Map::new();
        for m in p.models.iter().filter(|m| m.enabled) {
            models_obj.insert(
                m.id.clone(),
                build_model_meta_json(&m.label, m.context_limit, m.supports_images),
            );
        }

        provider_map.insert(
            p.id.clone(),
            json!({
                "npm": npm_pkg,
                "name": p.display_name,
                "options": {
                    "baseURL": p.base_url.trim().trim_end_matches('/'),
                    "apiKey": format!("{{env:{env_var}}}")
                },
                "models": models_obj
            }),
        );
    }

    if provider_map.is_empty() {
        return Ok((None, ephemeral_env));
    }

    let content = json!({
        "$schema": "https://opencode.ai/config.json",
        "provider": provider_map
    });

    let serialized = serde_json::to_string(&content)
        .map_err(|e| AppError::Provider(format!("serializzazione OPENCODE_CONFIG_CONTENT fallita: {e}")))?;

    Ok((Some(serialized), ephemeral_env))
}

/// Bootstrap check obbligatorio: verifica che gli ID dei provider iniettati via
/// `OPENCODE_CONFIG_CONTENT` siano effettivamente presenti in `configOptions`.
pub fn verify_opencode_bootstrap_ids(
    injected_ids: &[String],
    config_options: &[ConfigOption],
) -> BootstrapCheckResult {
    if injected_ids.is_empty() {
        return BootstrapCheckResult {
            ok: true,
            injected_provider_ids: vec![],
            missing_provider_ids: vec![],
            warning: None,
            fallback_available: false,
        };
    }

    let values = extract_config_option_values(config_options);
    let missing: Vec<String> = injected_ids
        .iter()
        .filter(|pid| !values.iter().any(|v| v.starts_with(&format!("{pid}/")) || v == *pid))
        .cloned()
        .collect();

    if missing.is_empty() {
        BootstrapCheckResult {
            ok: true,
            injected_provider_ids: injected_ids.to_vec(),
            missing_provider_ids: vec![],
            warning: None,
            fallback_available: false,
        }
    } else {
        BootstrapCheckResult {
            ok: false,
            injected_provider_ids: injected_ids.to_vec(),
            missing_provider_ids: missing.clone(),
            warning: Some(format!(
                "Questa build di OpenCode non ha esposto i provider iniettati ({}). Puoi abilitare un blocco gestito reversibile in ~/.config/opencode/ (solo placeholder {{env:...}}, nessuna API key in chiaro).",
                missing.join(", ")
            )),
            fallback_available: true,
        }
    }
}

/// Wrapper di compatibilità per `verify_opencode_bootstrap_ids`.
pub fn verify_opencode_bootstrap(
    injected_providers: &[CustomProviderConfig],
    config_options: &[ConfigOption],
) -> BootstrapCheckResult {
    let ids: Vec<String> = injected_providers.iter().map(|p| p.id.clone()).collect();
    verify_opencode_bootstrap_ids(&ids, config_options)
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct OpencodeFallbackStateFile {
    #[serde(default)]
    managed_provider_ids: Vec<String>,
}

fn write_file_atomic(path: &std::path::Path, content: &str) -> AppResult<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("opencode.json");
    let tmp_path = path.with_file_name(format!(".{file_name}.tmp.{}", uuid::Uuid::new_v4()));
    if let Err(err) = std::fs::write(&tmp_path, content) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(err.into());
    }
    if let Err(err) = std::fs::rename(&tmp_path, path) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(err.into());
    }
    Ok(())
}

/// Restituisce il percorso globale `opencode.json` condiviso con la CLI di OpenCode.
pub fn default_opencode_global_config_path() -> AppResult<std::path::PathBuf> {
    crate::platform::default_opencode_global_config_path()
}

fn load_fallback_state(state_file: &std::path::Path) -> Vec<String> {
    let Ok(raw) = std::fs::read_to_string(state_file) else {
        return Vec::new();
    };
    serde_json::from_str::<OpencodeFallbackStateFile>(&raw)
        .map(|s| s.managed_provider_ids)
        .unwrap_or_default()
}

/// Legge lo stato del fallback esplicito reversibile per `opencode.json`.
pub fn opencode_fallback_status_at(
    config_path: &std::path::Path,
    state_file: &std::path::Path,
) -> OpencodeFallbackStatus {
    let managed = load_fallback_state(state_file);
    OpencodeFallbackStatus {
        active: !managed.is_empty() && config_path.exists(),
        config_path: config_path.to_string_lossy().into_owned(),
        managed_provider_ids: managed,
    }
}

/// Applica in modo esplicito e reversibile un blocco `provider` gestito da `roomie`
/// in `opencode.json` usando **solo** placeholder `{env:ROOMIE_PROVIDER_KEY_...}`
/// (mai API key in chiaro). Non sovrascrive provider utente non gestiti da `roomie`.
pub fn apply_opencode_managed_fallback_at(
    config_path: &std::path::Path,
    state_file: &std::path::Path,
    providers: &[CustomProviderConfig],
) -> AppResult<OpencodeFallbackStatus> {
    let mut root: Value = if config_path.exists() {
        let raw = std::fs::read_to_string(config_path)?;
        let parsed: Value = serde_json::from_str(&raw).map_err(|e| {
            AppError::Provider(format!(
                "opencode.json esistente non è JSON valido (nessuna modifica applicata): {e}"
            ))
        })?;
        if !parsed.is_object() {
            return Err(AppError::Provider(
                "opencode.json esistente non contiene un oggetto JSON valido".into(),
            ));
        }
        parsed
    } else {
        json!({
            "$schema": "https://opencode.ai/config.json"
        })
    };

    let prev_managed: HashSet<String> = load_fallback_state(state_file).into_iter().collect();
    let mut next_managed: Vec<String> = Vec::new();

    let obj = root
        .as_object_mut()
        .ok_or_else(|| AppError::Provider("radice opencode.json non è un oggetto".into()))?;
    let provider_map = obj
        .entry("provider")
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .ok_or_else(|| AppError::Provider("campo 'provider' in opencode.json non è un oggetto".into()))?;

    for p in providers {
        validate_provider(p)?;
        if !p.models.iter().any(|m| m.enabled) {
            continue;
        }
        // Non sovrascrivere un provider utente già presente che non era gestito da roomie.
        if provider_map.contains_key(&p.id) && !prev_managed.contains(&p.id) {
            continue;
        }
        let env_var = provider_env_var_name(&p.id);
        let npm_pkg = match p.protocol {
            ProviderProtocol::OpenaiCompatible => "@ai-sdk/openai-compatible",
            ProviderProtocol::AnthropicCompatible => "@ai-sdk/anthropic",
        };
        let mut models_obj = serde_json::Map::new();
        for m in p.models.iter().filter(|m| m.enabled) {
            models_obj.insert(
                m.id.clone(),
                build_model_meta_json(&m.label, m.context_limit, m.supports_images),
            );
        }
        provider_map.insert(
            p.id.clone(),
            json!({
                "npm": npm_pkg,
                "name": p.display_name,
                "options": {
                    "baseURL": p.base_url.trim().trim_end_matches('/'),
                    "apiKey": format!("{{env:{env_var}}}")
                },
                "models": models_obj
            }),
        );
        next_managed.push(p.id.clone());
    }

    // Rimuove eventuali provider precedentemente gestiti da roomie non più abilitati.
    for old_id in &prev_managed {
        if !next_managed.iter().any(|id| id == old_id) {
            provider_map.remove(old_id);
        }
    }

    let serialized_cfg = serde_json::to_string_pretty(&root)
        .map_err(|e| AppError::Provider(format!("serializzazione opencode.json fallita: {e}")))?;
    write_file_atomic(config_path, &serialized_cfg)?;

    if next_managed.is_empty() {
        let _ = std::fs::remove_file(state_file);
    } else {
        let state_json = serde_json::to_string_pretty(&OpencodeFallbackStateFile {
            managed_provider_ids: next_managed.clone(),
        })
        .map_err(|e| AppError::Provider(format!("serializzazione stato fallback fallita: {e}")))?;
        write_file_atomic(state_file, &state_json)?;
    }

    Ok(OpencodeFallbackStatus {
        active: !next_managed.is_empty(),
        config_path: config_path.to_string_lossy().into_owned(),
        managed_provider_ids: next_managed,
    })
}

/// Rimuove da `opencode.json` solo i provider tracciati dal fallback gestito di `roomie`,
/// lasciando intatto il resto della configurazione utente.
pub fn remove_opencode_managed_fallback_at(
    config_path: &std::path::Path,
    state_file: &std::path::Path,
) -> AppResult<OpencodeFallbackStatus> {
    let managed = load_fallback_state(state_file);
    if !managed.is_empty() && config_path.exists() {
        let raw = std::fs::read_to_string(config_path)?;
        let mut root: Value = serde_json::from_str(&raw).map_err(|e| {
            AppError::Provider(format!(
                "opencode.json esistente non è JSON valido (rimozione annullata): {e}"
            ))
        })?;
        if let Some(provider_map) = root.get_mut("provider").and_then(Value::as_object_mut) {
            for id in &managed {
                provider_map.remove(id);
            }
        }
        let serialized_cfg = serde_json::to_string_pretty(&root).map_err(|e| {
            AppError::Provider(format!("serializzazione opencode.json fallita: {e}"))
        })?;
        write_file_atomic(config_path, &serialized_cfg)?;
    }
    let _ = std::fs::remove_file(state_file);
    Ok(OpencodeFallbackStatus {
        active: false,
        config_path: config_path.to_string_lossy().into_owned(),
        managed_provider_ids: Vec::new(),
    })
}

/// Esegue un test agentico read-only leggero per verificare che un modello API custom
/// supporti il tool calling senza alcun effetto collaterale e senza loggare API key.
pub fn run_agentic_smoke_test(
    provider: &CustomProviderConfig,
    model_id: &str,
    api_key: Option<&str>,
) -> AppResult<AgenticSmokeTestResult> {
    validate_provider(provider)?;
    let trimmed_model = model_id.trim();
    if trimmed_model.is_empty() {
        return Err(AppError::Validation(
            "Seleziona o configura almeno un modello per il test agentico.".into(),
        ));
    }

    use std::io::Read as _;
    let base = provider.base_url.trim().trim_end_matches('/');
    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout_connect(Duration::from_secs(5))
        .timeout_read(Duration::from_secs(15))
        .timeout_write(Duration::from_secs(5))
        .build();
    let cleaned_key = api_key.map(str::trim).filter(|s| !s.is_empty());
    let started = std::time::Instant::now();

    let (tool_name_called, summary) = match provider.protocol {
        ProviderProtocol::OpenaiCompatible => {
            let url = format!("{base}/chat/completions");
            let mut req = agent.post(&url).set("Content-Type", "application/json");
            if let Some(key) = cleaned_key {
                req = req.set("Authorization", &format!("Bearer {key}"));
            }
            let payload = json!({
                "model": trimmed_model,
                "max_tokens": 128,
                "messages": [
                    {
                        "role": "user",
                        "content": "Call the read-only tool get_roomie_status with {\"ping\":\"ok\"}. Do not explain."
                    }
                ],
                "tools": [
                    {
                        "type": "function",
                        "function": {
                            "name": "get_roomie_status",
                            "description": "Read-only smoke test tool.",
                            "parameters": {
                                "type": "object",
                                "properties": {
                                    "ping": { "type": "string" }
                                },
                                "required": ["ping"]
                            }
                        }
                    }
                ],
                "tool_choice": "auto"
            });
            let resp = req
                .send_json(payload)
                .map_err(|e| AppError::Provider(format!("test agentico fallito su {url}: {e}")))?;
            let body: Value =
                serde_json::from_reader(resp.into_reader().take(MAX_PROVIDER_JSON_BYTES))
                    .map_err(|e| AppError::Provider(format!("risposta JSON non valida: {e}")))?;
            let msg = body
                .get("choices")
                .and_then(Value::as_array)
                .and_then(|arr| arr.first())
                .and_then(|c| c.get("message"));
            let called = msg
                .and_then(|m| m.get("tool_calls"))
                .and_then(Value::as_array)
                .and_then(|arr| arr.first())
                .and_then(|tc| tc.get("function"))
                .and_then(|f| f.get("name"))
                .and_then(Value::as_str)
                .or_else(|| {
                    msg.and_then(|m| m.get("function_call"))
                        .and_then(|f| f.get("name"))
                        .and_then(Value::as_str)
                })
                .map(str::to_string);
            let info = match called {
                Some(ref name) => format!("Tool calling OK ({name})"),
                None => "Il modello ha risposto ma non ha invocato il tool read-only.".into(),
            };
            (called, info)
        }
        ProviderProtocol::AnthropicCompatible => {
            let url = format!("{base}/messages");
            let mut req = agent
                .post(&url)
                .set("Content-Type", "application/json")
                .set("anthropic-version", "2023-06-01");
            if let Some(key) = cleaned_key {
                req = req.set("x-api-key", key);
            }
            let payload = json!({
                "model": trimmed_model,
                "max_tokens": 128,
                "messages": [
                    {
                        "role": "user",
                        "content": "Call the read-only tool get_roomie_status with {\"ping\":\"ok\"}."
                    }
                ],
                "tools": [
                    {
                        "name": "get_roomie_status",
                        "description": "Read-only smoke test tool.",
                        "input_schema": {
                            "type": "object",
                            "properties": {
                                "ping": { "type": "string" }
                            },
                            "required": ["ping"]
                        }
                    }
                ]
            });
            let resp = req
                .send_json(payload)
                .map_err(|e| AppError::Provider(format!("test agentico fallito su {url}: {e}")))?;
            let body: Value =
                serde_json::from_reader(resp.into_reader().take(MAX_PROVIDER_JSON_BYTES))
                    .map_err(|e| AppError::Provider(format!("risposta JSON non valida: {e}")))?;
            let called = body
                .get("content")
                .and_then(Value::as_array)
                .and_then(|arr| {
                    arr.iter().find(|block| {
                        block.get("type").and_then(Value::as_str) == Some("tool_use")
                    })
                })
                .and_then(|block| block.get("name"))
                .and_then(Value::as_str)
                .map(str::to_string);
            let info = match called {
                Some(ref name) => format!("Tool calling OK ({name})"),
                None => "Il modello ha risposto ma non ha invocato il tool read-only.".into(),
            };
            (called, info)
        }
    };

    let latency_ms = started.elapsed().as_millis() as u64;
    let supports_tool_calling = tool_name_called.is_some();
    Ok(AgenticSmokeTestResult {
        ok: supports_tool_calling,
        provider_id: provider.id.clone(),
        model_id: trimmed_model.to_string(),
        supports_tool_calling,
        latency_ms,
        tool_name_called,
        summary,
    })
}

/// Endpoint locali noti per auto-discovery opzionale non bloccante.
pub fn known_local_candidates() -> Vec<LocalDiscoveryCandidate> {
    vec![
        LocalDiscoveryCandidate {
            id: "ollama-local".into(),
            label: "Ollama (locale)".into(),
            protocol: ProviderProtocol::OpenaiCompatible,
            base_url: "http://127.0.0.1:11434/v1".into(),
            reachable: false,
            detected_models: vec![],
        },
        LocalDiscoveryCandidate {
            id: "lmstudio-local".into(),
            label: "LM Studio (locale)".into(),
            protocol: ProviderProtocol::OpenaiCompatible,
            base_url: "http://127.0.0.1:1234/v1".into(),
            reachable: false,
            detected_models: vec![],
        },
        LocalDiscoveryCandidate {
            id: "strata-local".into(),
            label: "Strata (locale)".into(),
            protocol: ProviderProtocol::OpenaiCompatible,
            base_url: "http://127.0.0.1:8080/v1".into(),
            reachable: false,
            detected_models: vec![],
        },
    ]
}

/// Esegue un probe TCP veloce (250 ms) sui server LLM locali noti.
pub fn discover_local_candidates() -> Vec<LocalDiscoveryCandidate> {
    let ports: &[(&str, u16)] = &[
        ("ollama-local", 11434),
        ("lmstudio-local", 1234),
        ("strata-local", 8080),
    ];
    let mut candidates = known_local_candidates();
    let timeout = Duration::from_millis(250);
    for cand in &mut candidates {
        if let Some((_, port)) = ports.iter().find(|(id, _)| *id == cand.id) {
            let addr = SocketAddr::from(([127, 0, 0, 1], *port));
            cand.reachable = TcpStream::connect_timeout(&addr, timeout).is_ok();
        }
    }
    candidates
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::thread;

    struct MemoryKeyring(BTreeMap<String, String>);
    impl KeyringBackend for MemoryKeyring {
        fn get_secret(&self, account: &str) -> AppResult<Option<String>> {
            Ok(self.0.get(account).cloned())
        }
        fn set_secret(&self, _account: &str, _secret: &str) -> AppResult<()> {
            Ok(())
        }
        fn delete_secret(&self, _account: &str) -> AppResult<()> {
            Ok(())
        }
    }

    #[test]
    fn validates_anthropic_base_url() {
        let bad_missing_v1 = CustomProviderConfig {
            id: "my-anth".into(),
            display_name: "My Anthropic".into(),
            protocol: ProviderProtocol::AnthropicCompatible,
            base_url: "https://api.example.com".into(),
            models: vec![],
            secret_ref: "provider:my-anth".into(),
        };
        assert!(validate_provider(&bad_missing_v1).is_err());

        let bad_messages = CustomProviderConfig {
            base_url: "https://api.example.com/v1/messages".into(),
            ..bad_missing_v1.clone()
        };
        assert!(validate_provider(&bad_messages).is_err());

        let good = CustomProviderConfig {
            base_url: "https://api.example.com/v1".into(),
            ..bad_missing_v1
        };
        assert!(validate_provider(&good).is_ok());
    }

    #[test]
    fn opencode_injection_never_embeds_raw_secret() {
        let mut secrets = BTreeMap::new();
        secrets.insert("provider:acme".into(), "sk-super-secret-value".into());
        let kr = MemoryKeyring(secrets);

        let provider = CustomProviderConfig {
            id: "acme".into(),
            display_name: "Acme AI".into(),
            protocol: ProviderProtocol::OpenaiCompatible,
            base_url: "https://api.acme.test/v1".into(),
            models: vec![
                CustomModelConfig {
                    id: "acme-1".into(),
                    label: "Acme 1".into(),
                    context_limit: Some(128000),
                    supports_images: true,
                    pinned: true,
                    enabled: true,
                },
                CustomModelConfig {
                    id: "acme-disabled".into(),
                    label: "Acme Disabled".into(),
                    context_limit: None,
                    supports_images: false,
                    pinned: false,
                    enabled: false,
                },
            ],
            secret_ref: "provider:acme".into(),
        };

        let (config_json, env) =
            build_opencode_injection(&[provider], &kr).expect("injection ok");
        let json_str = config_json.expect("config json present");

        assert!(json_str.contains("{env:ROOMIE_PROVIDER_KEY_ACME}"));
        assert!(!json_str.contains("sk-super-secret-value"));
        assert_eq!(
            env.get("ROOMIE_PROVIDER_KEY_ACME").map(String::as_str),
            Some("sk-super-secret-value")
        );

        let parsed: Value = serde_json::from_str(&json_str).expect("valid json");
        let acme_models = &parsed["provider"]["acme"]["models"];
        assert!(acme_models.get("acme-1").is_some());
        assert!(acme_models.get("acme-disabled").is_none());
        assert_eq!(acme_models["acme-1"]["attachment"], true);
        assert_eq!(acme_models["acme-1"]["modalities"]["input"], json!(["text", "image"]));
        assert_eq!(acme_models["acme-1"]["limit"]["context"], 128000);
    }

    #[test]
    fn fetch_remote_models_parses_openai_and_anthropic_headers() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock");
        let addr = listener.local_addr().expect("addr");
        let handle = thread::spawn(move || {
            let mut captured = Vec::new();
            for _ in 0..2 {
                let (mut stream, _) = listener.accept().expect("accept");
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).unwrap_or(0);
                captured.push(String::from_utf8_lossy(&buf[..n]).to_string());
                let body = r#"{"data":[{"id":"m-text","name":"Model Text","context_length":64000},{"id":"m-vis","display_name":"Model Vision","architecture":{"input_modalities":["text","image"]},"context_window":128000},{"id":"m-text"}]}"#;
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes());
                let _ = stream.flush();
            }
            captured
        });

        let openai_models = fetch_remote_models(
            ProviderProtocol::OpenaiCompatible,
            &format!("http://{addr}/v1"),
            Some("test-openai-tok"),
        )
        .expect("openai fetch ok");
        assert_eq!(openai_models.len(), 2);
        assert!(openai_models[0].enabled);
        assert_eq!(openai_models[0].context_limit, Some(64000));
        assert!(!openai_models[0].supports_images);
        assert_eq!(openai_models[1].label, "Model Vision");
        assert!(openai_models[1].supports_images);
        assert_eq!(openai_models[1].context_limit, Some(128000));

        let anthropic_models = fetch_remote_models(
            ProviderProtocol::AnthropicCompatible,
            &format!("http://{addr}/v1"),
            Some("test-anth-tok"),
        )
        .expect("anthropic fetch ok");
        assert_eq!(anthropic_models.len(), 2);

        let headers = handle.join().expect("thread ok");
        assert!(headers[0].to_ascii_lowercase().contains("authorization: bearer test-openai-tok"));
        assert!(headers[1].to_ascii_lowercase().contains("x-api-key: test-anth-tok"));
        assert!(headers[1].to_ascii_lowercase().contains("anthropic-version: 2023-06-01"));
    }

    #[test]
    fn opencode_managed_fallback_is_reversible_and_preserves_user_providers() {
        let dir = std::env::temp_dir().join(format!(
            "roomie-oc-fallback-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).expect("mkdir");
        let cfg_path = dir.join("opencode.json");
        let state_path = dir.join("opencode-fallback.json");

        std::fs::write(
            &cfg_path,
            r#"{"provider":{"user-own":{"name":"User Own","options":{"apiKey":"{env:USER_KEY}"}}}}"#,
        )
        .expect("write initial");

        let providers = vec![
            CustomProviderConfig {
                id: "acme".into(),
                display_name: "Acme".into(),
                protocol: ProviderProtocol::OpenaiCompatible,
                base_url: "https://api.acme.test/v1".into(),
                models: vec![CustomModelConfig {
                    id: "acme-1".into(),
                    label: "Acme 1".into(),
                    context_limit: Some(64000),
                    supports_images: false,
                    pinned: false,
                    enabled: true,
                }],
                secret_ref: "provider:acme".into(),
            },
            CustomProviderConfig {
                id: "user-own".into(),
                display_name: "Should Not Clobber".into(),
                protocol: ProviderProtocol::OpenaiCompatible,
                base_url: "https://api.example.test/v1".into(),
                models: vec![CustomModelConfig {
                    id: "m1".into(),
                    label: "M1".into(),
                    context_limit: None,
                    supports_images: false,
                    pinned: false,
                    enabled: true,
                }],
                secret_ref: "provider:user-own".into(),
            },
        ];

        let applied = apply_opencode_managed_fallback_at(&cfg_path, &state_path, &providers)
            .expect("apply fallback");
        assert!(applied.active);
        assert_eq!(applied.managed_provider_ids, vec!["acme".to_string()]);

        let raw_after = std::fs::read_to_string(&cfg_path).expect("read after apply");
        assert!(raw_after.contains("{env:ROOMIE_PROVIDER_KEY_ACME}"));
        assert!(raw_after.contains("User Own"));
        assert!(!raw_after.contains("Should Not Clobber"));

        let reverted = remove_opencode_managed_fallback_at(&cfg_path, &state_path)
            .expect("revert fallback");
        assert!(!reverted.active);
        assert!(reverted.managed_provider_ids.is_empty());

        let parsed: Value =
            serde_json::from_str(&std::fs::read_to_string(&cfg_path).expect("read after revert"))
                .expect("valid json");
        assert!(parsed["provider"].get("acme").is_none());
        assert!(parsed["provider"].get("user-own").is_some());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn run_agentic_smoke_test_supports_openai_and_anthropic_tool_calls() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock");
        let addr = listener.local_addr().expect("addr");
        let handle = thread::spawn(move || {
            for idx in 0..2 {
                let (mut stream, _) = listener.accept().expect("accept");
                let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
                let mut req = Vec::new();
                let mut buf = [0u8; 4096];
                let mut expected_total: Option<usize> = None;
                while let Ok(n) = stream.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                    req.extend_from_slice(&buf[..n]);
                    if expected_total.is_none() {
                        if let Some(hdr_end) = req.windows(4).position(|w| w == b"\r\n\r\n") {
                            let headers = String::from_utf8_lossy(&req[..hdr_end]);
                            let content_len = headers
                                .lines()
                                .find_map(|line| {
                                    let (k, v) = line.split_once(':')?;
                                    k.trim()
                                        .eq_ignore_ascii_case("content-length")
                                        .then(|| v.trim().parse::<usize>().ok())
                                        .flatten()
                                })
                                .unwrap_or(0);
                            expected_total = Some(hdr_end + 4 + content_len);
                        }
                    }
                    if let Some(total) = expected_total {
                        if req.len() >= total {
                            break;
                        }
                    }
                }
                let body = if idx == 0 {
                    r#"{"choices":[{"message":{"role":"assistant","tool_calls":[{"id":"c1","type":"function","function":{"name":"get_roomie_status","arguments":"{\"ping\":\"ok\"}"}}]}}]}"#
                } else {
                    r#"{"content":[{"type":"tool_use","id":"tu_1","name":"get_roomie_status","input":{"ping":"ok"}}]}"#
                };
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes());
                let _ = stream.flush();
                let _ = stream.shutdown(std::net::Shutdown::Write);
            }
        });

        let openai = CustomProviderConfig {
            id: "oa".into(),
            display_name: "OA".into(),
            protocol: ProviderProtocol::OpenaiCompatible,
            base_url: format!("http://{addr}/v1"),
            models: vec![],
            secret_ref: "provider:oa".into(),
        };
        let r1 = run_agentic_smoke_test(&openai, "gpt-test", Some("tok")).expect("oa ok");
        assert!(r1.ok);
        assert!(r1.supports_tool_calling);
        assert_eq!(r1.tool_name_called.as_deref(), Some("get_roomie_status"));

        let anth = CustomProviderConfig {
            id: "an".into(),
            display_name: "AN".into(),
            protocol: ProviderProtocol::AnthropicCompatible,
            base_url: format!("http://{addr}/v1"),
            models: vec![],
            secret_ref: "provider:an".into(),
        };
        let r2 = run_agentic_smoke_test(&anth, "claude-test", Some("tok")).expect("an ok");
        assert!(r2.ok);
        assert!(r2.supports_tool_calling);
        assert_eq!(r2.tool_name_called.as_deref(), Some("get_roomie_status"));

        handle.join().expect("thread ok");
    }

    #[test]
    fn validate_provider_rejects_url_credentials_and_bad_secret_ref_and_collisions() {
        let base = CustomProviderConfig {
            id: "my-api".into(),
            display_name: "My API".into(),
            protocol: ProviderProtocol::OpenaiCompatible,
            base_url: "https://user:secret@api.example.test/v1".into(),
            models: vec![CustomModelConfig {
                id: "m1".into(),
                label: "M1".into(),
                context_limit: None,
                supports_images: false,
                pinned: false,
                enabled: true,
            }],
            secret_ref: "provider:my-api".into(),
        };
        assert!(validate_provider(&base).is_err());

        let mut bad_ref = base.clone();
        bad_ref.base_url = "https://api.example.test/v1".into();
        bad_ref.secret_ref = "stt:openai_compatible".into();
        assert!(validate_provider(&bad_ref).is_err());

        let mut p1 = base.clone();
        p1.base_url = "https://api.example.test/v1".into();
        let mut p2 = p1.clone();
        p2.id = "my_api".into();
        p2.secret_ref = "provider:my_api".into();
        struct DummyKr;
        impl KeyringBackend for DummyKr {
            fn get_secret(&self, _: &str) -> AppResult<Option<String>> {
                Ok(None)
            }
            fn set_secret(&self, _: &str, _: &str) -> AppResult<()> {
                Ok(())
            }
            fn delete_secret(&self, _: &str) -> AppResult<()> {
                Ok(())
            }
        }
        assert!(build_opencode_injection(&[p1, p2], &DummyKr).is_err());
    }
}
