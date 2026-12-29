use std::path::Path;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine as _;
use tauri::{State, WebviewWindow};

use crate::context::{
    default_cwd, inspect_git_status, read_image_file, resolve_file_in_cwd, scan_secrets,
    search_paths_in_cwd, validate_absolute_cwd, GitCwdStatus, ImageFileData, PathMatch,
    SecretFinding,
};
use crate::drawer::AppState;
use crate::error::{AppError, AppResult};
use crate::platform::{current_folder_picker, current_screenshot, PlatformOverlay};
use crate::storage::db::RecentCwdEntry;

struct LoweredOverlayGuard {
    overlay: Arc<dyn PlatformOverlay>,
    window: WebviewWindow,
}

impl Drop for LoweredOverlayGuard {
    fn drop(&mut self) {
        let _ = self.overlay.set_dialog_overlay_lowered(&self.window, false);
    }
}

struct RestoreHiddenOverlayGuard {
    overlay: Arc<dyn PlatformOverlay>,
    window: WebviewWindow,
    restore: bool,
}

impl Drop for RestoreHiddenOverlayGuard {
    fn drop(&mut self) {
        if self.restore {
            let _ = self.overlay.show_drawer(&self.window);
            let _ = self.window.set_focus();
        }
    }
}

#[tauri::command]
pub fn context_default_cwd() -> AppResult<String> {
    Ok(default_cwd()?.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn context_create_temp_cwd(state: State<'_, Arc<AppState>>) -> AppResult<String> {
    let state_arc = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || state_arc.create_temp_chat_dir())
        .await
        .map_err(|e| AppError::Context(format!("task creazione temp cwd fallito: {e}")))?
}

#[tauri::command]
pub async fn context_cleanup_temp_cwd(
    state: State<'_, Arc<AppState>>,
    path: String,
) -> AppResult<()> {
    let state_arc = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || state_arc.cleanup_temp_chat_dir(&path))
        .await
        .map_err(|e| AppError::Context(format!("task pulizia temp cwd fallito: {e}")))?
}

#[tauri::command]
pub fn context_untrack_temp_cwd(state: State<'_, Arc<AppState>>, path: String) -> AppResult<()> {
    state.untrack_temp_chat_dir(&path)
}

#[tauri::command]
pub async fn context_check_temp_cwds_exist(paths: Vec<String>) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::context::filter_existing_temp_chat_dirs(&paths)
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub async fn context_pick_directory(
    window: WebviewWindow,
    state: State<'_, Arc<AppState>>,
    overlay: State<'_, Arc<dyn PlatformOverlay>>,
    initial_dir: Option<String>,
    title: Option<String>,
) -> AppResult<Option<String>> {
    let overlay_arc = Arc::clone(&*overlay);
    let state_arc = Arc::clone(&*state);
    let _ = overlay_arc.set_dialog_overlay_lowered(&window, true);
    let _guard = LoweredOverlayGuard {
        overlay: overlay_arc,
        window,
    };
    tauri::async_runtime::spawn_blocking(move || {
        let initial = initial_dir
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(std::path::PathBuf::from);
        let picked = current_folder_picker().pick_directory(initial.as_deref(), title.as_deref())?;
        match picked {
            Some(path) => {
                let valid = validate_absolute_cwd(&path)?;
                let valid_str = valid.to_string_lossy().into_owned();
                let _ = state_arc.record_recent_cwd(&valid_str);
                Ok(Some(valid_str))
            }
            None => Ok(None),
        }
    })
    .await
    .map_err(|e| AppError::Platform(format!("task selettore cartelle fallito: {e}")))?
}

#[tauri::command]
pub async fn context_capture_region(
    window: WebviewWindow,
    overlay: State<'_, Arc<dyn PlatformOverlay>>,
) -> AppResult<ImageFileData> {
    let overlay_arc = Arc::clone(&*overlay);
    let was_visible = window.is_visible().unwrap_or(false);
    if was_visible {
        let _ = overlay_arc.hide_drawer(&window);
    }
    let _restore_guard = RestoreHiddenOverlayGuard {
        overlay: overlay_arc,
        window,
        restore: was_visible,
    };
    let b64 = tauri::async_runtime::spawn_blocking(move || {
        if was_visible {
            std::thread::sleep(std::time::Duration::from_millis(180));
        }
        current_screenshot().capture_region_png_base64()
    })
    .await
    .map_err(|e| AppError::Platform(format!("task cattura area fallito: {e}")))??;

    let size_bytes = base64::engine::general_purpose::STANDARD
        .decode(&b64)
        .map(|bytes| bytes.len() as u64)
        .unwrap_or(0);
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    Ok(ImageFileData {
        name: format!("region-{ts}.png"),
        mime_type: "image/png".to_string(),
        size_bytes,
        data_url: format!("data:image/png;base64,{b64}"),
    })
}

#[tauri::command]
pub async fn context_list_recent_cwds(
    state: State<'_, Arc<AppState>>,
) -> AppResult<Vec<RecentCwdEntry>> {
    let state_arc = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || state_arc.list_recent_cwds())
        .await
        .map_err(|e| AppError::Storage(format!("task lista recent cwds fallito: {e}")))?
}

#[tauri::command]
pub async fn context_record_recent_cwd(
    state: State<'_, Arc<AppState>>,
    path: String,
) -> AppResult<Vec<RecentCwdEntry>> {
    let state_arc = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let valid = validate_absolute_cwd(Path::new(&path))?;
        state_arc.record_recent_cwd(&valid.to_string_lossy())
    })
    .await
    .map_err(|e| AppError::Storage(format!("task registrazione recent cwd fallito: {e}")))?
}

#[tauri::command]
pub async fn context_set_cwd_pinned(
    state: State<'_, Arc<AppState>>,
    path: String,
    pinned: bool,
) -> AppResult<Vec<RecentCwdEntry>> {
    let state_arc = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let normalized = if pinned {
            validate_absolute_cwd(Path::new(&path))?
                .to_string_lossy()
                .into_owned()
        } else {
            path
        };
        state_arc.set_recent_cwd_pinned(&normalized, pinned)
    })
    .await
    .map_err(|e| AppError::Storage(format!("task pin recent cwd fallito: {e}")))?
}

#[tauri::command]
pub async fn context_remove_recent_cwd(
    state: State<'_, Arc<AppState>>,
    path: String,
) -> AppResult<Vec<RecentCwdEntry>> {
    let state_arc = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || state_arc.remove_recent_cwd(&path))
        .await
        .map_err(|e| AppError::Storage(format!("task rimozione recent cwd fallito: {e}")))?
}

#[tauri::command]
pub async fn context_search_paths(cwd: String, query: String) -> AppResult<Vec<PathMatch>> {
    tauri::async_runtime::spawn_blocking(move || {
        search_paths_in_cwd(Path::new(&cwd), &query, Some(40))
    })
    .await
    .map_err(|e| AppError::Context(format!("task ricerca path fallito: {e}")))?
}

#[tauri::command]
pub async fn context_resolve_file_in_cwd(
    cwd: String,
    name_or_path: String,
    size_bytes: Option<u64>,
) -> AppResult<Option<PathMatch>> {
    tauri::async_runtime::spawn_blocking(move || {
        resolve_file_in_cwd(Path::new(&cwd), &name_or_path, size_bytes)
    })
    .await
    .map_err(|e| AppError::Context(format!("task risoluzione file fallito: {e}")))?
}

#[tauri::command]
pub async fn context_read_image_file(path: String) -> AppResult<ImageFileData> {
    tauri::async_runtime::spawn_blocking(move || read_image_file(Path::new(&path)))
        .await
        .map_err(|e| AppError::Context(format!("task lettura immagine fallito: {e}")))?
}

#[tauri::command]
pub fn context_scan_secrets(text: String) -> Vec<SecretFinding> {
    scan_secrets(&text)
}

#[tauri::command]
pub async fn context_git_status(cwd: String) -> AppResult<Option<GitCwdStatus>> {
    let trimmed = cwd.trim().to_string();
    if trimmed.is_empty() {
        return Ok(None);
    }
    tauri::async_runtime::spawn_blocking(move || inspect_git_status(Path::new(&trimmed)))
        .await
        .map_err(|e| AppError::Context(format!("task stato git fallito: {e}")))
}
