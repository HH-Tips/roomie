//! Modulo input vocale push-to-talk (STT pre-prompt).
//!
//! Invariante architetturale:
//! Alcuni harness ACP (es. OpenCode) ignorano i blocchi `audio` in `session/prompt`.
//! Per questo la trascrizione avviene SEMPRE dentro `roomie` prima dell'invio del prompt.

use std::path::PathBuf;
use std::process::Command;
use std::sync::Mutex;
use std::time::Instant;

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::platform::AudioRecorderBackend;

/// Account nel keyring OS usato per l'eventuale API key dell'endpoint STT OpenAI-compatibile.
pub const STT_KEYRING_ACCOUNT: &str = "stt:openai_compatible";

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
            language: Some("auto".into()),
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

/// Normalizza l'endpoint OpenAI-compatibile aggiungendo `/audio/transcriptions` se termina con `/v1`.
pub fn normalize_openai_stt_endpoint(endpoint: &str) -> AppResult<String> {
    let trimmed = endpoint.trim();
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return Err(AppError::Validation(
            "apiEndpoint STT deve iniziare con http:// o https://".into(),
        ));
    }
    let no_slash = trimmed.trim_end_matches('/');
    if no_slash.ends_with("/v1") {
        Ok(format!("{no_slash}/audio/transcriptions"))
    } else {
        Ok(trimmed.to_string())
    }
}

/// Ripulisce l'output di Whisper CLI rimuovendo eventuali timestamp tra parentesi quadre.
pub fn clean_whisper_output(raw: &str) -> String {
    let mut parts: Vec<&str> = Vec::new();
    for line in raw.lines() {
        let mut s = line.trim();
        if s.starts_with('[') && s.contains("-->") {
            if let Some(idx) = s.find(']') {
                s = s[idx + 1..].trim();
            }
        }
        if !s.is_empty() {
            parts.push(s);
        }
    }
    parts.join(" ")
}

/// Costruisce un payload RFC 7578 `multipart/form-data` per `/audio/transcriptions`.
pub fn build_multipart_transcription_body(
    boundary: &str,
    wav_bytes: &[u8],
    model: &str,
    language: Option<&str>,
) -> Vec<u8> {
    let mut body = Vec::with_capacity(wav_bytes.len() + 512);
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\n{model}\r\n"
        )
        .as_bytes(),
    );
    if let Some(lang) = language.map(str::trim).filter(|l| !l.is_empty() && !l.eq_ignore_ascii_case("auto")) {
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"language\"\r\n\r\n{lang}\r\n"
            )
            .as_bytes(),
        );
    }
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"audio.wav\"\r\nContent-Type: audio/wav\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(wav_bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    body
}

struct TempWavFile(PathBuf);

impl Drop for TempWavFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// Trascrive i byte WAV PCM usando il backend configurato (locale Whisper o API OpenAI-compatibile).
pub fn transcribe_wav_bytes(
    wav_bytes: &[u8],
    config: &SttConfig,
    api_key: Option<&str>,
    duration_ms: u64,
) -> AppResult<TranscriptionResult> {
    validate_stt_config(config)?;
    if wav_bytes.len() <= 44 {
        return Err(AppError::Stt("Registrazione vuota o troppo breve".into()));
    }

    let text = match config.backend {
        SttBackendKind::Disabled => {
            return Err(AppError::Stt(
                "STT disabilitato nelle impostazioni".into(),
            ));
        }
        SttBackendKind::LocalWhisper => {
            let bin = config
                .whisper_binary
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("whisper-cli");
            let wav_path = std::env::temp_dir().join(format!(
                "roomie-stt-in-{}.wav",
                uuid::Uuid::new_v4()
            ));
            std::fs::write(&wav_path, wav_bytes)?;
            let _cleanup = TempWavFile(wav_path.clone());

            let mut cmd = Command::new(bin);
            crate::platform::hide_console_window(&mut cmd);
            cmd.arg("-f").arg(&wav_path).arg("-np").arg("-nt");
            if let Some(model) = config
                .model
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                cmd.arg("-m").arg(model);
            }
            if let Some(lang) = config
                .language
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("auto"))
            {
                cmd.arg("-l").arg(lang);
            }

            let out = cmd.output().map_err(|e| {
                AppError::Stt(format!("impossibile eseguire '{bin}': {e}"))
            })?;
            if !out.status.success() {
                let stderr = String::from_utf8_lossy(&out.stderr);
                let msg = stderr.trim();
                return Err(AppError::Stt(if msg.is_empty() {
                    format!("'{bin}' terminato con stato {}", out.status)
                } else {
                    format!("'{bin}' fallito: {msg}")
                }));
            }
            clean_whisper_output(&String::from_utf8_lossy(&out.stdout))
        }
        SttBackendKind::OpenaiCompatibleApi => {
            let url =
                normalize_openai_stt_endpoint(config.api_endpoint.as_deref().unwrap_or(""))?;
            let model = config
                .model
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("whisper-1");
            let boundary = format!("roomie-stt-{}", uuid::Uuid::new_v4().simple());
            let body = build_multipart_transcription_body(
                &boundary,
                wav_bytes,
                model,
                config.language.as_deref(),
            );
            let mut req = ureq::post(&url)
                .set("Content-Type", &format!("multipart/form-data; boundary={boundary}"))
                .timeout(std::time::Duration::from_secs(60));
            if let Some(key) = api_key.map(str::trim).filter(|k| !k.is_empty()) {
                req = req.set("Authorization", &format!("Bearer {key}"));
            }
            let resp = req.send_bytes(&body).map_err(|e| {
                AppError::Stt(format!("richiesta STT API fallita: {e}"))
            })?;
            let raw = resp.into_string().map_err(|e| {
                AppError::Stt(format!("risposta STT API non leggibile: {e}"))
            })?;
            if let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) {
                if let Some(t) = json.get("text").and_then(|v| v.as_str()) {
                    t.trim().to_string()
                } else {
                    raw.trim().to_string()
                }
            } else {
                raw.trim().to_string()
            }
        }
    };

    Ok(TranscriptionResult {
        text,
        backend: config.backend,
        duration_ms,
    })
}

/// Gestore runtime push-to-talk gestito da Tauri.
pub struct SttManager {
    recorder: Box<dyn AudioRecorderBackend>,
    started_at: Mutex<Option<Instant>>,
}

impl SttManager {
    pub fn new(recorder: Box<dyn AudioRecorderBackend>) -> Self {
        Self {
            recorder,
            started_at: Mutex::new(None),
        }
    }

    pub fn start_recording(&self, config: &SttConfig) -> AppResult<()> {
        validate_stt_config(config)?;
        self.recorder.start_recording()?;
        if let Ok(mut guard) = self.started_at.lock() {
            *guard = Some(Instant::now());
        }
        Ok(())
    }

    pub fn stop_and_transcribe(
        &self,
        config: &SttConfig,
        api_key: Option<&str>,
    ) -> AppResult<TranscriptionResult> {
        let wav_bytes = self.recorder.stop_recording()?;
        let duration_ms = self
            .started_at
            .lock()
            .ok()
            .and_then(|mut g| g.take())
            .map(|t| t.elapsed().as_millis() as u64)
            .unwrap_or(0);
        transcribe_wav_bytes(&wav_bytes, config, api_key, duration_ms)
    }

    pub fn cancel_recording(&self) {
        if let Ok(mut guard) = self.started_at.lock() {
            *guard = None;
        }
        self.recorder.cancel_recording();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clean_whisper_output_strips_timestamps_and_joins_lines() {
        let raw = "\n[00:00:00.000 --> 00:00:01.500]  Ciao mondo\n[00:00:01.500 --> 00:00:03.000] come va?\n";
        assert_eq!(clean_whisper_output(raw), "Ciao mondo come va?");
        assert_eq!(clean_whisper_output("  plain text \n line two "), "plain text line two");
    }

    #[test]
    fn normalize_openai_stt_endpoint_appends_transcriptions_path() {
        assert_eq!(
            normalize_openai_stt_endpoint("https://api.openai.com/v1").unwrap(),
            "https://api.openai.com/v1/audio/transcriptions"
        );
        assert_eq!(
            normalize_openai_stt_endpoint("https://api.openai.com/v1/").unwrap(),
            "https://api.openai.com/v1/audio/transcriptions"
        );
        assert_eq!(
            normalize_openai_stt_endpoint("http://127.0.0.1:8080/custom/stt").unwrap(),
            "http://127.0.0.1:8080/custom/stt"
        );
        assert!(normalize_openai_stt_endpoint("ftp://bad").is_err());
    }

    #[test]
    fn build_multipart_transcription_body_contains_expected_parts() {
        let body = build_multipart_transcription_body("BOUND", b"RIFFDATA", "whisper-1", Some("it"));
        let text = String::from_utf8_lossy(&body);
        assert!(text.contains("--BOUND\r\n"));
        assert!(text.contains("name=\"model\"\r\n\r\nwhisper-1"));
        assert!(text.contains("name=\"language\"\r\n\r\nit"));
        assert!(text.contains("filename=\"audio.wav\""));
        assert!(text.contains("RIFFDATA"));
        assert!(text.ends_with("--BOUND--\r\n"));

        let auto_body =
            build_multipart_transcription_body("B2", b"RIFF", "whisper-1", Some("auto"));
        assert!(!String::from_utf8_lossy(&auto_body).contains("name=\"language\""));
    }

    #[cfg(unix)]
    #[test]
    fn transcribe_wav_bytes_local_whisper_mock_script() {
        use std::os::unix::fs::PermissionsExt;

        let dir = std::env::temp_dir().join(format!("roomie-stt-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let script = dir.join("mock-whisper.sh");
        std::fs::write(
            &script,
            "#!/bin/sh\necho '[00:00:00.000 --> 00:00:01.000]  hello from mock whisper'\n",
        )
        .unwrap();
        let mut perms = std::fs::metadata(&script).unwrap().permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&script, perms).unwrap();

        let cfg = SttConfig {
            backend: SttBackendKind::LocalWhisper,
            whisper_binary: Some(script.to_string_lossy().into_owned()),
            api_endpoint: None,
            model: Some("base".into()),
            language: Some("en".into()),
        };
        let wav = vec![0u8; 64];
        let res = transcribe_wav_bytes(&wav, &cfg, None, 1234).expect("mock transcription ok");
        assert_eq!(res.text, "hello from mock whisper");
        assert_eq!(res.backend, SttBackendKind::LocalWhisper);
        assert_eq!(res.duration_ms, 1234);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
