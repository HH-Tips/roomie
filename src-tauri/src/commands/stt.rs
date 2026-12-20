use crate::error::AppResult;
use crate::stt::{validate_stt_config, SttConfig};

#[tauri::command]
pub fn stt_validate_config(config: SttConfig) -> AppResult<()> {
    validate_stt_config(&config)
}
