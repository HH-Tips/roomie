use std::sync::Arc;

use tauri::{Emitter, State};

use crate::drawer::AppState;
use crate::error::{AppError, AppResult};
use crate::platform::current_keyring;
use crate::stt::whisper::{
    delete_whisper_model, download_whisper_binary, download_whisper_model,
    inspect_whisper_environment, WhisperEnvironmentStatus, STT_DOWNLOAD_PROGRESS_EVENT,
};
use crate::stt::{validate_stt_config, SttConfig, SttManager, TranscriptionResult, STT_KEYRING_ACCOUNT};

#[tauri::command]
pub fn stt_validate_config(config: SttConfig) -> AppResult<()> {
    validate_stt_config(&config)
}

#[tauri::command]
pub fn stt_get_config(state: State<'_, Arc<AppState>>) -> AppResult<SttConfig> {
    state.get_stt_config()
}

#[tauri::command]
pub fn stt_update_config(
    state: State<'_, Arc<AppState>>,
    config: SttConfig,
) -> AppResult<SttConfig> {
    state.update_stt_config(config)
}

#[tauri::command]
pub fn stt_set_api_key(secret: String) -> AppResult<()> {
    current_keyring().set_secret(STT_KEYRING_ACCOUNT, secret.trim())
}

#[tauri::command]
pub fn stt_has_api_key() -> AppResult<bool> {
    current_keyring().has_secret(STT_KEYRING_ACCOUNT)
}

#[tauri::command]
pub fn stt_delete_api_key() -> AppResult<()> {
    current_keyring().delete_secret(STT_KEYRING_ACCOUNT)
}

#[tauri::command]
pub fn stt_start_recording(
    state: State<'_, Arc<AppState>>,
    stt: State<'_, Arc<SttManager>>,
) -> AppResult<()> {
    let config = state.get_stt_config()?;
    let whisper_dir = state.whisper_dir()?;
    stt.start_recording(&config, &whisper_dir)
}

#[tauri::command]
pub async fn stt_stop_and_transcribe(
    state: State<'_, Arc<AppState>>,
    stt: State<'_, Arc<SttManager>>,
) -> AppResult<TranscriptionResult> {
    let config = state.get_stt_config()?;
    let whisper_dir = state.whisper_dir()?;
    let api_key = match config.backend {
        crate::stt::SttBackendKind::OpenaiCompatibleApi => current_keyring()
            .get_secret(STT_KEYRING_ACCOUNT)
            .ok()
            .flatten(),
        _ => None,
    };
    let stt_manager = Arc::clone(stt.inner());
    tauri::async_runtime::spawn_blocking(move || {
        stt_manager.stop_and_transcribe(&config, api_key.as_deref(), &whisper_dir)
    })
    .await
    .map_err(|e| AppError::Stt(format!("errore task trascrizione STT: {e}")))?
}

#[tauri::command]
pub fn stt_cancel_recording(stt: State<'_, Arc<SttManager>>) -> AppResult<()> {
    stt.cancel_recording();
    Ok(())
}

#[tauri::command]
pub fn stt_whisper_status(state: State<'_, Arc<AppState>>) -> AppResult<WhisperEnvironmentStatus> {
    let config = state.get_stt_config()?;
    let whisper_dir = state.whisper_dir()?;
    Ok(inspect_whisper_environment(&config, &whisper_dir))
}

#[tauri::command]
pub async fn stt_download_whisper_binary(
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    stt: State<'_, Arc<SttManager>>,
    prefer_gpu: Option<bool>,
) -> AppResult<WhisperEnvironmentStatus> {
    let config = state.get_stt_config()?;
    let whisper_dir = state.whisper_dir()?;
    let cancel = stt.begin_download()?;
    let stt_manager = Arc::clone(stt.inner());
    let app_handle = app.clone();
    let dir_for_task = whisper_dir.clone();
    let want_gpu = prefer_gpu.unwrap_or(false);

    let result = tauri::async_runtime::spawn_blocking(move || {
        let res = download_whisper_binary(&dir_for_task, want_gpu, &cancel, |progress| {
            let _ = app_handle.emit(STT_DOWNLOAD_PROGRESS_EVENT, &progress);
        });
        stt_manager.finish_download(&cancel);
        res
    })
    .await
    .map_err(|e| AppError::Stt(format!("errore task download whisper.cpp: {e}")))?;

    result?;
    Ok(inspect_whisper_environment(&config, &whisper_dir))
}

#[tauri::command]
pub async fn stt_download_whisper_model(
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    stt: State<'_, Arc<SttManager>>,
    model_id: String,
) -> AppResult<WhisperEnvironmentStatus> {
    let config = state.get_stt_config()?;
    let whisper_dir = state.whisper_dir()?;
    let cancel = stt.begin_download()?;
    let stt_manager = Arc::clone(stt.inner());
    let app_handle = app.clone();
    let dir_for_task = whisper_dir.clone();

    let result = tauri::async_runtime::spawn_blocking(move || {
        let res = download_whisper_model(&dir_for_task, &model_id, &cancel, |progress| {
            let _ = app_handle.emit(STT_DOWNLOAD_PROGRESS_EVENT, &progress);
        });
        stt_manager.finish_download(&cancel);
        res
    })
    .await
    .map_err(|e| AppError::Stt(format!("errore task download modello Whisper: {e}")))?;

    result?;
    Ok(inspect_whisper_environment(&config, &whisper_dir))
}

#[tauri::command]
pub fn stt_delete_whisper_model(
    state: State<'_, Arc<AppState>>,
    model_id: String,
) -> AppResult<WhisperEnvironmentStatus> {
    let config = state.get_stt_config()?;
    let whisper_dir = state.whisper_dir()?;
    delete_whisper_model(&whisper_dir, &model_id)?;
    Ok(inspect_whisper_environment(&config, &whisper_dir))
}

#[tauri::command]
pub fn stt_cancel_whisper_download(stt: State<'_, Arc<SttManager>>) -> AppResult<()> {
    stt.cancel_download();
    Ok(())
}
