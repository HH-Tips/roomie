pub mod acp;
pub mod commands;
pub mod context;
pub mod drawer;
pub mod error;
pub mod handoff;
pub mod mascot;
pub mod notifications;
pub mod platform;
pub mod providers;
pub mod storage;
pub mod stt;

use std::sync::Arc;

use tauri::{Emitter, Manager};

use crate::acp::{
    AcpManager, AcpStreamEvent, OrchestratorManager, OrchestratorMcpBridge, ScreenCaptureBridge,
    SkillsMcpBridge, ACP_STREAM_EVENT, ORCHESTRATOR_EVENT,
};
use crate::drawer::AppState;
use crate::notifications::{maybe_notify_with_action, NotificationEventKind};
use crate::platform::{
    current_audio_recorder, current_global_hotkey, current_notifications, current_screenshot,
    GlobalHotkeyBackend, PlatformOverlay, SingleInstanceAcquisition, SingleInstanceGuard,
};
use crate::stt::SttManager;

pub const FOCUS_COMPOSER_EVENT: &str = "roomie://focus-composer";
pub const OPEN_SETTINGS_EVENT: &str = "roomie://open-settings";
pub const OPEN_SESSION_EVENT: &str = "roomie://open-session";
pub const SETTINGS_UPDATED_EVENT: &str = "roomie://settings-updated";
pub const PERMISSION_RULES_UPDATED_EVENT: &str = "roomie://permission-rules-updated";
pub const ADAPTERS_RESTARTED_EVENT: &str = "roomie://adapters-restarted";

pub struct TrayMenuHandles {
    pub pin: tauri::menu::CheckMenuItem<tauri::Wry>,
    pub pause_hover: tauri::menu::CheckMenuItem<tauri::Wry>,
    pub harness_submenu: Option<tauri::menu::Submenu<tauri::Wry>>,
    pub harness_items: std::sync::Mutex<
        std::collections::BTreeMap<String, (String, tauri::menu::MenuItem<tauri::Wry>)>,
    >,
}

pub fn format_tray_harness_status(
    display_name: &str,
    state: crate::acp::types::AdapterConnectionState,
    is_it: bool,
) -> String {
    use crate::acp::types::AdapterConnectionState as S;
    let label = match (state, is_it) {
        (S::Connected, _) => "●",
        (S::Starting, _) => "◐",
        (S::AuthRequired, true) => "⚠ login",
        (S::AuthRequired, false) => "⚠ auth",
        (S::Error, true) => "✖ errore",
        (S::Error, false) => "✖ error",
        (S::Disconnected, true) => "○ disconnesso",
        (S::Disconnected, false) => "○ disconnected",
        (S::Stopped, true) => "○ inattivo",
        (S::Stopped, false) => "○ idle",
    };
    format!("{display_name} — {label}")
}

struct FullscreenMonitorStop {
    stop: Arc<(std::sync::Mutex<bool>, std::sync::Condvar)>,
}

pub struct MainWindowSlot {
    label: std::sync::Mutex<String>,
    counter: std::sync::atomic::AtomicU64,
}

impl MainWindowSlot {
    fn new() -> Self {
        Self {
            label: std::sync::Mutex::new("main".to_string()),
            counter: std::sync::atomic::AtomicU64::new(0),
        }
    }

    fn next_label(&self) -> String {
        let n = self
            .counter
            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        if n == 0 {
            "main".to_string()
        } else {
            format!("main-{n}")
        }
    }

    fn set_current(&self, label: String) {
        if let Ok(mut guard) = self.label.lock() {
            *guard = label;
        }
    }

    fn current(&self) -> String {
        self.label
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "main".to_string())
    }
}

pub(crate) fn get_main_window(app: &tauri::AppHandle) -> Option<tauri::WebviewWindow> {
    let label = app
        .try_state::<MainWindowSlot>()
        .map(|slot| slot.current())
        .unwrap_or_else(|| "main".to_string());
    app.get_webview_window(&label)
}

fn build_main_window_with_mode(
    app: &tauri::AppHandle,
    label: &str,
    height_px: u16,
    use_normal: bool,
    start_collapsed: bool,
) -> crate::error::AppResult<tauri::WebviewWindow> {
    let mut builder = tauri::WebviewWindowBuilder::new(
        app,
        label,
        tauri::WebviewUrl::App("index.html".into()),
    )
    .title("roomie");

    if let Some(icon) = app.default_window_icon() {
        builder = builder
            .icon(icon.clone())
            .map_err(|e| crate::error::AppError::Platform(e.to_string()))?;
    }

    builder = if use_normal {
        let (target_w, target_h) =
            platform::compute_normal_window_size_for_app(app, height_px);
        builder
            .inner_size(target_w, target_h)
            .min_inner_size(640.0, 420.0)
            .resizable(true)
            .decorations(true)
            .transparent(false)
            .shadow(true)
            .always_on_top(false)
            .skip_taskbar(false)
            .visible_on_all_workspaces(false)
            .center()
            .visible(!start_collapsed)
    } else {
        builder
            .inner_size(960.0, 600.0)
            .resizable(false)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .visible_on_all_workspaces(true)
            .visible(false)
    };

    builder
        .build()
        .map_err(|e| crate::error::AppError::Platform(e.to_string()))
}

pub(crate) fn create_or_replace_main_window(
    app: &tauri::AppHandle,
    overlay: &Arc<dyn PlatformOverlay>,
    state: &Arc<AppState>,
    height_px: u16,
    prefer_normal_window: bool,
    start_collapsed: bool,
) -> crate::error::AppResult<tauri::WebviewWindow> {
    static RECREATE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _recreate_guard = RECREATE_LOCK
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let use_normal = prefer_normal_window || !overlay.can_anchor_drawer();
    overlay.prepare_window_recreate(use_normal);

    let old_win = get_main_window(app);
    let slot = app.try_state::<MainWindowSlot>();
    let next_label = slot
        .as_ref()
        .map(|s| s.next_label())
        .unwrap_or_else(|| "main".to_string());

    let mut active_win =
        build_main_window_with_mode(app, &next_label, height_px, use_normal, start_collapsed)?;
    let mut active_label = next_label;

    overlay.configure_window(&active_win, height_px, use_normal)?;

    // Se in modalità drawer l'ancoraggio è fallito a runtime (es. script KWin o layer-shell
    // non disponibile), costruiamo subito una nuova finestra nativa OS prima di distruggere quella vecchia.
    if !use_normal && overlay.is_normal_window() {
        let failed_win = active_win;
        let fallback_label = slot
            .as_ref()
            .map(|s| s.next_label())
            .unwrap_or_else(|| "main-fallback".to_string());
        overlay.prepare_window_recreate(true);
        let fallback_win = build_main_window_with_mode(
            app,
            &fallback_label,
            height_px,
            true,
            start_collapsed,
        )?;
        overlay.configure_window(&fallback_win, height_px, true)?;
        let _ = failed_win.destroy();
        active_win = fallback_win;
        active_label = fallback_label;
    }

    if let Some(s) = slot {
        s.set_current(active_label);
    }

    if let Ok(next_drawer) = state.set_window_capabilities(
        overlay.is_normal_window(),
        overlay.supports_anchored_drawer(),
    ) {
        let _ = app.emit(crate::drawer::DRAWER_STATE_EVENT, &next_drawer);
    }

    if start_collapsed {
        if let Ok(next_drawer) = state.set_drawer_open(false) {
            let _ = app.emit(crate::drawer::DRAWER_STATE_EVENT, &next_drawer);
        }
        if !overlay.is_normal_window() {
            let _ = overlay.set_drawer_input_region(&active_win, false);
        }
    } else if overlay.is_normal_window() {
        let _ = active_win.set_focus();
    }

    // Distruggi la finestra precedente solo DOPO che quella nuova esiste già,
    // così Tauri non emette `RunEvent::ExitRequested`.
    if let Some(old) = old_win {
        let _ = old.destroy();
    }

    Ok(active_win)
}

/// Apre o chiude il drawer su trigger di sistema (hotkey globale o system tray).
pub fn toggle_drawer_from_system(
    app: &tauri::AppHandle,
    state: &Arc<AppState>,
    overlay: &Arc<dyn PlatformOverlay>,
) {
    let currently_open = state
        .get_drawer_state()
        .map(|s| s.is_open)
        .unwrap_or(false);
    let next_open = !currently_open;
    if let Ok(next_drawer) = state.set_drawer_open(next_open) {
        let _ = app.emit(crate::drawer::DRAWER_STATE_EVENT, &next_drawer);
    }
    if let Some(window) = get_main_window(app) {
        let _ = overlay.set_drawer_input_region(&window, next_open);
        if next_open {
            if overlay.is_normal_window() || !window.is_visible().unwrap_or(false) {
                let _ = overlay.show_drawer(&window);
            }
            let _ = window.set_focus();
            let _ = app.emit(FOCUS_COMPOSER_EVENT, ());
        } else if overlay.is_normal_window() {
            let _ = overlay.hide_drawer(&window);
        }
    }
}

/// Apre (se necessario) e porta in primo piano la finestra principale di `roomie`
/// su richiesta di sistema (es. avvio di una seconda istanza).
pub fn activate_drawer_from_system(
    app: &tauri::AppHandle,
    state: &Arc<AppState>,
    overlay: &Arc<dyn PlatformOverlay>,
    activation_token: Option<&str>,
) {
    if let Ok(next_drawer) = state.set_drawer_open(true) {
        let _ = app.emit(crate::drawer::DRAWER_STATE_EVENT, &next_drawer);
    }
    if let Some(window) = get_main_window(app) {
        let _ = overlay.set_drawer_input_region(&window, true);
        let _ = overlay.focus_window(&window, activation_token);
        let _ = app.emit(FOCUS_COMPOSER_EVENT, ());
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let start_collapsed = std::env::args().any(|arg| arg == "--autostart");
    let single_instance_guard: Arc<dyn SingleInstanceGuard> =
        match platform::acquire_single_instance(!start_collapsed) {
            SingleInstanceAcquisition::Primary(guard) => Arc::from(guard),
            SingleInstanceAcquisition::Secondary => return,
        };
    let single_instance_for_setup = Arc::clone(&single_instance_guard);
    let overlay: Arc<dyn PlatformOverlay> = Arc::from(platform::current_overlay());
    let hotkey_backend: Arc<dyn GlobalHotkeyBackend> = Arc::from(current_global_hotkey());
    let stt_manager = Arc::new(SttManager::new(current_audio_recorder()));
    let app_state = Arc::new(AppState::from_storage());
    let custom_adapters = app_state.list_custom_adapters().unwrap_or_default();
    let acp_manager = Arc::new(AcpManager::with_custom_adapters(custom_adapters));
    if let Ok(initial_mcps) = app_state.list_mcp_servers() {
        acp_manager.set_user_mcp_servers(initial_mcps);
    }

    let state_for_perm = Arc::clone(&app_state);
    acp_manager.set_permission_profile_provider(Arc::new(move || {
        state_for_perm.get_permission_profile()
    }));

    let acp_for_setup = Arc::clone(&acp_manager);
    let state_for_setup = Arc::clone(&app_state);
    let overlay_for_setup = Arc::clone(&overlay);
    let hotkey_for_setup = Arc::clone(&hotkey_backend);

    let builder = tauri::Builder::default()
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                let is_current = app
                    .try_state::<MainWindowSlot>()
                    .map(|slot| slot.current() == window.label())
                    .unwrap_or_else(|| window.label() == "main");
                if !is_current {
                    return;
                }
                let is_normal = app
                    .try_state::<Arc<dyn PlatformOverlay>>()
                    .map(|o| o.is_normal_window())
                    .unwrap_or(false);
                if !is_normal {
                    return;
                }
                let Some(state) = app.try_state::<Arc<AppState>>() else {
                    return;
                };
                let keep_in_tray = state
                    .get_settings()
                    .map(|s| s.close_to_tray)
                    .unwrap_or(true);
                if !keep_in_tray {
                    return;
                }
                api.prevent_close();
                if let Ok(next_drawer) = state.set_drawer_open(false) {
                    let _ = app.emit(crate::drawer::DRAWER_STATE_EVENT, &next_drawer);
                }
                let _ = window.hide();
            }
        })
        .manage(single_instance_guard)
        .manage(overlay)
        .manage(hotkey_backend)
        .manage(stt_manager)
        .manage(app_state)
        .manage(acp_manager)
        .setup(move |app| {
            let app_handle = app.handle().clone();
            let state_notify = Arc::clone(&state_for_setup);
            let acp_for_notify = Arc::clone(&acp_for_setup);
            let overlay_for_notify = Arc::clone(&overlay_for_setup);

            let state_lookup = Arc::clone(&state_for_setup);
            let state_save_rule = Arc::clone(&state_for_setup);
            let state_list_write = Arc::clone(&state_for_setup);
            let app_for_rules = app.handle().clone();
            let parse_rule_decision = |raw: &str| match raw {
                "allow_always" => Some(crate::acp::PermissionDecision::AllowAlways),
                "reject_always" => Some(crate::acp::PermissionDecision::RejectAlways),
                _ => None,
            };
            acp_for_setup.set_permission_rule_hooks(crate::acp::client::PermissionRuleHooks {
                lookup_rule: Arc::new(move |harness_id, tool_kind| {
                    state_lookup
                        .list_permission_rules()
                        .ok()
                        .and_then(|rules| {
                            rules
                                .into_iter()
                                .find(|r| r.harness_id == harness_id && r.tool_kind == tool_kind)
                        })
                        .and_then(|r| parse_rule_decision(&r.decision))
                }),
                save_rule: Arc::new(move |harness_id, tool_kind, decision| {
                    let dec_str = match decision {
                        crate::acp::PermissionDecision::AllowAlways => "allow_always",
                        crate::acp::PermissionDecision::RejectAlways => "reject_always",
                        _ => return,
                    };
                    if let Ok(updated) =
                        state_save_rule.upsert_permission_rule(harness_id, tool_kind, dec_str)
                    {
                        let _ = app_for_rules.emit(PERMISSION_RULES_UPDATED_EVENT, &updated);
                    }
                }),
                list_write_rules: Arc::new(move |harness_id| {
                    state_list_write
                        .list_permission_rules()
                        .ok()
                        .map(|rules| {
                            rules
                                .into_iter()
                                .filter(|r| r.harness_id == harness_id)
                                .filter_map(|r| {
                                    let dir_str = r.tool_kind.strip_prefix("external_write:")?;
                                    let dec = parse_rule_decision(&r.decision)?;
                                    Some((std::path::PathBuf::from(dir_str), dec))
                                })
                                .collect()
                        })
                        .unwrap_or_default()
                }),
            });

            let app_for_emit = app_handle.clone();
            let stream_coalescer = Arc::new(crate::acp::StreamEventCoalescer::new(Arc::new(
                move |event: AcpStreamEvent| {
                    let _ = app_for_emit.emit(ACP_STREAM_EVENT, &event);
                },
            )));
            acp_for_setup.set_event_sink(Arc::new(move |event: AcpStreamEvent| {
                if matches!(
                    event,
                    AcpStreamEvent::SessionTextDelta { .. }
                        | AcpStreamEvent::SessionThoughtDelta { .. }
                ) {
                    stream_coalescer.push(event);
                    return;
                }
                stream_coalescer.push(event.clone());

                if let AcpStreamEvent::AdapterStateChanged {
                    ref harness_id,
                    state,
                    ..
                } = event
                {
                    if let Some(tray_handles) = app_handle.try_state::<TrayMenuHandles>() {
                        let is_it = state_notify
                            .get_settings()
                            .map(|s| matches!(s.language, crate::drawer::Language::It))
                            .unwrap_or(false);
                        if let Ok(items) = tray_handles.harness_items.lock() {
                            if let Some((display, item)) = items.get(harness_id) {
                                let _ = item.set_text(format_tray_harness_status(
                                    display, state, is_it,
                                ));
                            }
                        }
                    }
                }

                let (kind, title, body, session_id) = match &event {
                    AcpStreamEvent::PermissionRequested { request } => (
                        Some(NotificationEventKind::PermissionRequested),
                        request.title.clone(),
                        request.description.clone(),
                        Some(request.session_id.as_str()),
                    ),
                    AcpStreamEvent::PromptCompleted {
                        session_id,
                        stop_reason,
                        ..
                    } if (stop_reason == "error" || stop_reason == "failed")
                        && !acp_for_notify.is_orchestrator_managed_session(session_id) => (
                        Some(NotificationEventKind::TaskFailed),
                        String::new(),
                        session_id.clone(),
                        Some(session_id.as_str()),
                    ),
                    AcpStreamEvent::PromptCompleted {
                        session_id,
                        stop_reason,
                        ..
                    } if stop_reason != "cancelled"
                        && !acp_for_notify.is_orchestrator_managed_session(session_id) => (
                        Some(NotificationEventKind::TaskCompleted),
                        String::new(),
                        session_id.clone(),
                        Some(session_id.as_str()),
                    ),
                    AcpStreamEvent::AdapterStateChanged {
                        harness_id,
                        state: crate::acp::types::AdapterConnectionState::AuthRequired,
                        message,
                    } => (
                        Some(NotificationEventKind::TaskFailed),
                        format!("auth:{harness_id}"),
                        message.clone().unwrap_or_default(),
                        None,
                    ),
                    AcpStreamEvent::AdapterStateChanged {
                        harness_id,
                        state: crate::acp::types::AdapterConnectionState::Error,
                        message,
                    } => (
                        Some(NotificationEventKind::TaskFailed),
                        format!("error:{harness_id}"),
                        message.clone().unwrap_or_default(),
                        None,
                    ),
                    _ => (None, String::new(), String::new(), None),
                };

                if let Some(notif_kind) = kind {
                    if let (Ok(settings), Ok(drawer)) =
                        (state_notify.get_settings(), state_notify.get_drawer_state())
                    {
                        let (notif_title, notif_body) = match (notif_kind, settings.language) {
                            (NotificationEventKind::TaskCompleted, crate::drawer::Language::En) => {
                                (
                                    "Response ready".to_string(),
                                    format!("Session {body} completed."),
                                )
                            }
                            (NotificationEventKind::TaskCompleted, crate::drawer::Language::It) => {
                                (
                                    "Risposta pronta".to_string(),
                                    format!("Sessione {body} completata."),
                                )
                            }
                            (NotificationEventKind::TaskFailed, crate::drawer::Language::En) => {
                                if let Some(hid) = title.strip_prefix("auth:") {
                                    (
                                        format!("Sign-in required ({hid})"),
                                        if body.is_empty() {
                                            format!("{hid} requires authentication.")
                                        } else {
                                            body
                                        },
                                    )
                                } else if let Some(hid) = title.strip_prefix("error:") {
                                    (
                                        format!("Adapter error ({hid})"),
                                        if body.is_empty() {
                                            format!("{hid} encountered an error.")
                                        } else {
                                            body
                                        },
                                    )
                                } else {
                                    (
                                        "Response failed".to_string(),
                                        format!("Session {body} failed."),
                                    )
                                }
                            }
                            (NotificationEventKind::TaskFailed, crate::drawer::Language::It) => {
                                if let Some(hid) = title.strip_prefix("auth:") {
                                    (
                                        format!("Autenticazione richiesta ({hid})"),
                                        if body.is_empty() {
                                            format!("{hid} richiede autenticazione.")
                                        } else {
                                            body
                                        },
                                    )
                                } else if let Some(hid) = title.strip_prefix("error:") {
                                    (
                                        format!("Errore adapter ({hid})"),
                                        if body.is_empty() {
                                            format!("{hid} ha riscontrato un errore.")
                                        } else {
                                            body
                                        },
                                    )
                                } else {
                                    (
                                        "Risposta non riuscita".to_string(),
                                        format!("Sessione {body} fallita."),
                                    )
                                }
                            }
                            _ => (title, body),
                        };
                        let focused = get_main_window(&app_handle)
                            .and_then(|w| w.is_focused().ok())
                            .unwrap_or(false);
                        let target_id = session_id.map(|sid| {
                            acp_for_notify
                                .chat_id_for_session(sid)
                                .unwrap_or_else(|| sid.to_string())
                        });
                        let app_for_click = app_handle.clone();
                        let state_for_click = Arc::clone(&state_notify);
                        let overlay_for_click = Arc::clone(&overlay_for_notify);
                        let on_click = target_id.as_ref().map(|_| {
                            let cb: crate::platform::NotificationClickCallback =
                                Arc::new(move |clicked_id: String| {
                                    if let Ok(next_drawer) = state_for_click.set_drawer_open(true) {
                                        let _ = app_for_click.emit(
                                            crate::drawer::DRAWER_STATE_EVENT,
                                            &next_drawer,
                                        );
                                    }
                                    if let Some(window) = get_main_window(&app_for_click) {
                                        let _ = overlay_for_click
                                            .set_drawer_input_region(&window, true);
                                        let _ = overlay_for_click.show_drawer(&window);
                                        let _ = window.set_focus();
                                    }
                                    let _ = app_for_click.emit(OPEN_SESSION_EVENT, clicked_id);
                                });
                            cb
                        });
                        let _ = maybe_notify_with_action(
                            current_notifications().as_ref(),
                            settings.notifications_enabled,
                            drawer.is_open,
                            focused,
                            settings.language,
                            notif_kind,
                            &notif_title,
                            &notif_body,
                            target_id.as_deref(),
                            on_click,
                        );
                    }
                }
            }));

            let app_for_screen = app.handle().clone();
            let overlay_for_screen = Arc::clone(&overlay_for_setup);
            let screen_capture_fn = Arc::new(move || {
                let window = get_main_window(&app_for_screen);
                let was_visible = window
                    .as_ref()
                    .and_then(|w| w.is_visible().ok())
                    .unwrap_or(false);
                if was_visible {
                    if let Some(ref w) = window {
                        let _ = overlay_for_screen.hide_drawer(w);
                    }
                    std::thread::sleep(std::time::Duration::from_millis(160));
                }
                let result = current_screenshot().capture_screen_png_base64();
                if was_visible {
                    if let Some(ref w) = window {
                        let _ = overlay_for_screen.show_drawer(w);
                    }
                }
                result
            });
            if let Ok(bridge) = ScreenCaptureBridge::start(screen_capture_fn) {
                let bridge = Arc::new(bridge);
                acp_for_setup.set_screen_bridge(Arc::clone(&bridge));
                app.manage(bridge);
            }

            if let Ok(orch_bridge) = OrchestratorMcpBridge::start() {
                let orch_bridge = Arc::new(orch_bridge);
                acp_for_setup.set_orchestrator_bridge(Arc::clone(&orch_bridge));
                app.manage(orch_bridge);
            }
            let orchestrator_mgr = Arc::new(OrchestratorManager::default());
            let app_for_orch = app.handle().clone();
            orchestrator_mgr.set_event_sink(Arc::new(move |event| {
                let _ = app_for_orch.emit(ORCHESTRATOR_EVENT, &event);
            }));
            app.manage(orchestrator_mgr);

            let state_for_skills = Arc::clone(&state_for_setup);
            let default_skills_dir = state_for_setup.skills_dir().unwrap_or_default();
            if let Ok(skills_bridge) = SkillsMcpBridge::start(
                default_skills_dir.clone(),
                Arc::new(move || {
                    state_for_skills.skills_overview().unwrap_or(
                        crate::acp::skills_mcp::SkillsOverview {
                            skills_dir: default_skills_dir.to_string_lossy().into_owned(),
                            extra_dirs: Vec::new(),
                            skills: Vec::new(),
                        },
                    )
                }),
            ) {
                let skills_bridge = Arc::new(skills_bridge);
                let app_for_skills_changed = app.handle().clone();
                let state_for_skills_changed = Arc::clone(&state_for_setup);
                skills_bridge.set_skills_changed_hook(Arc::new(move || {
                    if let Ok(overview) = state_for_skills_changed.skills_overview() {
                        let _ = app_for_skills_changed.emit(
                            crate::acp::skills_mcp::SKILLS_UPDATED_EVENT,
                            overview,
                        );
                    }
                }));
                let app_for_confirm = app.handle().clone();
                let overlay_for_confirm = Arc::clone(&overlay_for_setup);
                let state_for_confirm = Arc::clone(&state_for_setup);
                let bridge_for_confirm = Arc::clone(&skills_bridge);
                let app_for_deleted = app.handle().clone();
                let state_for_deleted = Arc::clone(&state_for_setup);
                skills_bridge.set_delete_hooks(
                    Arc::new(move |payload| {
                        let rx = bridge_for_confirm
                            .register_delete_confirmation(&payload.request_id)?;
                        if let Ok(next_drawer) = state_for_confirm.set_drawer_open(true) {
                            let _ = app_for_confirm.emit(
                                crate::drawer::DRAWER_STATE_EVENT,
                                &next_drawer,
                            );
                        }
                        if let Some(window) = get_main_window(&app_for_confirm) {
                            let _ = overlay_for_confirm.set_drawer_input_region(&window, true);
                            let _ = overlay_for_confirm.show_drawer(&window);
                            let _ = window.set_focus();
                        }
                        if let Err(e) = app_for_confirm.emit(
                            crate::acp::skills_mcp::SKILL_DELETE_REQUEST_EVENT,
                            payload,
                        ) {
                            bridge_for_confirm.cancel_delete_confirmation(&payload.request_id);
                            return Err(format!(
                                "Impossibile mostrare la conferma eliminazione: {e}"
                            ));
                        }
                        bridge_for_confirm.await_delete_confirmation(
                            &payload.request_id,
                            rx,
                            "skill",
                        )
                    }),
                    Arc::new(move |deleted| {
                        let _ = state_for_deleted.cleanup_disabled_skill(&deleted.id, &deleted.name);
                        if let Ok(overview) = state_for_deleted.skills_overview() {
                            let _ = app_for_deleted.emit(
                                crate::acp::skills_mcp::SKILLS_UPDATED_EVENT,
                                overview,
                            );
                        }
                    }),
                );
                let state_for_mcp_list = Arc::clone(&state_for_setup);
                let state_for_mcp_save = Arc::clone(&state_for_setup);
                let acp_for_mcp_save = Arc::clone(&acp_for_setup);
                let app_for_mcp_save = app.handle().clone();
                let state_for_mcp_toggle = Arc::clone(&state_for_setup);
                let acp_for_mcp_toggle = Arc::clone(&acp_for_setup);
                let app_for_mcp_toggle = app.handle().clone();
                let state_for_mcp_delete = Arc::clone(&state_for_setup);
                let acp_for_mcp_delete = Arc::clone(&acp_for_setup);
                let app_for_mcp_delete = app.handle().clone();
                let app_for_mcp_save_confirm = app.handle().clone();
                let overlay_for_mcp_save_confirm = Arc::clone(&overlay_for_setup);
                let state_for_mcp_save_confirm = Arc::clone(&state_for_setup);
                let bridge_for_mcp_save_confirm = Arc::clone(&skills_bridge);
                let app_for_mcp_confirm = app.handle().clone();
                let overlay_for_mcp_confirm = Arc::clone(&overlay_for_setup);
                let state_for_mcp_confirm = Arc::clone(&state_for_setup);
                let bridge_for_mcp_confirm = Arc::clone(&skills_bridge);
                skills_bridge.set_mcp_hooks(crate::acp::skills_mcp::McpServerHooks {
                    list: Arc::new(move || {
                        state_for_mcp_list
                            .list_mcp_servers()
                            .map_err(|e| e.to_string())
                    }),
                    save: Arc::new(move |server| {
                        let updated = state_for_mcp_save
                            .upsert_mcp_server(server)
                            .map_err(|e| e.to_string())?;
                        acp_for_mcp_save.set_user_mcp_servers(updated.clone());
                        acp_for_mcp_save.invalidate_adapter_when_idle("opencode");
                        let _ = app_for_mcp_save.emit(
                            crate::acp::skills_mcp::MCP_SERVERS_UPDATED_EVENT,
                            &updated,
                        );
                        Ok(updated)
                    }),
                    set_enabled: Arc::new(move |id, enabled| {
                        let updated = state_for_mcp_toggle
                            .set_mcp_server_enabled(id, enabled)
                            .map_err(|e| e.to_string())?;
                        acp_for_mcp_toggle.set_user_mcp_servers(updated.clone());
                        acp_for_mcp_toggle.invalidate_adapter_when_idle("opencode");
                        let _ = app_for_mcp_toggle.emit(
                            crate::acp::skills_mcp::MCP_SERVERS_UPDATED_EVENT,
                            &updated,
                        );
                        Ok(updated)
                    }),
                    delete: Arc::new(move |id| {
                        let updated = state_for_mcp_delete
                            .delete_mcp_server(id)
                            .map_err(|e| e.to_string())?;
                        acp_for_mcp_delete.set_user_mcp_servers(updated.clone());
                        acp_for_mcp_delete.invalidate_adapter_when_idle("opencode");
                        let _ = app_for_mcp_delete.emit(
                            crate::acp::skills_mcp::MCP_SERVERS_UPDATED_EVENT,
                            &updated,
                        );
                        Ok(updated)
                    }),
                    confirm_save: Some(Arc::new(move |payload| {
                        let rx = bridge_for_mcp_save_confirm
                            .register_delete_confirmation(&payload.request_id)?;
                        if let Ok(next_drawer) = state_for_mcp_save_confirm.set_drawer_open(true) {
                            let _ = app_for_mcp_save_confirm.emit(
                                crate::drawer::DRAWER_STATE_EVENT,
                                &next_drawer,
                            );
                        }
                        if let Some(window) = get_main_window(&app_for_mcp_save_confirm) {
                            let _ = overlay_for_mcp_save_confirm
                                .set_drawer_input_region(&window, true);
                            let _ = overlay_for_mcp_save_confirm.show_drawer(&window);
                            let _ = window.set_focus();
                        }
                        if let Err(e) = app_for_mcp_save_confirm
                            .emit(crate::acp::skills_mcp::MCP_SAVE_REQUEST_EVENT, payload)
                        {
                            bridge_for_mcp_save_confirm
                                .cancel_delete_confirmation(&payload.request_id);
                            return Err(format!(
                                "Impossibile mostrare la conferma salvataggio MCP: {e}"
                            ));
                        }
                        bridge_for_mcp_save_confirm.await_confirmation(
                            &payload.request_id,
                            rx,
                            "salvataggio server MCP",
                        )
                    })),
                    confirm_delete: Some(Arc::new(move |payload| {
                        let rx = bridge_for_mcp_confirm
                            .register_delete_confirmation(&payload.request_id)?;
                        if let Ok(next_drawer) = state_for_mcp_confirm.set_drawer_open(true) {
                            let _ = app_for_mcp_confirm.emit(
                                crate::drawer::DRAWER_STATE_EVENT,
                                &next_drawer,
                            );
                        }
                        if let Some(window) = get_main_window(&app_for_mcp_confirm) {
                            let _ = overlay_for_mcp_confirm.set_drawer_input_region(&window, true);
                            let _ = overlay_for_mcp_confirm.show_drawer(&window);
                            let _ = window.set_focus();
                        }
                        if let Err(e) = app_for_mcp_confirm
                            .emit(crate::acp::skills_mcp::MCP_DELETE_REQUEST_EVENT, payload)
                        {
                            bridge_for_mcp_confirm.cancel_delete_confirmation(&payload.request_id);
                            return Err(format!(
                                "Impossibile mostrare la conferma eliminazione MCP: {e}"
                            ));
                        }
                        bridge_for_mcp_confirm.await_delete_confirmation(
                            &payload.request_id,
                            rx,
                            "MCP",
                        )
                    })),
                });
                let state_for_mascot_list = Arc::clone(&state_for_setup);
                let state_for_mascot_get = Arc::clone(&state_for_setup);
                let state_for_mascot_save = Arc::clone(&state_for_setup);
                let app_for_mascot_save = app.handle().clone();
                let state_for_mascot_active = Arc::clone(&state_for_setup);
                let app_for_mascot_active = app.handle().clone();
                let state_for_mascot_delete = Arc::clone(&state_for_setup);
                let app_for_mascot_delete = app.handle().clone();
                let app_for_mascot_confirm = app.handle().clone();
                let overlay_for_mascot_confirm = Arc::clone(&overlay_for_setup);
                let state_for_mascot_confirm = Arc::clone(&state_for_setup);
                let bridge_for_mascot_confirm = Arc::clone(&skills_bridge);
                skills_bridge.set_mascot_hooks(crate::acp::skills_mcp::MascotHooks {
                    list: Arc::new(move || {
                        state_for_mascot_list
                            .mascots_overview()
                            .map_err(|e| e.to_string())
                    }),
                    get: Arc::new(move |id| {
                        state_for_mascot_get
                            .get_mascot(id)
                            .map_err(|e| e.to_string())
                    }),
                    save: Arc::new(move |def, must_not_exist, require_full_animations| {
                        let updated = state_for_mascot_save
                            .save_mascot(def, must_not_exist, require_full_animations)
                            .map_err(|e| e.to_string())?;
                        let _ = app_for_mascot_save
                            .emit(crate::mascot::MASCOTS_UPDATED_EVENT, &updated);
                        Ok(updated)
                    }),
                    set_active: Arc::new(move |id| {
                        let updated = state_for_mascot_active
                            .set_active_mascot(id)
                            .map_err(|e| e.to_string())?;
                        let _ = app_for_mascot_active
                            .emit(crate::mascot::MASCOTS_UPDATED_EVENT, &updated);
                        Ok(updated)
                    }),
                    delete: Arc::new(move |id| {
                        let updated = state_for_mascot_delete
                            .delete_mascot(id)
                            .map_err(|e| e.to_string())?;
                        let _ = app_for_mascot_delete
                            .emit(crate::mascot::MASCOTS_UPDATED_EVENT, &updated);
                        Ok(updated)
                    }),
                    confirm_delete: Arc::new(move |payload| {
                        let rx = bridge_for_mascot_confirm
                            .register_delete_confirmation(&payload.request_id)?;
                        if let Ok(next_drawer) = state_for_mascot_confirm.set_drawer_open(true) {
                            let _ = app_for_mascot_confirm.emit(
                                crate::drawer::DRAWER_STATE_EVENT,
                                &next_drawer,
                            );
                        }
                        if let Some(window) = get_main_window(&app_for_mascot_confirm) {
                            let _ =
                                overlay_for_mascot_confirm.set_drawer_input_region(&window, true);
                            let _ = overlay_for_mascot_confirm.show_drawer(&window);
                            let _ = window.set_focus();
                        }
                        if let Err(e) = app_for_mascot_confirm
                            .emit(crate::mascot::MASCOT_DELETE_REQUEST_EVENT, payload)
                        {
                            bridge_for_mascot_confirm
                                .cancel_delete_confirmation(&payload.request_id);
                            return Err(format!(
                                "Impossibile mostrare la conferma eliminazione mascotte: {e}"
                            ));
                        }
                        bridge_for_mascot_confirm.await_delete_confirmation(
                            &payload.request_id,
                            rx,
                            "mascotte",
                        )
                    }),
                });
                let app_for_question = app.handle().clone();
                let overlay_for_question = Arc::clone(&overlay_for_setup);
                let state_for_question = Arc::clone(&state_for_setup);
                let bridge_for_question = Arc::clone(&skills_bridge);
                skills_bridge.set_ask_user_question_hook(Arc::new(move |payload| {
                    let rx = bridge_for_question.register_user_question(&payload.request_id)?;
                    if let Ok(next_drawer) = state_for_question.set_drawer_open(true) {
                        let _ = app_for_question
                            .emit(crate::drawer::DRAWER_STATE_EVENT, &next_drawer);
                    }
                    if let Some(window) = get_main_window(&app_for_question) {
                        let _ = overlay_for_question.set_drawer_input_region(&window, true);
                        let _ = overlay_for_question.show_drawer(&window);
                        let _ = window.set_focus();
                    }
                    if let Err(e) = app_for_question
                        .emit(crate::acp::skills_mcp::ASK_USER_QUESTION_EVENT, payload)
                    {
                        bridge_for_question.cancel_user_question(&payload.request_id);
                        return Err(format!(
                            "Impossibile mostrare la domanda in chat: {e}"
                        ));
                    }
                    bridge_for_question.await_user_question(&payload.request_id, rx)
                }));
                acp_for_setup.set_skills_bridge(Arc::clone(&skills_bridge));
                app.manage(skills_bridge);
            }

            app.manage(MainWindowSlot::new());
            let (initial_height, prefer_normal_window) = state_for_setup
                .get_settings()
                .map(|s| (s.height_px, s.window_mode == crate::drawer::WindowMode::Window))
                .unwrap_or((540, false));
            create_or_replace_main_window(
                app.handle(),
                &overlay_for_setup,
                &state_for_setup,
                initial_height,
                prefer_normal_window,
                start_collapsed,
            )?;

            let app_si = app.handle().clone();
            let state_si = Arc::clone(&state_for_setup);
            let overlay_si = Arc::clone(&overlay_for_setup);
            single_instance_for_setup.set_activation_handler(Arc::new(move |token| {
                activate_drawer_from_system(&app_si, &state_si, &overlay_si, token.as_deref());
            }));

            if let Ok(initial_settings) = state_for_setup.get_settings() {
                let hk = initial_settings.hotkey.trim();
                if !hk.is_empty() {
                    let app_hk = app.handle().clone();
                    let state_hk = Arc::clone(&state_for_setup);
                    let overlay_hk = Arc::clone(&overlay_for_setup);
                    if let Err(err) = hotkey_for_setup.register_hotkey(
                        hk,
                        Arc::new(move || {
                            toggle_drawer_from_system(&app_hk, &state_hk, &overlay_hk);
                        }),
                    ) {
                        eprintln!("roomie: hotkey globale '{hk}' non registrata: {err}");
                    }
                }

                let is_it = matches!(initial_settings.language, crate::drawer::Language::It);
                let is_pinned = state_for_setup
                    .get_drawer_state()
                    .map(|s| s.is_pinned)
                    .unwrap_or(false);
                let lbl_toggle = if is_it { "Mostra / Nascondi" } else { "Show / Hide" };
                let lbl_pin = if is_it { "Mantieni aperto (Pin)" } else { "Pin open" };
                let lbl_pause = if is_it { "Sospendi hover" } else { "Pause hover" };
                let lbl_settings = if is_it { "Impostazioni" } else { "Settings" };
                let lbl_harness_status = if is_it { "Stato harness" } else { "Harness Status" };
                let lbl_restart = if is_it {
                    "Riavvia adapter"
                } else {
                    "Restart adapters"
                };
                let lbl_quit = if is_it { "Esci" } else { "Quit" };

                let mut harness_items_map = std::collections::BTreeMap::new();
                let mut harness_submenu_opt = None;
                if let Ok(harnesses) = acp_for_setup.list_harnesses() {
                    if !harnesses.is_empty() {
                        if let Ok(sub) = tauri::menu::Submenu::with_id(
                            app,
                            "tray_harness_status",
                            lbl_harness_status,
                            true,
                        ) {
                            for h in harnesses {
                                let label = format_tray_harness_status(&h.display_name, h.state, is_it);
                                if let Ok(item) = tauri::menu::MenuItem::with_id(
                                    app,
                                    format!("tray_harness_{}", h.id),
                                    label,
                                    false,
                                    None::<&str>,
                                ) {
                                    let _ = sub.append(&item);
                                    harness_items_map.insert(h.id, (h.display_name, item));
                                }
                            }
                            harness_submenu_opt = Some(sub);
                        }
                    }
                }

                if let (Ok(item_toggle), Ok(item_pin), Ok(item_pause), Ok(sep1), Ok(item_settings), Ok(item_restart), Ok(sep2), Ok(item_quit)) = (
                    tauri::menu::MenuItem::with_id(app, "tray_toggle", lbl_toggle, true, None::<&str>),
                    tauri::menu::CheckMenuItem::with_id(app, "tray_pin", lbl_pin, true, is_pinned, None::<&str>),
                    tauri::menu::CheckMenuItem::with_id(app, "tray_pause_hover", lbl_pause, true, initial_settings.pause_hover, None::<&str>),
                    tauri::menu::PredefinedMenuItem::separator(app),
                    tauri::menu::MenuItem::with_id(app, "tray_settings", lbl_settings, true, None::<&str>),
                    tauri::menu::MenuItem::with_id(app, "tray_restart", lbl_restart, true, None::<&str>),
                    tauri::menu::PredefinedMenuItem::separator(app),
                    tauri::menu::MenuItem::with_id(app, "tray_quit", lbl_quit, true, None::<&str>),
                ) {
                    app.manage(TrayMenuHandles {
                        pin: item_pin.clone(),
                        pause_hover: item_pause.clone(),
                        harness_submenu: harness_submenu_opt.clone(),
                        harness_items: std::sync::Mutex::new(harness_items_map),
                    });
                    let mut tray_entries: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = vec![
                        &item_toggle,
                        &item_pin,
                        &item_pause,
                        &sep1,
                    ];
                    if let Some(ref sub) = harness_submenu_opt {
                        tray_entries.push(sub);
                    }
                    tray_entries.push(&item_settings);
                    tray_entries.push(&item_restart);
                    tray_entries.push(&sep2);
                    tray_entries.push(&item_quit);
                    if let Ok(menu) = tauri::menu::Menu::with_items(app, &tray_entries) {
                        let tray_icon =
                            tauri::image::Image::from_bytes(include_bytes!("../icons/tray.png"))
                                .ok()
                                .or_else(|| app.default_window_icon().cloned())
                                .or_else(|| {
                                    tauri::image::Image::from_bytes(include_bytes!(
                                        "../icons/icon.png"
                                    ))
                                    .ok()
                                });
                        let app_menu = app.handle().clone();
                        let state_menu = Arc::clone(&state_for_setup);
                        let overlay_menu = Arc::clone(&overlay_for_setup);
                        let acp_menu = Arc::clone(&acp_for_setup);
                        let pin_handle = item_pin.clone();
                        let pause_handle = item_pause.clone();

                        let app_click = app.handle().clone();
                        let state_click = Arc::clone(&state_for_setup);
                        let overlay_click = Arc::clone(&overlay_for_setup);

                        let mut builder = tauri::tray::TrayIconBuilder::with_id("roomie-tray")
                            .menu(&menu)
                            .tooltip("roomie")
                            .show_menu_on_left_click(false)
                            .on_tray_icon_event(move |_tray, event| {
                                if let tauri::tray::TrayIconEvent::Click {
                                    button: tauri::tray::MouseButton::Left,
                                    button_state: tauri::tray::MouseButtonState::Up,
                                    ..
                                } = event
                                {
                                    toggle_drawer_from_system(
                                        &app_click,
                                        &state_click,
                                        &overlay_click,
                                    );
                                }
                            })
                            .on_menu_event(move |_app, event| match event.id().as_ref() {
                                "tray_toggle" => {
                                    toggle_drawer_from_system(
                                        &app_menu,
                                        &state_menu,
                                        &overlay_menu,
                                    );
                                }
                                "tray_pin" => {
                                    let current = state_menu
                                        .get_drawer_state()
                                        .map(|s| s.is_pinned)
                                        .unwrap_or(false);
                                    if let Ok(next) = state_menu.set_drawer_pinned(!current) {
                                        let _ = pin_handle.set_checked(next.is_pinned);
                                        let _ = app_menu
                                            .emit(crate::drawer::DRAWER_STATE_EVENT, &next);
                                    }
                                }
                                "tray_pause_hover" => {
                                    if let Ok(updated) = state_menu.toggle_pause_hover() {
                                        let _ = pause_handle.set_checked(updated.pause_hover);
                                        let _ = app_menu.emit(SETTINGS_UPDATED_EVENT, &updated);
                                    }
                                }
                                "tray_settings" => {
                                    if let Ok(next) = state_menu.set_drawer_open(true) {
                                        let _ = app_menu
                                            .emit(crate::drawer::DRAWER_STATE_EVENT, &next);
                                    }
                                    if let Some(win) = get_main_window(&app_menu) {
                                        let _ = overlay_menu.set_drawer_input_region(&win, true);
                                        let _ = overlay_menu.show_drawer(&win);
                                        let _ = win.set_focus();
                                    }
                                    let _ = app_menu.emit(OPEN_SETTINGS_EVENT, ());
                                }
                                "tray_restart" => {
                                    acp_menu.shutdown_all();
                                    let _ = app_menu.emit(ADAPTERS_RESTARTED_EVENT, ());
                                }
                                "tray_quit" => {
                                    app_menu.exit(0);
                                }
                                _ => {}
                            });
                        if let Some(icon) = tray_icon {
                            builder = builder.icon(icon);
                        }
                        if let Err(err) = builder.build(app) {
                            eprintln!("roomie: impossibile creare system tray: {err}");
                        }
                    }
                }
            }

            let initial_fs = overlay_for_setup.is_fullscreen_active();
            if let Ok(Some(initial_state)) =
                state_for_setup.set_fullscreen_suppressed(initial_fs)
            {
                if let Some(win) = get_main_window(app.handle()) {
                    let _ = overlay_for_setup.set_fullscreen_suppressed(&win, initial_fs);
                }
                let _ = app
                    .handle()
                    .emit(crate::drawer::DRAWER_STATE_EVENT, &initial_state);
            } else if initial_fs {
                if let Some(win) = get_main_window(app.handle()) {
                    let _ = overlay_for_setup.set_fullscreen_suppressed(&win, true);
                }
            }

            let monitor_stop = Arc::new((std::sync::Mutex::new(false), std::sync::Condvar::new()));
            app.manage(FullscreenMonitorStop {
                stop: Arc::clone(&monitor_stop),
            });
            let monitor_app = app.handle().clone();
            let monitor_state = Arc::clone(&state_for_setup);
            let monitor_overlay = Arc::clone(&overlay_for_setup);
            let monitor_acp = Arc::clone(&acp_for_setup);
            let _ = std::thread::Builder::new()
                .name("roomie-fullscreen-monitor".into())
                .spawn(move || {
                    let (lock, cvar) = &*monitor_stop;
                    let interval = std::time::Duration::from_millis(750);
                    let mut ticks: u32 = 0;
                    loop {
                        let Ok(guard) = lock.lock() else {
                            break;
                        };
                        let (guard, _) = match cvar.wait_timeout_while(guard, interval, |stop| !*stop)
                        {
                            Ok(res) => res,
                            Err(_) => break,
                        };
                        if *guard {
                            break;
                        }
                        drop(guard);

                        let is_fs = monitor_overlay.is_fullscreen_active();
                        if let Ok(Some(next_state)) =
                            monitor_state.set_fullscreen_suppressed(is_fs)
                        {
                            if let Some(win) = get_main_window(&monitor_app) {
                                let _ = monitor_overlay.set_fullscreen_suppressed(&win, is_fs);
                            }
                            let _ =
                                monitor_app.emit(crate::drawer::DRAWER_STATE_EVENT, &next_state);
                        }

                        ticks = ticks.wrapping_add(1);
                        if ticks % 20 == 0 {
                            if let Ok(settings) = monitor_state.get_settings() {
                                if settings.adapter_idle_timeout_mins > 0 {
                                    let reaped = monitor_acp.reap_idle_adapters(
                                        std::time::Duration::from_secs(
                                            u64::from(settings.adapter_idle_timeout_mins) * 60,
                                        ),
                                    );
                                    let is_it = matches!(
                                        settings.language,
                                        crate::drawer::Language::It
                                    );
                                    for hid in reaped {
                                        let ev = AcpStreamEvent::AdapterStateChanged {
                                            harness_id: hid.clone(),
                                            state: crate::acp::types::AdapterConnectionState::Stopped,
                                            message: None,
                                        };
                                        let _ = monitor_app.emit(ACP_STREAM_EVENT, &ev);
                                        if let Some(tray_handles) =
                                            monitor_app.try_state::<TrayMenuHandles>()
                                        {
                                            if let Ok(items) = tray_handles.harness_items.lock() {
                                                if let Some((display, item)) = items.get(&hid) {
                                                    let _ = item.set_text(
                                                        format_tray_harness_status(
                                                            display,
                                                            crate::acp::types::AdapterConnectionState::Stopped,
                                                            is_it,
                                                        ),
                                                    );
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::drawer::drawer_get_state,
            commands::drawer::drawer_set_open,
            commands::drawer::drawer_set_pinned,
            commands::drawer::drawer_set_permission_profile,
            commands::drawer::drawer_set_vertical_resize,
            commands::drawer::drawer_open_external_url,
            commands::drawer::drawer_open_local_path,
            commands::drawer::drawer_load_history,
            commands::drawer::drawer_save_history,
            commands::drawer::drawer_load_temp_history,
            commands::drawer::drawer_save_temp_history,
            commands::drawer::drawer_search_history,
            commands::settings::settings_get,
            commands::settings::settings_update,
            commands::settings::settings_runtime_info,
            commands::settings::orchestrator_get_config,
            commands::settings::orchestrator_update_config,
            commands::settings::mcp_list,
            commands::settings::mcp_save,
            commands::settings::mcp_set_enabled,
            commands::settings::mcp_delete,
            commands::settings::skills_list,
            commands::settings::skills_set_enabled,
            commands::settings::skills_add_dir,
            commands::settings::skills_remove_dir,
            commands::settings::skills_delete,
            commands::settings::skills_resolve_delete_request,
            commands::settings::mcp_resolve_save_request,
            commands::settings::mcp_resolve_delete_request,
            commands::settings::mascots_list,
            commands::settings::mascots_get,
            commands::settings::mascots_save,
            commands::settings::mascots_set_active,
            commands::settings::mascots_delete,
            commands::settings::mascots_resolve_delete_request,
            commands::settings::custom_adapters_list,
            commands::settings::custom_adapters_save,
            commands::settings::custom_adapters_delete,
            commands::settings::favorites_list,
            commands::settings::favorites_save,
            commands::settings::favorites_delete,
            commands::settings::snippets_list,
            commands::settings::snippets_save,
            commands::settings::snippets_delete,
            commands::settings::permissions_list_rules,
            commands::settings::permissions_delete_rule,
            commands::settings::permissions_clear_rules,
            commands::acp::acp_list_harnesses,
            commands::acp::acp_list_sessions,
            commands::acp::acp_close_session,
            commands::acp::acp_initialize_harness,
            commands::acp::acp_create_session,
            commands::acp::acp_resume_session,
            commands::acp::acp_fork_session,
            commands::acp::acp_set_chat_screen_capture,
            commands::acp::acp_send_prompt,
            commands::acp::acp_set_config_option,
            commands::acp::acp_cancel_prompt,
            commands::acp::acp_resolve_permission,
            commands::acp::acp_resolve_user_question,
            commands::acp::acp_launch_terminal_auth,
            commands::acp::orchestrator_probe_harness_options,
            commands::acp::orchestrator_send_prompt,
            commands::acp::orchestrator_approve_plan,
            commands::acp::orchestrator_reject_plan,
            commands::acp::orchestrator_cancel,
            commands::providers::providers_list,
            commands::providers::providers_save,
            commands::providers::providers_refresh_models,
            commands::providers::providers_set_models_enabled,
            commands::providers::providers_delete,
            commands::providers::providers_validate,
            commands::providers::providers_set_secret,
            commands::providers::providers_has_secret,
            commands::providers::providers_delete_secret,
            commands::providers::providers_discover_local,
            commands::providers::providers_opencode_fallback_status,
            commands::providers::providers_apply_opencode_fallback,
            commands::providers::providers_remove_opencode_fallback,
            commands::providers::providers_test_agentic,
            commands::context::context_default_cwd,
            commands::context::context_create_temp_cwd,
            commands::context::context_cleanup_temp_cwd,
            commands::context::context_untrack_temp_cwd,
            commands::context::context_check_temp_cwds_exist,
            commands::context::context_pick_directory,
            commands::context::context_capture_region,
            commands::context::context_list_recent_cwds,
            commands::context::context_record_recent_cwd,
            commands::context::context_set_cwd_pinned,
            commands::context::context_remove_recent_cwd,
            commands::context::context_search_paths,
            commands::context::context_resolve_file_in_cwd,
            commands::context::context_read_image_file,
            commands::context::context_scan_secrets,
            commands::context::context_git_status,
            commands::handoff::handoff_preview,
            commands::handoff::handoff_open_terminal,
            commands::handoff::handoff_open_ide,
            commands::stt::stt_validate_config,
            commands::stt::stt_get_config,
            commands::stt::stt_update_config,
            commands::stt::stt_set_api_key,
            commands::stt::stt_has_api_key,
            commands::stt::stt_delete_api_key,
            commands::stt::stt_start_recording,
            commands::stt::stt_stop_and_transcribe,
            commands::stt::stt_cancel_recording,
            commands::stt::stt_whisper_status,
            commands::stt::stt_download_whisper_binary,
            commands::stt::stt_download_whisper_model,
            commands::stt::stt_delete_whisper_model,
            commands::stt::stt_cancel_whisper_download,
        ]);

    let app = match builder.build(tauri::generate_context!()) {
        Ok(app) => app,
        Err(err) => {
            eprintln!("Errore durante la build di roomie: {err}");
            return;
        }
    };

    app.run(|handle, event| {
        if let tauri::RunEvent::ExitRequested { .. } = event {
            if let Some(stt) = handle.try_state::<Arc<SttManager>>() {
                stt.cancel_recording();
                stt.cancel_download();
            }
            if let Some(hotkey) = handle.try_state::<Arc<dyn GlobalHotkeyBackend>>() {
                hotkey.unregister();
            }
            if let Some(acp) = handle.try_state::<Arc<AcpManager>>() {
                if let Some(orchestrator) = handle.try_state::<Arc<OrchestratorManager>>() {
                    orchestrator.cancel_all(&acp);
                }
                acp.shutdown_all();
            }
            if let Some(state) = handle.try_state::<Arc<AppState>>() {
                state.cleanup_unused_temp_chat_dirs();
            }
            if let Some(monitor) = handle.try_state::<FullscreenMonitorStop>() {
                let (lock, cvar) = &*monitor.stop;
                if let Ok(mut stopped) = lock.lock() {
                    *stopped = true;
                    cvar.notify_all();
                }
            }
            if let Some(overlay) = handle.try_state::<Arc<dyn PlatformOverlay>>() {
                overlay.cleanup();
            }
            if let Some(single_instance) = handle.try_state::<Arc<dyn SingleInstanceGuard>>() {
                single_instance.shutdown();
            }
        }
    });
}
