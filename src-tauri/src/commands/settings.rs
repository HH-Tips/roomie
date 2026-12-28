use std::sync::Arc;

use tauri::{AppHandle, Emitter, Manager, State};

use crate::acp::skills_mcp::{SkillsMcpBridge, SkillsOverview};
use crate::acp::types::{CustomAdapterConfig, McpServerConfig};
use crate::acp::{AcpManager, RuntimeInfo};
use crate::context::default_cwd;
use crate::drawer::{AppState, DrawerSettings};
use crate::error::AppResult;
use crate::mascot::{MascotDefinition, MascotsOverview, MASCOTS_UPDATED_EVENT};
use crate::platform::{current_autostart, parse_hotkey_spec, GlobalHotkeyBackend, PlatformOverlay};
use crate::storage::db::PermissionRuleEntry;
use crate::storage::{OrchestratorConfig, PinnedFavorite, PromptSnippet};

#[tauri::command]
pub fn orchestrator_get_config(state: State<'_, Arc<AppState>>) -> AppResult<OrchestratorConfig> {
    state.get_orchestrator_config()
}

#[tauri::command]
pub fn orchestrator_update_config(
    state: State<'_, Arc<AppState>>,
    config: OrchestratorConfig,
) -> AppResult<OrchestratorConfig> {
    state.update_orchestrator_config(config)
}

#[tauri::command]
pub fn settings_get(state: State<'_, Arc<AppState>>) -> AppResult<DrawerSettings> {
    state.get_settings()
}

#[tauri::command]
pub fn settings_update(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    acp: State<'_, Arc<crate::acp::AcpManager>>,
    overlay: State<'_, Arc<dyn PlatformOverlay>>,
    hotkey: State<'_, Arc<dyn GlobalHotkeyBackend>>,
    settings: DrawerSettings,
) -> AppResult<DrawerSettings> {
    settings.validate()?;
    let previous = state.get_settings()?;
    if settings.autostart_enabled != previous.autostart_enabled {
        current_autostart().set_enabled(settings.autostart_enabled)?;
    }

    let prev_hk = previous.hotkey.trim();
    let next_hk = settings.hotkey.trim();
    if next_hk != prev_hk {
        if next_hk.is_empty() {
            hotkey.unregister();
        } else {
            let _ = parse_hotkey_spec(next_hk)?;
            let app_cb = app.clone();
            let state_cb = Arc::clone(&state);
            let overlay_cb = Arc::clone(&overlay);
            if let Err(err) = hotkey.register_hotkey(
                next_hk,
                Arc::new(move || {
                    crate::toggle_drawer_from_system(&app_cb, &state_cb, &overlay_cb);
                }),
            ) {
                if !prev_hk.is_empty() {
                    let app_restore = app.clone();
                    let state_restore = Arc::clone(&state);
                    let overlay_restore = Arc::clone(&overlay);
                    let _ = hotkey.register_hotkey(
                        prev_hk,
                        Arc::new(move || {
                            crate::toggle_drawer_from_system(
                                &app_restore,
                                &state_restore,
                                &overlay_restore,
                            );
                        }),
                    );
                }
                return Err(err);
            }
        }
    }

    let updated = state.update_settings(settings)?;
    if updated.window_mode != previous.window_mode {
        let prefer_normal = updated.window_mode == crate::drawer::WindowMode::Window;
        let height_px = updated.height_px;
        let app_cb = app.clone();
        let state_cb = Arc::clone(&state);
        let overlay_cb = Arc::clone(&overlay);
        // Lascia completare la risposta IPC verso la vecchia WebView prima di distruggerla.
        let _ = std::thread::Builder::new()
            .name("roomie-window-mode-switch".into())
            .spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(40));
                if let Err(err) = crate::create_or_replace_main_window(
                    &app_cb,
                    &overlay_cb,
                    &state_cb,
                    height_px,
                    prefer_normal,
                    false,
                ) {
                    eprintln!("roomie: impossibile ricreare la finestra in nuova modalità: {err}");
                }
            });
    } else if let Some(window) = crate::get_main_window(&app) {
        let _ = overlay.sync_window_geometry(&window, updated.height_px);
    }
    if let Some(tray_handles) = app.try_state::<crate::TrayMenuHandles>() {
        let _ = tray_handles.pause_hover.set_checked(updated.pause_hover);
        let is_it = matches!(updated.language, crate::drawer::Language::It);
        if let Some(ref submenu) = tray_handles.harness_submenu {
            let _ = submenu.set_text(if is_it { "Stato harness" } else { "Harness Status" });
        }
        if let Ok(harnesses) = acp.list_harnesses() {
            if let Ok(items) = tray_handles.harness_items.lock() {
                for h in harnesses {
                    if let Some((display, item)) = items.get(&h.id) {
                        let _ = item.set_text(crate::format_tray_harness_status(display, h.state, is_it));
                    }
                }
            }
        }
    }
    Ok(updated)
}

#[tauri::command]
pub fn settings_runtime_info(state: State<'_, Arc<AppState>>) -> AppResult<RuntimeInfo> {
    let settings = state.get_settings()?;
    let resolved_cwd = if settings.default_cwd.trim().is_empty() {
        default_cwd()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default()
    } else {
        settings.default_cwd
    };
    Ok(RuntimeInfo {
        default_cwd: resolved_cwd,
        opencode_db_path: state.opencode_db_path_string(),
    })
}

#[tauri::command]
pub fn mcp_list(state: State<'_, Arc<AppState>>) -> AppResult<Vec<McpServerConfig>> {
    state.list_mcp_servers()
}

#[tauri::command]
pub fn mcp_save(
    state: State<'_, Arc<AppState>>,
    acp: State<'_, Arc<AcpManager>>,
    server: McpServerConfig,
) -> AppResult<Vec<McpServerConfig>> {
    let updated = state.upsert_mcp_server(server)?;
    acp.set_user_mcp_servers(updated.clone());
    acp.invalidate_adapter("opencode");
    Ok(updated)
}

#[tauri::command]
pub fn mcp_set_enabled(
    state: State<'_, Arc<AppState>>,
    acp: State<'_, Arc<AcpManager>>,
    id: String,
    enabled: bool,
) -> AppResult<Vec<McpServerConfig>> {
    let updated = state.set_mcp_server_enabled(&id, enabled)?;
    acp.set_user_mcp_servers(updated.clone());
    acp.invalidate_adapter("opencode");
    Ok(updated)
}

#[tauri::command]
pub fn mcp_delete(
    state: State<'_, Arc<AppState>>,
    acp: State<'_, Arc<AcpManager>>,
    id: String,
) -> AppResult<Vec<McpServerConfig>> {
    let updated = state.delete_mcp_server(&id)?;
    acp.set_user_mcp_servers(updated.clone());
    acp.invalidate_adapter("opencode");
    Ok(updated)
}

#[tauri::command]
pub fn skills_list(state: State<'_, Arc<AppState>>) -> AppResult<SkillsOverview> {
    state.skills_overview()
}

#[tauri::command]
pub fn skills_set_enabled(
    state: State<'_, Arc<AppState>>,
    id: String,
    enabled: bool,
) -> AppResult<SkillsOverview> {
    state.set_skill_enabled(&id, enabled)
}

#[tauri::command]
pub fn skills_add_dir(
    state: State<'_, Arc<AppState>>,
    dir: String,
) -> AppResult<SkillsOverview> {
    state.add_extra_skill_dir(&dir)
}

#[tauri::command]
pub fn skills_remove_dir(
    state: State<'_, Arc<AppState>>,
    dir: String,
) -> AppResult<SkillsOverview> {
    state.remove_extra_skill_dir(&dir)
}

#[tauri::command]
pub fn skills_delete(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> AppResult<SkillsOverview> {
    state.delete_skill(&id)
}

#[tauri::command]
pub fn skills_resolve_delete_request(
    bridge: State<'_, Arc<SkillsMcpBridge>>,
    request_id: String,
    confirmed: bool,
) -> AppResult<bool> {
    Ok(bridge.resolve_delete_request(&request_id, confirmed))
}

#[tauri::command]
pub fn mcp_resolve_save_request(
    bridge: State<'_, Arc<SkillsMcpBridge>>,
    request_id: String,
    confirmed: bool,
) -> AppResult<bool> {
    Ok(bridge.resolve_delete_request(&request_id, confirmed))
}

#[tauri::command]
pub fn mcp_resolve_delete_request(
    bridge: State<'_, Arc<SkillsMcpBridge>>,
    request_id: String,
    confirmed: bool,
) -> AppResult<bool> {
    Ok(bridge.resolve_delete_request(&request_id, confirmed))
}

#[tauri::command]
pub fn mascots_list(state: State<'_, Arc<AppState>>) -> AppResult<MascotsOverview> {
    state.mascots_overview()
}

#[tauri::command]
pub fn mascots_get(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> AppResult<MascotDefinition> {
    state.get_mascot(&id)
}

#[tauri::command]
pub fn mascots_save(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    mascot: MascotDefinition,
) -> AppResult<MascotsOverview> {
    let updated = state.save_mascot(mascot, false, false)?;
    let _ = app.emit(MASCOTS_UPDATED_EVENT, &updated);
    Ok(updated)
}

#[tauri::command]
pub fn mascots_read_model_glb(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> AppResult<tauri::ipc::Response> {
    let bytes = state.read_mascot_model_glb(&id)?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub fn mascots_set_active(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
) -> AppResult<MascotsOverview> {
    let updated = state.set_active_mascot(&id)?;
    let _ = app.emit(MASCOTS_UPDATED_EVENT, &updated);
    Ok(updated)
}

#[tauri::command]
pub fn mascots_delete(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
) -> AppResult<MascotsOverview> {
    let updated = state.delete_mascot(&id)?;
    let _ = app.emit(MASCOTS_UPDATED_EVENT, &updated);
    Ok(updated)
}

#[tauri::command]
pub fn mascots_resolve_delete_request(
    bridge: State<'_, Arc<SkillsMcpBridge>>,
    request_id: String,
    confirmed: bool,
) -> AppResult<bool> {
    Ok(bridge.resolve_delete_request(&request_id, confirmed))
}

#[tauri::command]
pub fn custom_adapters_list(
    state: State<'_, Arc<AppState>>,
) -> AppResult<Vec<CustomAdapterConfig>> {
    state.list_custom_adapters()
}

#[tauri::command]
pub fn custom_adapters_save(
    state: State<'_, Arc<AppState>>,
    acp: State<'_, Arc<AcpManager>>,
    adapter: CustomAdapterConfig,
) -> AppResult<Vec<CustomAdapterConfig>> {
    let updated = state.upsert_custom_adapter(adapter)?;
    acp.set_custom_adapters(updated.clone());
    Ok(updated)
}

#[tauri::command]
pub fn custom_adapters_delete(
    state: State<'_, Arc<AppState>>,
    acp: State<'_, Arc<AcpManager>>,
    id: String,
) -> AppResult<Vec<CustomAdapterConfig>> {
    let updated = state.delete_custom_adapter(&id)?;
    acp.set_custom_adapters(updated.clone());
    Ok(updated)
}

#[tauri::command]
pub fn favorites_list(state: State<'_, Arc<AppState>>) -> AppResult<Vec<PinnedFavorite>> {
    state.list_pinned_favorites()
}

#[tauri::command]
pub fn favorites_save(
    state: State<'_, Arc<AppState>>,
    favorite: PinnedFavorite,
) -> AppResult<Vec<PinnedFavorite>> {
    state.upsert_pinned_favorite(favorite)
}

#[tauri::command]
pub fn favorites_delete(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> AppResult<Vec<PinnedFavorite>> {
    state.delete_pinned_favorite(&id)
}

#[tauri::command]
pub fn snippets_list(state: State<'_, Arc<AppState>>) -> AppResult<Vec<PromptSnippet>> {
    state.list_prompt_snippets()
}

#[tauri::command]
pub fn snippets_save(
    state: State<'_, Arc<AppState>>,
    snippet: PromptSnippet,
) -> AppResult<Vec<PromptSnippet>> {
    state.upsert_prompt_snippet(snippet)
}

#[tauri::command]
pub fn snippets_delete(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> AppResult<Vec<PromptSnippet>> {
    state.delete_prompt_snippet(&id)
}

#[tauri::command]
pub fn permissions_list_rules(
    state: State<'_, Arc<AppState>>,
) -> AppResult<Vec<PermissionRuleEntry>> {
    state.list_permission_rules()
}

#[tauri::command]
pub fn permissions_delete_rule(
    state: State<'_, Arc<AppState>>,
    acp: State<'_, Arc<AcpManager>>,
    harness_id: String,
    tool_kind: String,
) -> AppResult<Vec<PermissionRuleEntry>> {
    if let Some(dir_str) = tool_kind.strip_prefix("external_write:") {
        acp.revoke_write_allowlist_dir(&harness_id, std::path::Path::new(dir_str));
    }
    state.delete_permission_rule(&harness_id, &tool_kind)
}

#[tauri::command]
pub fn permissions_clear_rules(
    state: State<'_, Arc<AppState>>,
    acp: State<'_, Arc<AcpManager>>,
) -> AppResult<Vec<PermissionRuleEntry>> {
    state.clear_permission_rules()?;
    acp.clear_all_write_allowlists();
    Ok(Vec::new())
}
