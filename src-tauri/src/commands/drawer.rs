use std::sync::Arc;

use tauri::{AppHandle, Emitter, Manager, State};

use crate::drawer::{AppState, DrawerState, PermissionProfile, DRAWER_STATE_EVENT};
use crate::error::AppResult;
use crate::platform::PlatformOverlay;

#[tauri::command]
pub fn drawer_get_state(state: State<'_, Arc<AppState>>) -> AppResult<DrawerState> {
    state.get_drawer_state()
}

#[tauri::command]
pub fn drawer_set_open(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    overlay: State<'_, Arc<dyn PlatformOverlay>>,
    open: bool,
) -> AppResult<DrawerState> {
    let next = state.set_drawer_open(open)?;
    if let Some(window) = crate::get_main_window(&app) {
        let _ = overlay.set_drawer_input_region(&window, open);
        if overlay.is_normal_window() {
            if open {
                let _ = overlay.show_drawer(&window);
                let _ = window.set_focus();
            } else {
                let _ = overlay.hide_drawer(&window);
            }
        }
    }
    let _ = app.emit(DRAWER_STATE_EVENT, &next);
    Ok(next)
}

#[tauri::command]
pub fn drawer_set_pinned(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    pinned: bool,
) -> AppResult<DrawerState> {
    let next = state.set_drawer_pinned(pinned)?;
    if let Some(tray_handles) = app.try_state::<crate::TrayMenuHandles>() {
        let _ = tray_handles.pin.set_checked(next.is_pinned);
    }
    let _ = app.emit(DRAWER_STATE_EVENT, &next);
    Ok(next)
}

#[tauri::command]
pub fn drawer_set_permission_profile(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    profile: PermissionProfile,
) -> AppResult<DrawerState> {
    let next = state.set_permission_profile(profile)?;
    let _ = app.emit(DRAWER_STATE_EVENT, &next);
    Ok(next)
}

#[tauri::command]
pub fn drawer_set_vertical_resize(
    app: AppHandle,
    overlay: State<'_, Arc<dyn PlatformOverlay>>,
    active: bool,
    height_px: u16,
) -> AppResult<Option<u16>> {
    let Some(window) = crate::get_main_window(&app) else {
        return Ok(None);
    };
    overlay.set_vertical_resize_active(&window, active, height_px)
}

#[tauri::command]
pub fn drawer_open_external_url(url: String) -> AppResult<()> {
    crate::platform::open_external_url(&url)
}

#[tauri::command]
pub fn drawer_open_local_path(path: String, cwd: Option<String>) -> AppResult<()> {
    let fallback_cwd;
    let effective_cwd = match cwd.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(c) => Some(c),
        None => {
            fallback_cwd = crate::context::default_cwd()
                .ok()
                .map(|p| p.to_string_lossy().into_owned());
            fallback_cwd.as_deref()
        }
    };
    crate::platform::open_local_path(&path, effective_cwd)
}

#[tauri::command]
pub fn drawer_load_history(state: State<'_, Arc<AppState>>) -> AppResult<Vec<serde_json::Value>> {
    state.load_history()
}

#[tauri::command]
pub fn drawer_save_history(
    state: State<'_, Arc<AppState>>,
    items: Vec<serde_json::Value>,
) -> AppResult<()> {
    state.save_history(&items)
}

#[tauri::command]
pub fn drawer_load_temp_history(
    state: State<'_, Arc<AppState>>,
) -> AppResult<Vec<serde_json::Value>> {
    state.load_temp_history()
}

#[tauri::command]
pub fn drawer_save_temp_history(
    state: State<'_, Arc<AppState>>,
    items: Vec<serde_json::Value>,
) -> AppResult<()> {
    state.save_temp_history(&items)
}

#[tauri::command]
pub fn drawer_search_history(
    state: State<'_, Arc<AppState>>,
    query: String,
) -> AppResult<Vec<crate::storage::db::HistorySearchHit>> {
    state.search_history(&query)
}
