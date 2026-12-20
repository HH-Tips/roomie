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

    let trimmed = provider.base_url.trim().trim_end_matches('/');
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return Err(AppError::Validation(
            "baseUrl deve iniziare con http:// o https://".into(),
        ));
    }

    if provider.protocol == ProviderProtocol::AnthropicCompatible {
        if trimmed.contains("/messages") {
            return Err(AppError::Validation(
                "Per provider Anthropic-compatibili il baseUrl non deve includere /messages".into(),
            ));
        }
        if !trimmed.ends_with("/v1") {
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

/// Interroga `GET <base_url>/models` per importare automaticamente tutti i modelli disponibili.
///
/// Invariante di sicurezza: non loggare né restituire mai l'API key o l'header `Authorization`.
pub fn fetch_remote_models(
    protocol: ProviderProtocol,
    base_url: &str,
    api_key: Option<&str>,
) -> AppResult<Vec<CustomModelConfig>> {
    let trimmed = base_url.trim().trim_end_matches('/');
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return Err(AppError::Validation(
            "baseUrl deve iniziare con http:// o https://".into(),
        ));
    }

    let url = format!("{trimmed}/models");
    let agent = ureq::AgentBuilder::new()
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
    let body: Value = resp
        .into_json()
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

    for p in providers {
        validate_provider(p)?;

        let env_var = provider_env_var_name(&p.id);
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
}
