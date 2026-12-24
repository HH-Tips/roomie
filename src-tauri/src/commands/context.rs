use std::path::Path;
use std::sync::Arc;

use tauri::{State, WebviewWindow};

use crate::context::{
    default_cwd, read_image_file, resolve_file_in_cwd, scan_secrets, search_paths_in_cwd,
    validate_absolute_cwd, ImageFileData, PathMatch, SecretFinding,
};
use crate::error::AppResult;
use crate::platform::{current_folder_picker, PlatformOverlay};

struct LoweredOverlayGuard {
    overlay: Arc<dyn PlatformOverlay>,
    window: WebviewWindow,
}

impl Drop for LoweredOverlayGuard {
    fn drop(&mut self) {
        let _ = self.overlay.set_dialog_overlay_lowered(&self.window, false);
    }
}

#[tauri::command]
pub fn context_default_cwd() -> AppResult<String> {
    Ok(default_cwd()?.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn context_pick_directory(
    window: WebviewWindow,
    overlay: State<'_, Arc<dyn PlatformOverlay>>,
    initial_dir: Option<String>,
    title: Option<String>,
) -> AppResult<Option<String>> {
    let overlay_arc = Arc::clone(&*overlay);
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
                Ok(Some(valid.to_string_lossy().into_owned()))
            }
            None => Ok(None),
        }
    })
    .await
    .map_err(|e| crate::error::AppError::Platform(format!("task selettore cartelle fallito: {e}")))?
}

#[tauri::command]
pub fn context_search_paths(cwd: String, query: String) -> AppResult<Vec<PathMatch>> {
    search_paths_in_cwd(Path::new(&cwd), &query, Some(40))
}

#[tauri::command]
pub fn context_resolve_file_in_cwd(
    cwd: String,
    name_or_path: String,
    size_bytes: Option<u64>,
) -> AppResult<Option<PathMatch>> {
    resolve_file_in_cwd(Path::new(&cwd), &name_or_path, size_bytes)
}

#[tauri::command]
pub fn context_read_image_file(path: String) -> AppResult<ImageFileData> {
    read_image_file(Path::new(&path))
}

#[tauri::command]
pub fn context_scan_secrets(text: String) -> Vec<SecretFinding> {
    scan_secrets(&text)
}
