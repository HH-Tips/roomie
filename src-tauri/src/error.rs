use serde::Serialize;
use thiserror::Error;

/// Errori unificati serializzabili verso il frontend React via Tauri IPC.
#[derive(Debug, Error)]
pub enum AppError {
    #[error("stato interno non disponibile: {0}")]
    State(String),

    #[error("input non valido: {0}")]
    Validation(String),

    #[error("operazione di piattaforma non riuscita: {0}")]
    Platform(String),

    #[error("errore I/O: {0}")]
    Io(#[from] std::io::Error),

    #[error("errore ACP v1: {0}")]
    Acp(String),

    #[error("errore archiviazione: {0}")]
    Storage(String),

    #[error("errore keyring OS: {0}")]
    Keyring(String),

    #[error("errore contesto: {0}")]
    Context(String),

    #[error("errore provider modello: {0}")]
    Provider(String),

    #[error("errore handoff esterno: {0}")]
    Handoff(String),

    #[error("errore trascrizione vocale (STT): {0}")]
    Stt(String),

    #[error("risorsa non trovata: {0}")]
    NotFound(String),
}

#[derive(Debug, Serialize)]
pub struct ErrorPayload {
    pub code: &'static str,
    pub message: String,
}

impl AppError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::State(_) => "STATE_ERROR",
            Self::Validation(_) => "VALIDATION_ERROR",
            Self::Platform(_) => "PLATFORM_ERROR",
            Self::Io(_) => "IO_ERROR",
            Self::Acp(_) => "ACP_ERROR",
            Self::Storage(_) => "STORAGE_ERROR",
            Self::Keyring(_) => "KEYRING_ERROR",
            Self::Context(_) => "CONTEXT_ERROR",
            Self::Provider(_) => "PROVIDER_ERROR",
            Self::Handoff(_) => "HANDOFF_ERROR",
            Self::Stt(_) => "STT_ERROR",
            Self::NotFound(_) => "NOT_FOUND",
        }
    }
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        ErrorPayload {
            code: self.code(),
            message: self.to_string(),
        }
        .serialize(serializer)
    }
}

pub type AppResult<T> = Result<T, AppError>;
