use std::sync::Arc;

use tauri::State;

use crate::drawer::AppState;
use crate::error::AppResult;
use crate::platform::current_keyring;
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
    stt.start_recording(&config)
}

#[tauri::command]
pub fn stt_stop_and_transcribe(
    state: State<'_, Arc<AppState>>,
    stt: State<'_, Arc<SttManager>>,
) -> AppResult<TranscriptionResult> {
    let config = state.get_stt_config()?;
    let api_key = match config.backend {
        crate::stt::SttBackendKind::OpenaiCompatibleApi => current_keyring()
            .get_secret(STT_KEYRING_ACCOUNT)
            .ok()
            .flatten(),
        _ => None,
    };
    stt.stop_and_transcribe(&config, api_key.as_deref())
}

#[tauri::command]
pub fn stt_cancel_recording(stt: State<'_, Arc<SttManager>>) -> AppResult<()> {
    stt.cancel_recording();
    Ok(())
}
