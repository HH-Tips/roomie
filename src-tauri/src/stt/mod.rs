//! Modulo input vocale push-to-talk (STT pre-prompt).
//!
//! Invariante architetturale:
//! Alcuni harness ACP (es. OpenCode) ignorano i blocchi `audio` in `session/prompt`.
//! Per questo la trascrizione avviene SEMPRE dentro `roomie` prima dell'invio del prompt.

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SttBackendKind {
    LocalWhisper,
    OpenaiCompatibleApi,
    Disabled,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SttConfig {
    pub backend: SttBackendKind,
    #[serde(default)]
    pub whisper_binary: Option<String>,
    #[serde(default)]
    pub api_endpoint: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub language: Option<String>,
}

impl Default for SttConfig {
    fn default() -> Self {
        Self {
            backend: SttBackendKind::LocalWhisper,
            whisper_binary: Some("whisper-cli".into()),
            api_endpoint: None,
            model: Some("base".into()),
            language: Some("it".into()),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptionResult {
    pub text: String,
    pub backend: SttBackendKind,
    pub duration_ms: u64,
}

/// Valida la configurazione STT prima di avviare una trascrizione push-to-talk.
pub fn validate_stt_config(config: &SttConfig) -> AppResult<()> {
    match config.backend {
        SttBackendKind::Disabled => Err(AppError::Stt(
            "STT disabilitato nelle impostazioni".into(),
        )),
        SttBackendKind::OpenaiCompatibleApi => {
            let endpoint = config.api_endpoint.as_deref().unwrap_or("").trim();
            if !(endpoint.starts_with("http://") || endpoint.starts_with("https://")) {
                return Err(AppError::Validation(
                    "apiEndpoint STT deve iniziare con http:// o https://".into(),
                ));
            }
            Ok(())
        }
        SttBackendKind::LocalWhisper => Ok(()),
    }
}
