//! Modulo input vocale push-to-talk (STT pre-prompt).
//!
//! Invariante architetturale:
//! Alcuni harness ACP (es. OpenCode) ignorano i blocchi `audio` in `session/prompt`.
//! Per questo la trascrizione avviene SEMPRE dentro `roomie` prima dell'invio del prompt.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::platform::AudioRecorderBackend;
use crate::storage::StoragePaths;

pub mod whisper;

/// Account nel keyring OS usato per l'eventuale API key dell'endpoint STT OpenAI-compatibile.
pub const STT_KEYRING_ACCOUNT: &str = "stt:openai_compatible";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SttBackendKind {
    LocalWhisper,
    OpenaiCompatibleApi,
    Disabled,
}

/// Dispositivo / memoria di destinazione per il caricamento del modello `whisper.cpp`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WhisperComputeDevice {
    /// Carica il modello in RAM e forza l'esecuzione su CPU (`-ng` / `--no-gpu`).
    #[default]
    CpuRam,
    /// Usa l'accelerazione GPU/VRAM quando disponibile nella build di `whisper.cpp`.
    GpuVram,
}

/// Numero di thread CPU logici rilevati sul sistema (almeno 1, limitato a 256).
pub fn available_cpu_threads() -> u16 {
    std::thread::available_parallelism()
        .map(|n| n.get().clamp(1, 256) as u16)
        .unwrap_or(4)
}

/// Numero di thread CPU predefinito per la trascrizione locale (max 4, o meno su CPU piccole).
pub fn default_cpu_threads() -> u16 {
    available_cpu_threads().clamp(1, 4)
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
    #[serde(default)]
    pub compute_device: WhisperComputeDevice,
    #[serde(default = "default_cpu_threads")]
    pub threads: u16,
}

impl Default for SttConfig {
    fn default() -> Self {
        Self {
            backend: SttBackendKind::LocalWhisper,
            whisper_binary: Some("whisper-cli".into()),
            api_endpoint: None,
            model: Some("base".into()),
            language: Some("auto".into()),
            compute_device: WhisperComputeDevice::CpuRam,
            threads: default_cpu_threads(),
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

/// Valida la configurazione STT prima del salvataggio o di avviare una trascrizione.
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
        SttBackendKind::LocalWhisper => {
            if config.threads == 0 || config.threads > 256 {
                return Err(AppError::Validation(
                    "Il numero di thread CPU deve essere compreso tra 1 e 256".into(),
                ));
            }
            Ok(())
        }
    }
}

/// Verifica che il backend STT selezionato sia pronto all'uso (binario e modello presenti per Whisper locale).
pub fn validate_stt_ready(config: &SttConfig, whisper_dir: &Path) -> AppResult<()> {
    validate_stt_config(config)?;
    if config.backend == SttBackendKind::LocalWhisper {
        whisper::resolve_whisper_binary(config, whisper_dir)?;
        whisper::resolve_whisper_model_path(config.model.as_deref(), whisper_dir)?;
    }
    Ok(())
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

fn sanitize_multipart_value(raw: &str) -> String {
    raw.chars()
        .filter(|c| !matches!(c, '\r' | '\n' | '\0' | '"'))
        .collect()
}

/// Costruisce un payload RFC 7578 `multipart/form-data` per `/audio/transcriptions`.
pub fn build_multipart_transcription_body(
    boundary: &str,
    wav_bytes: &[u8],
    model: &str,
    language: Option<&str>,
) -> Vec<u8> {
    let safe_model = sanitize_multipart_value(model.trim());
    let mut body = Vec::with_capacity(wav_bytes.len() + 512);
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\n{safe_model}\r\n"
        )
        .as_bytes(),
    );
    if let Some(lang) = language
        .map(str::trim)
        .filter(|l| {
            !l.is_empty()
                && !l.eq_ignore_ascii_case("auto")
                && l.chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        })
    {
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

/// Costruisce la lista di argomenti CLI per `whisper-cli` (inclusi `-ng` per CPU/RAM e `-t N`).
pub fn build_whisper_cli_args(
    wav_path: &Path,
    model_path: &Path,
    config: &SttConfig,
) -> Vec<String> {
    let threads = config.threads.clamp(1, 256);
    let mut args = vec![
        "-f".into(),
        wav_path.to_string_lossy().into_owned(),
        "-m".into(),
        model_path.to_string_lossy().into_owned(),
        "-np".into(),
        "-nt".into(),
        "-t".into(),
        threads.to_string(),
    ];
    if config.compute_device == WhisperComputeDevice::CpuRam {
        args.push("-ng".into());
    }
    if let Some(lang) = config
        .language
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("auto"))
    {
        args.push("-l".into());
        args.push(lang.into());
    }
    args
}

/// Trascrive i byte WAV PCM usando il backend configurato e una specifica directory dati Whisper.
pub fn transcribe_wav_bytes_with_dir(
    wav_bytes: &[u8],
    config: &SttConfig,
    api_key: Option<&str>,
    duration_ms: u64,
    whisper_dir: &Path,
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
            let bin_path = whisper::resolve_whisper_binary(config, whisper_dir)?;
            let model_path = whisper::resolve_whisper_model_path(config.model.as_deref(), whisper_dir)?;
            let tmp_dir = whisper_dir.join(".tmp");
            std::fs::create_dir_all(&tmp_dir)?;
            crate::platform::restrict_private_dir_permissions(&tmp_dir);
            let wav_path = tmp_dir.join(format!(
                "roomie-stt-in-{}.wav",
                uuid::Uuid::new_v4()
            ));
            std::fs::write(&wav_path, wav_bytes)?;
            crate::platform::restrict_private_file_permissions(&wav_path);
            let _cleanup = TempWavFile(wav_path.clone());

            let args = build_whisper_cli_args(&wav_path, &model_path, config);
            let mut cmd = Command::new(&bin_path);
            crate::platform::hide_console_window(&mut cmd);
            cmd.args(&args);

            let out = cmd.output().map_err(|e| {
                AppError::Stt(format!(
                    "impossibile eseguire '{}': {e}",
                    bin_path.display()
                ))
            })?;
            if !out.status.success() {
                let stderr = String::from_utf8_lossy(&out.stderr);
                let msg = stderr.trim();
                return Err(AppError::Stt(if msg.is_empty() {
                    format!("'{}' terminato con stato {}", bin_path.display(), out.status)
                } else {
                    format!("'{}' fallito: {msg}", bin_path.display())
                }));
            }
            clean_whisper_output(&String::from_utf8_lossy(&out.stdout))
        }
        SttBackendKind::OpenaiCompatibleApi => {
            use std::io::Read as _;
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
            let agent = ureq::AgentBuilder::new()
                .redirects(0)
                .timeout_connect(std::time::Duration::from_secs(10))
                .timeout_read(std::time::Duration::from_secs(60))
                .timeout_write(std::time::Duration::from_secs(60))
                .build();
            let mut req = agent
                .post(&url)
                .set("Content-Type", &format!("multipart/form-data; boundary={boundary}"));
            if let Some(key) = api_key.map(str::trim).filter(|k| !k.is_empty()) {
                req = req.set("Authorization", &format!("Bearer {key}"));
            }
            let resp = req.send_bytes(&body).map_err(|e| {
                AppError::Stt(format!("richiesta STT API fallita: {e}"))
            })?;
            let mut raw_bytes = Vec::new();
            resp.into_reader()
                .take(4 * 1024 * 1024)
                .read_to_end(&mut raw_bytes)
                .map_err(|e| AppError::Stt(format!("risposta STT API non leggibile: {e}")))?;
            let raw = String::from_utf8_lossy(&raw_bytes).into_owned();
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

/// Trascrive i byte WAV PCM usando il backend configurato (risolve `whisper_dir` dai percorsi runtime).
pub fn transcribe_wav_bytes(
    wav_bytes: &[u8],
    config: &SttConfig,
    api_key: Option<&str>,
    duration_ms: u64,
) -> AppResult<TranscriptionResult> {
    let whisper_dir = StoragePaths::resolve()?.whisper_dir;
    transcribe_wav_bytes_with_dir(wav_bytes, config, api_key, duration_ms, &whisper_dir)
}

/// Gestore runtime push-to-talk e download `whisper.cpp` gestito da Tauri.
pub struct SttManager {
    recorder: Box<dyn AudioRecorderBackend>,
    started_at: Mutex<Option<Instant>>,
    active_download_cancel: Mutex<Option<Arc<AtomicBool>>>,
}

/// Guardia RAII che rilascia automaticamente lo slot di download STT anche in caso di panic.
pub struct DownloadSlotGuard {
    manager: Arc<SttManager>,
    pub cancel: Arc<AtomicBool>,
}

impl Drop for DownloadSlotGuard {
    fn drop(&mut self) {
        self.manager.finish_download(&self.cancel);
    }
}

impl SttManager {
    pub fn new(recorder: Box<dyn AudioRecorderBackend>) -> Self {
        Self {
            recorder,
            started_at: Mutex::new(None),
            active_download_cancel: Mutex::new(None),
        }
    }

    pub fn start_recording(&self, config: &SttConfig, whisper_dir: &Path) -> AppResult<()> {
        validate_stt_ready(config, whisper_dir)?;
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
        whisper_dir: &Path,
    ) -> AppResult<TranscriptionResult> {
        let wav_bytes = self.recorder.stop_recording()?;
        let duration_ms = self
            .started_at
            .lock()
            .ok()
            .and_then(|mut g| g.take())
            .map(|t| t.elapsed().as_millis() as u64)
            .unwrap_or(0);
        transcribe_wav_bytes_with_dir(&wav_bytes, config, api_key, duration_ms, whisper_dir)
    }

    pub fn cancel_recording(&self) {
        if let Ok(mut guard) = self.started_at.lock() {
            *guard = None;
        }
        self.recorder.cancel_recording();
    }

    pub fn begin_download_guard(self: &Arc<Self>) -> AppResult<DownloadSlotGuard> {
        let cancel = self.begin_download()?;
        Ok(DownloadSlotGuard {
            manager: Arc::clone(self),
            cancel,
        })
    }

    pub fn begin_download(&self) -> AppResult<Arc<AtomicBool>> {
        let mut guard = self
            .active_download_cancel
            .lock()
            .map_err(|_| AppError::State("mutex download STT corrotto".into()))?;
        if guard.is_some() {
            return Err(AppError::Stt("Un altro download whisper.cpp è già in corso".into()));
        }
        let token = Arc::new(AtomicBool::new(false));
        *guard = Some(Arc::clone(&token));
        Ok(token)
    }

    pub fn finish_download(&self, token: &Arc<AtomicBool>) {
        if let Ok(mut guard) = self.active_download_cancel.lock() {
            if guard
                .as_ref()
                .map(|cur| Arc::ptr_eq(cur, token))
                .unwrap_or(false)
            {
                *guard = None;
            }
        }
    }

    pub fn cancel_download(&self) {
        if let Ok(guard) = self.active_download_cancel.lock() {
            if let Some(ref token) = *guard {
                token.store(true, Ordering::Relaxed);
            }
        }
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

    #[test]
    fn build_whisper_cli_args_handles_cpu_gpu_threads_and_language() {
        let wav = Path::new("/tmp/in.wav");
        let model = Path::new("/tmp/ggml-base.bin");

        let cpu_cfg = SttConfig {
            backend: SttBackendKind::LocalWhisper,
            whisper_binary: Some("whisper-cli".into()),
            api_endpoint: None,
            model: Some("base".into()),
            language: Some("it".into()),
            compute_device: WhisperComputeDevice::CpuRam,
            threads: 6,
        };
        assert_eq!(
            build_whisper_cli_args(wav, model, &cpu_cfg),
            vec!["-f", "/tmp/in.wav", "-m", "/tmp/ggml-base.bin", "-np", "-nt", "-t", "6", "-ng", "-l", "it"]
        );

        let gpu_cfg = SttConfig {
            compute_device: WhisperComputeDevice::GpuVram,
            language: Some("auto".into()),
            threads: 2,
            ..cpu_cfg
        };
        assert_eq!(
            build_whisper_cli_args(wav, model, &gpu_cfg),
            vec!["-f", "/tmp/in.wav", "-m", "/tmp/ggml-base.bin", "-np", "-nt", "-t", "2"]
        );
    }

    #[test]
    fn stt_config_legacy_toml_uses_defaults() {
        let legacy = r#"
backend = "local_whisper"
whisperBinary = "whisper-cli"
model = "small"
language = "it"
"#;
        let parsed: SttConfig = toml::from_str(legacy).expect("parse legacy stt config");
        assert_eq!(parsed.compute_device, WhisperComputeDevice::CpuRam);
        assert_eq!(parsed.threads, default_cpu_threads());
        assert_eq!(parsed.model.as_deref(), Some("small"));
    }

    #[cfg(unix)]
    #[test]
    fn transcribe_wav_bytes_local_whisper_mock_script_passes_flags() {
        use std::os::unix::fs::PermissionsExt;

        let dir = std::env::temp_dir().join(format!("roomie-stt-test-{}", uuid::Uuid::new_v4()));
        let models_dir = whisper::whisper_models_dir(&dir);
        std::fs::create_dir_all(&models_dir).unwrap();
        std::fs::write(models_dir.join("ggml-base.bin"), b"lmgg\x01\x02\x03\x04").unwrap();

        let args_log = dir.join("args.txt");
        let script = dir.join("mock-whisper.sh");
        std::fs::write(
            &script,
            format!(
                "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"{}\"\necho '[00:00:00.000 --> 00:00:01.000]  hello from mock whisper'\n",
                args_log.display()
            ),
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
            compute_device: WhisperComputeDevice::CpuRam,
            threads: 3,
        };
        let wav = vec![0u8; 64];
        let res = transcribe_wav_bytes_with_dir(&wav, &cfg, None, 1234, &dir)
            .expect("mock transcription ok");
        assert_eq!(res.text, "hello from mock whisper");
        assert_eq!(res.backend, SttBackendKind::LocalWhisper);
        assert_eq!(res.duration_ms, 1234);

        let recorded = std::fs::read_to_string(&args_log).unwrap();
        let recorded_lines: Vec<&str> = recorded.lines().collect();
        assert!(recorded_lines.contains(&"-ng"));
        assert!(recorded_lines.contains(&"-t"));
        assert!(recorded_lines.contains(&"3"));
        assert!(recorded_lines.contains(&"-l"));
        assert!(recorded_lines.contains(&"en"));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
