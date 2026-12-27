use std::sync::Arc;

use serde::Serialize;
use tauri::State;

use crate::acp::AcpManager;
use crate::drawer::AppState;
use crate::error::{AppError, AppResult};
use crate::platform::current_keyring;
use crate::providers::{
    apply_opencode_managed_fallback_at, default_opencode_global_config_path,
    discover_local_candidates, fetch_remote_models, merge_remote_models,
    opencode_fallback_status_at, remove_opencode_managed_fallback_at, run_agentic_smoke_test,
    validate_provider, AgenticSmokeTestResult, CustomProviderConfig, CustomProviderView,
    LocalDiscoveryCandidate, OpencodeFallbackStatus,
};
use crate::storage::StoragePaths;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveProviderResponse {
    pub providers: Vec<CustomProviderView>,
    pub imported_count: usize,
    pub fetch_warning: Option<String>,
}

fn to_provider_views(providers: Vec<CustomProviderConfig>) -> Vec<CustomProviderView> {
    let kr = current_keyring();
    providers
        .into_iter()
        .map(|config| {
            let has_secret = kr.has_secret(&config.secret_ref).unwrap_or(false);
            CustomProviderView { config, has_secret }
        })
        .collect()
}

#[tauri::command]
pub fn providers_list(state: State<'_, Arc<AppState>>) -> AppResult<Vec<CustomProviderView>> {
    let providers = state.list_custom_providers()?;
    Ok(to_provider_views(providers))
}

fn validate_keyring_account(account: &str) -> AppResult<&str> {
    let trimmed = account.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('-')
        || !(trimmed.starts_with("provider:") || trimmed.starts_with("stt:"))
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, ':' | '-' | '_'))
    {
        return Err(AppError::Validation(
            "account keyring non valido".into(),
        ));
    }
    Ok(trimmed)
}

#[tauri::command]
pub async fn providers_save(
    state: State<'_, Arc<AppState>>,
    acp: State<'_, Arc<AcpManager>>,
    mut provider: CustomProviderConfig,
    api_key: Option<String>,
    auto_fetch_models: Option<bool>,
) -> AppResult<SaveProviderResponse> {
    validate_provider(&provider)?;

    let provided_secret = api_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let mut imported_count = 0usize;
    let mut fetch_warning: Option<String> = None;

    if auto_fetch_models.unwrap_or(true) {
        let effective_key = match provided_secret {
            Some(ref s) => Some(s.clone()),
            None => current_keyring().get_secret(&provider.secret_ref).ok().flatten(),
        };
        let protocol = provider.protocol;
        let base_url = provider.base_url.clone();

        let fetch_result = tauri::async_runtime::spawn_blocking(move || {
            fetch_remote_models(protocol, &base_url, effective_key.as_deref())
        })
        .await
        .map_err(|e| AppError::Provider(format!("errore task fetch modelli: {e}")))?;

        match fetch_result {
            Ok(fetched) if !fetched.is_empty() => {
                imported_count = fetched.len();
                let mut merged = merge_remote_models(&provider.models, fetched);
                for manual in &provider.models {
                    if !merged.iter().any(|m| m.id == manual.id) {
                        merged.push(manual.clone());
                    }
                }
                provider.models = merged;
            }
            Ok(_) => {
                fetch_warning = Some(
                    "L'endpoint /models non ha restituito modelli; mantenuta la configurazione manuale."
                        .into(),
                );
            }
            Err(err) => {
                fetch_warning = Some(format!(
                    "Impossibile importare automaticamente da /models ({err}). Mantenuti eventuali modelli manuali."
                ));
            }
        }
    }

    let secret_ref = provider.secret_ref.clone();
    let updated = state.upsert_custom_provider(provider)?;
    if let Some(ref secret) = provided_secret {
        let kr = current_keyring();
        kr.set_secret(&secret_ref, secret)?;
    }
    acp.invalidate_adapter_when_idle("opencode");
    Ok(SaveProviderResponse {
        providers: to_provider_views(updated),
        imported_count,
        fetch_warning,
    })
}

#[tauri::command]
pub async fn providers_refresh_models(
    state: State<'_, Arc<AppState>>,
    acp: State<'_, Arc<AcpManager>>,
    provider_id: String,
) -> AppResult<SaveProviderResponse> {
    let mut provider = state
        .list_custom_providers()?
        .into_iter()
        .find(|p| p.id == provider_id)
        .ok_or_else(|| AppError::NotFound(format!("provider remoto non trovato: {provider_id}")))?;

    let api_key = current_keyring()
        .get_secret(&provider.secret_ref)
        .ok()
        .flatten();
    let protocol = provider.protocol;
    let base_url = provider.base_url.clone();

    let fetched = tauri::async_runtime::spawn_blocking(move || {
        fetch_remote_models(protocol, &base_url, api_key.as_deref())
    })
    .await
    .map_err(|e| AppError::Provider(format!("errore task aggiornamento modelli: {e}")))??;

    let imported_count = fetched.len();
    let fetch_warning = if fetched.is_empty() {
        Some("L'endpoint /models ha restituito 0 modelli.".into())
    } else {
        provider.models = merge_remote_models(&provider.models, fetched);
        None
    };

    let updated = state.upsert_custom_provider(provider)?;
    acp.invalidate_adapter_when_idle("opencode");
    Ok(SaveProviderResponse {
        providers: to_provider_views(updated),
        imported_count,
        fetch_warning,
    })
}

#[tauri::command]
pub fn providers_set_models_enabled(
    state: State<'_, Arc<AppState>>,
    acp: State<'_, Arc<AcpManager>>,
    provider_id: String,
    model_ids: Vec<String>,
    enabled: bool,
) -> AppResult<Vec<CustomProviderView>> {
    let updated = state.set_custom_provider_models_enabled(&provider_id, &model_ids, enabled)?;
    acp.invalidate_adapter_when_idle("opencode");
    Ok(to_provider_views(updated))
}

#[tauri::command]
pub fn providers_delete(
    state: State<'_, Arc<AppState>>,
    acp: State<'_, Arc<AcpManager>>,
    provider_id: String,
    secret_ref: String,
) -> AppResult<Vec<CustomProviderView>> {
    let resolved_ref = state
        .list_custom_providers()?
        .into_iter()
        .find(|p| p.id == provider_id)
        .map(|p| p.secret_ref)
        .unwrap_or(secret_ref);
    if let Ok(valid_ref) = validate_keyring_account(&resolved_ref) {
        if valid_ref.starts_with("provider:") {
            let kr = current_keyring();
            let _ = kr.delete_secret(valid_ref);
        }
    }
    let updated = state.delete_custom_provider(&provider_id)?;
    acp.invalidate_adapter_when_idle("opencode");
    Ok(to_provider_views(updated))
}

#[tauri::command]
pub fn providers_validate(provider: CustomProviderConfig) -> AppResult<()> {
    validate_provider(&provider)
}

#[tauri::command]
pub fn providers_set_secret(account: String, secret: String) -> AppResult<()> {
    let valid = validate_keyring_account(&account)?;
    let kr = current_keyring();
    kr.set_secret(valid, &secret)
}

#[tauri::command]
pub fn providers_has_secret(account: String) -> AppResult<bool> {
    let valid = validate_keyring_account(&account)?;
    let kr = current_keyring();
    kr.has_secret(valid)
}

#[tauri::command]
pub fn providers_delete_secret(account: String) -> AppResult<()> {
    let valid = validate_keyring_account(&account)?;
    let kr = current_keyring();
    kr.delete_secret(valid)
}

#[tauri::command]
pub async fn providers_discover_local() -> AppResult<Vec<LocalDiscoveryCandidate>> {
    tauri::async_runtime::spawn_blocking(discover_local_candidates)
        .await
        .map_err(|e| AppError::Provider(format!("errore task discovery: {e}")))
}

fn fallback_paths() -> AppResult<(std::path::PathBuf, std::path::PathBuf)> {
    let config_path = default_opencode_global_config_path()?;
    let state_file = StoragePaths::resolve()?.data_dir.join("opencode-fallback.json");
    Ok((config_path, state_file))
}

#[tauri::command]
pub fn providers_opencode_fallback_status() -> AppResult<OpencodeFallbackStatus> {
    let (config_path, state_file) = fallback_paths()?;
    Ok(opencode_fallback_status_at(&config_path, &state_file))
}

#[tauri::command]
pub fn providers_apply_opencode_fallback(
    state: State<'_, Arc<AppState>>,
    acp: State<'_, Arc<AcpManager>>,
) -> AppResult<OpencodeFallbackStatus> {
    let (config_path, state_file) = fallback_paths()?;
    let providers = state.list_custom_providers()?;
    let status = apply_opencode_managed_fallback_at(&config_path, &state_file, &providers)?;
    acp.invalidate_adapter_when_idle("opencode");
    Ok(status)
}

#[tauri::command]
pub fn providers_remove_opencode_fallback(
    acp: State<'_, Arc<AcpManager>>,
) -> AppResult<OpencodeFallbackStatus> {
    let (config_path, state_file) = fallback_paths()?;
    let status = remove_opencode_managed_fallback_at(&config_path, &state_file)?;
    acp.invalidate_adapter_when_idle("opencode");
    Ok(status)
}

#[tauri::command]
pub async fn providers_test_agentic(
    state: State<'_, Arc<AppState>>,
    provider_id: String,
    model_id: Option<String>,
) -> AppResult<AgenticSmokeTestResult> {
    let provider = state
        .list_custom_providers()?
        .into_iter()
        .find(|p| p.id == provider_id)
        .ok_or_else(|| AppError::NotFound(format!("provider remoto non trovato: {provider_id}")))?;
    let target_model = model_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            provider
                .models
                .iter()
                .find(|m| m.enabled)
                .or_else(|| provider.models.first())
                .map(|m| m.id.clone())
        })
        .ok_or_else(|| {
            AppError::Validation("Nessun modello disponibile per eseguire il test agentico.".into())
        })?;
    let api_key = current_keyring()
        .get_secret(&provider.secret_ref)
        .ok()
        .flatten();
    tauri::async_runtime::spawn_blocking(move || {
        run_agentic_smoke_test(&provider, &target_model, api_key.as_deref())
    })
    .await
    .map_err(|e| AppError::Provider(format!("errore task test agentico: {e}")))?
}

