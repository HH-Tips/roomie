use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Arc;

use serde::Serialize;
use serde_json::Value;
use tauri::{Emitter, State};

use crate::acp::adapters::AdapterContext;
use crate::acp::screen_mcp::ENV_SCREEN_MCP_TOKEN;
use crate::acp::skills_mcp::{
    SkillsMcpBridge, UserQuestionResponse, BUILTIN_SKILLS_MCP_ID, ENV_SKILLS_MCP_TOKEN,
};
use crate::acp::{
    AcpManager, ContentBlock, CreateSessionResponse, HarnessDescriptor, PermissionDecision,
    SessionInfo,
};
use crate::acp::types::TurnUsage;
use crate::context::{default_cwd, validate_absolute_cwd};
use crate::drawer::AppState;
use crate::error::{AppError, AppResult};
use crate::platform::{current_keyring, current_launcher, PlatformOverlay};
use crate::providers::build_opencode_injection;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AcpPromptResponse {
    pub text: String,
    pub stop_reason: String,
    #[serde(default)]
    pub usage: Option<TurnUsage>,
}

fn build_adapter_context(
    state: &AppState,
    acp: &AcpManager,
    harness_id: &str,
) -> AppResult<(AdapterContext, Vec<String>)> {
    let opencode_db_path = state.opencode_db_path_string();
    if harness_id == "opencode" {
        let custom_providers = state.list_custom_providers()?;
        let (mut opencode_config_content, mut ephemeral_secret_env) =
            build_opencode_injection(&custom_providers, current_keyring().as_ref())?;

        let injected_provider_ids: Vec<String> = custom_providers
            .iter()
            .filter(|p| p.models.iter().any(|m| m.enabled))
            .map(|p| p.id.clone())
            .collect();

        // Inietta `websearch` (TinyFish) e il server MCP HTTP locale `roomie-screen` in
        // OPENCODE_CONFIG_CONTENT (senza modificare `~/.config/opencode/` e usando
        // `{env:ROOMIE_SCREEN_MCP_TOKEN}` per non mettere token in chiaro nel JSON).
        let mut root = opencode_config_content
            .as_deref()
            .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
            .unwrap_or_else(|| {
                serde_json::json!({
                    "$schema": "https://opencode.ai/config.json"
                })
            });
        if let Some(obj) = root.as_object_mut() {
            obj.insert(
                "websearch".into(),
                serde_json::json!({ "provider": "tinyfish" }),
            );
            if let Some((mcp_url, mcp_token)) = acp.opencode_mcp_config() {
                let mcp_entry = obj
                    .entry("mcp")
                    .or_insert_with(|| serde_json::json!({}));
                if let Some(mcp_map) = mcp_entry.as_object_mut() {
                    mcp_map.insert(
                        "roomie-screen".into(),
                        serde_json::json!({
                            "type": "remote",
                            "url": mcp_url,
                            "enabled": true,
                            "headers": {
                                "Authorization": format!("Bearer {{env:{ENV_SCREEN_MCP_TOKEN}}}")
                            }
                        }),
                    );
                }
                ephemeral_secret_env.insert(ENV_SCREEN_MCP_TOKEN.into(), mcp_token);
            }
            if let Some((skills_url, skills_token)) = acp.opencode_skills_mcp_config() {
                let mcp_entry = obj
                    .entry("mcp")
                    .or_insert_with(|| serde_json::json!({}));
                if let Some(mcp_map) = mcp_entry.as_object_mut() {
                    mcp_map.insert(
                        BUILTIN_SKILLS_MCP_ID.into(),
                        serde_json::json!({
                            "type": "remote",
                            "url": skills_url,
                            "enabled": true,
                            "headers": {
                                "Authorization": format!("Bearer {{env:{ENV_SKILLS_MCP_TOKEN}}}")
                            }
                        }),
                    );
                }
                ephemeral_secret_env.insert(ENV_SKILLS_MCP_TOKEN.into(), skills_token);
            }
            if let Ok(user_mcps) = state.list_mcp_servers() {
                let enabled_mcps: Vec<_> = user_mcps
                    .into_iter()
                    .filter_map(|m| m.to_opencode_entry().map(|e| (m.id, e)))
                    .collect();
                if !enabled_mcps.is_empty() {
                    let mcp_entry = obj
                        .entry("mcp")
                        .or_insert_with(|| serde_json::json!({}));
                    if let Some(mcp_map) = mcp_entry.as_object_mut() {
                        for (id, entry) in enabled_mcps {
                            if id.eq_ignore_ascii_case(crate::acp::types::BUILTIN_SCREEN_MCP_ID)
                                || id.eq_ignore_ascii_case(BUILTIN_SKILLS_MCP_ID)
                            {
                                continue;
                            }
                            mcp_map.insert(id, entry);
                        }
                    }
                }
            }
        }
        if let Ok(serialized) = serde_json::to_string(&root) {
            opencode_config_content = Some(serialized);
        }

        Ok((
            AdapterContext {
                opencode_db_path,
                opencode_config_content,
                ephemeral_secret_env,
            },
            injected_provider_ids,
        ))
    } else {
        Ok((
            AdapterContext {
                opencode_db_path,
                opencode_config_content: None,
                ephemeral_secret_env: BTreeMap::new(),
            },
            Vec::new(),
        ))
    }
}

#[tauri::command]
pub fn acp_list_harnesses(acp: State<'_, Arc<AcpManager>>) -> AppResult<Vec<HarnessDescriptor>> {
    acp.list_harnesses()
}

#[tauri::command]
pub fn acp_list_sessions(acp: State<'_, Arc<AcpManager>>) -> AppResult<Vec<SessionInfo>> {
    acp.list_sessions()
}

#[tauri::command]
pub fn acp_close_session(acp: State<'_, Arc<AcpManager>>, session_id: String) -> AppResult<()> {
    acp.close_session(&session_id)
}

#[tauri::command]
pub async fn acp_initialize_harness(
    state: State<'_, Arc<AppState>>,
    acp: State<'_, Arc<AcpManager>>,
    harness_id: String,
    cwd: String,
) -> AppResult<HarnessDescriptor> {
    let (ctx, _) = build_adapter_context(&state, &acp, &harness_id)?;
    let acp_arc = Arc::clone(&acp);
    tauri::async_runtime::spawn_blocking(move || {
        acp_arc.initialize_harness(&harness_id, &ctx, Path::new(&cwd))
    })
    .await
    .map_err(|e| AppError::Acp(format!("errore task initialize harness: {e}")))?
}

#[tauri::command]
pub async fn acp_create_session(
    state: State<'_, Arc<AppState>>,
    acp: State<'_, Arc<AcpManager>>,
    harness_id: String,
    cwd: String,
    chat_id: Option<String>,
) -> AppResult<CreateSessionResponse> {
    let (ctx, injected_provider_ids) = build_adapter_context(&state, &acp, &harness_id)?;
    let acp_arc = Arc::clone(&acp);
    tauri::async_runtime::spawn_blocking(move || {
        acp_arc.create_session(
            &harness_id,
            &ctx,
            Path::new(&cwd),
            &injected_provider_ids,
            chat_id.as_deref(),
        )
    })
    .await
    .map_err(|e| AppError::Acp(format!("errore task create session: {e}")))?
}

#[tauri::command]
pub async fn acp_resume_session(
    state: State<'_, Arc<AppState>>,
    acp: State<'_, Arc<AcpManager>>,
    harness_id: String,
    session_id: String,
    cwd: String,
    chat_id: Option<String>,
) -> AppResult<CreateSessionResponse> {
    let (ctx, injected_provider_ids) = build_adapter_context(&state, &acp, &harness_id)?;
    let acp_arc = Arc::clone(&acp);
    tauri::async_runtime::spawn_blocking(move || {
        acp_arc.resume_session(
            &harness_id,
            &session_id,
            &ctx,
            Path::new(&cwd),
            &injected_provider_ids,
            chat_id.as_deref(),
        )
    })
    .await
    .map_err(|e| AppError::Acp(format!("errore task resume session: {e}")))?
}

#[tauri::command]
pub async fn acp_fork_session(
    state: State<'_, Arc<AppState>>,
    acp: State<'_, Arc<AcpManager>>,
    harness_id: String,
    session_id: String,
    cwd: String,
    chat_id: Option<String>,
) -> AppResult<CreateSessionResponse> {
    let (ctx, injected_provider_ids) = build_adapter_context(&state, &acp, &harness_id)?;
    let acp_arc = Arc::clone(&acp);
    tauri::async_runtime::spawn_blocking(move || {
        acp_arc.fork_session(
            &harness_id,
            &session_id,
            &ctx,
            Path::new(&cwd),
            &injected_provider_ids,
            chat_id.as_deref(),
        )
    })
    .await
    .map_err(|e| AppError::Acp(format!("errore task fork session: {e}")))?
}

#[tauri::command]
pub fn acp_set_chat_screen_capture(
    acp: State<'_, Arc<AcpManager>>,
    chat_id: String,
    enabled: bool,
) {
    acp.set_chat_screen_capture(&chat_id, enabled);
}

#[tauri::command]
pub async fn acp_send_prompt(
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    acp: State<'_, Arc<AcpManager>>,
    overlay: State<'_, Arc<dyn PlatformOverlay>>,
    harness_id: String,
    session_id: String,
    prompt: Vec<ContentBlock>,
) -> AppResult<AcpPromptResponse> {
    let acp_arc = Arc::clone(&acp);
    let sid_for_task = session_id.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        acp_arc.send_prompt_blocks(&harness_id, &sid_for_task, prompt)
    })
    .await
    .map_err(|e| AppError::Acp(format!("errore task send prompt: {e}")))?;

    match result {
        Ok((response_text, stop_reason, usage)) => Ok(AcpPromptResponse {
            text: response_text,
            stop_reason,
            usage,
        }),
        Err(err) => {
            let err_text = err.to_string();
            let lower = err_text.to_ascii_lowercase();
            if !lower.contains("cancelled") && !lower.contains("canceled") {
                if let (Ok(settings), Ok(drawer)) = (state.get_settings(), state.get_drawer_state())
                {
                    let focused = crate::get_main_window(&app)
                        .and_then(|w| w.is_focused().ok())
                        .unwrap_or(false);
                    let target_id = acp
                        .chat_id_for_session(&session_id)
                        .unwrap_or_else(|| session_id.clone());
                    let is_it = matches!(settings.language, crate::drawer::Language::It);
                    let title = if is_it {
                        "Risposta non riuscita"
                    } else {
                        "Response failed"
                    };
                    let app_click = app.clone();
                    let state_click = Arc::clone(&state);
                    let overlay_click = Arc::clone(&overlay);
                    let on_click: crate::platform::NotificationClickCallback =
                        Arc::new(move |clicked_id: String| {
                            if let Ok(next_drawer) = state_click.set_drawer_open(true) {
                                let _ = app_click
                                    .emit(crate::drawer::DRAWER_STATE_EVENT, &next_drawer);
                            }
                            if let Some(window) = crate::get_main_window(&app_click) {
                                let _ = overlay_click.set_drawer_input_region(&window, true);
                                let _ = overlay_click.show_drawer(&window);
                                let _ = window.set_focus();
                            }
                            let _ = app_click.emit(crate::OPEN_SESSION_EVENT, clicked_id);
                        });
                    let _ = crate::notifications::maybe_notify_with_action(
                        crate::platform::current_notifications().as_ref(),
                        settings.notifications_enabled,
                        drawer.is_open,
                        focused,
                        settings.language,
                        crate::notifications::NotificationEventKind::TaskFailed,
                        title,
                        &err_text,
                        Some(&target_id),
                        Some(on_click),
                    );
                }
            }
            Err(err)
        }
    }
}

#[tauri::command]
pub async fn acp_set_config_option(
    acp: State<'_, Arc<AcpManager>>,
    harness_id: String,
    session_id: String,
    config_id: String,
    value: String,
) -> AppResult<Value> {
    let acp_arc = Arc::clone(&acp);
    tauri::async_runtime::spawn_blocking(move || {
        acp_arc.set_config_option(&harness_id, &session_id, &config_id, &value)
    })
    .await
    .map_err(|e| AppError::Acp(format!("errore task set config option: {e}")))?
}

#[tauri::command]
pub fn acp_cancel_prompt(
    acp: State<'_, Arc<AcpManager>>,
    harness_id: String,
    session_id: String,
) -> AppResult<()> {
    acp.cancel_prompt(&harness_id, &session_id)
}

#[tauri::command]
pub fn acp_resolve_permission(
    acp: State<'_, Arc<AcpManager>>,
    harness_id: String,
    request_id: String,
    decision: PermissionDecision,
) -> AppResult<()> {
    acp.resolve_permission(&harness_id, &request_id, decision)
}

#[tauri::command]
pub fn acp_resolve_user_question(
    skills_bridge: State<'_, Arc<SkillsMcpBridge>>,
    request_id: String,
    response: UserQuestionResponse,
) -> AppResult<()> {
    let _ = skills_bridge.resolve_user_question(&request_id, response);
    Ok(())
}

#[tauri::command]
pub fn acp_launch_terminal_auth(
    state: State<'_, Arc<AppState>>,
    acp: State<'_, Arc<AcpManager>>,
    harness_id: String,
    cwd: Option<String>,
) -> AppResult<String> {
    let harnesses = acp.list_harnesses()?;
    let desc = harnesses
        .into_iter()
        .find(|h| h.id == harness_id)
        .ok_or_else(|| AppError::NotFound(format!("harness ACP sconosciuto: {harness_id}")))?;
    let method = desc
        .capabilities
        .auth_methods
        .iter()
        .find(|m| {
            m.kind.eq_ignore_ascii_case("terminal-auth")
                && m.command.as_deref().is_some_and(|c| !c.trim().is_empty())
        })
        .or_else(|| {
            desc.capabilities
                .auth_methods
                .iter()
                .find(|m| m.command.as_deref().is_some_and(|c| !c.trim().is_empty()))
        })
        .ok_or_else(|| {
            AppError::Validation(format!(
                "L'harness '{}' non espone un comando di login da terminale.",
                desc.display_name
            ))
        })?;
    let auth_cmd = method
        .command
        .as_deref()
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    if auth_cmd.is_empty()
        || auth_cmd.chars().any(|c| {
            matches!(
                c,
                ';' | '|' | '&' | '`' | '$' | '(' | ')' | '<' | '>' | '\n' | '\r' | '\0'
            )
        })
    {
        return Err(AppError::Validation(format!(
            "Comando di login non sicuro rifiutato per l'harness '{}'.",
            desc.display_name
        )));
    }
    let first_tok = auth_cmd
        .split_whitespace()
        .next()
        .unwrap_or("")
        .trim_matches(|c| c == '"' || c == '\'');
    let first_bin = Path::new(first_tok)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(first_tok)
        .to_ascii_lowercase();
    let bin_allowed = match harness_id.as_str() {
        "opencode" => matches!(first_bin.as_str(), "opencode" | "opencode.exe" | "opencode.cmd"),
        "agy" => matches!(first_bin.as_str(), "agy" | "agy.exe" | "agy.cmd"),
        "codex" => matches!(first_bin.as_str(), "codex" | "codex.exe" | "codex.cmd"),
        "claude_code" => matches!(
            first_bin.as_str(),
            "claude"
                | "claude.exe"
                | "claude.cmd"
                | "claude-agent-acp"
                | "claude-agent-acp.exe"
                | "claude-agent-acp.cmd"
                | "npx"
                | "npx.cmd"
        ),
        _ => true,
    };
    if !bin_allowed {
        return Err(AppError::Validation(format!(
            "Comando di login non autorizzato per l'harness '{}'.",
            desc.display_name
        )));
    }
    let settings = state.get_settings()?;
    let target_cwd = if let Some(raw) = cwd.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        validate_absolute_cwd(Path::new(raw))?
    } else if !settings.default_cwd.trim().is_empty() {
        validate_absolute_cwd(Path::new(&settings.default_cwd))?
    } else {
        default_cwd()?
    };
    let terminal_cmd = if settings.terminal_command.trim().is_empty() {
        None
    } else {
        Some(settings.terminal_command.as_str())
    };
    current_launcher().open_terminal_with_command(terminal_cmd, &target_cwd, &auth_cmd)?;
    Ok(auth_cmd)
}
