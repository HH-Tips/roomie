use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Arc;

use tauri::State;

use crate::acp::adapters::AdapterContext;
use crate::acp::AcpManager;
use crate::drawer::AppState;
use crate::error::AppResult;
use crate::handoff::{build_handoff_plan, open_in_ide, open_in_terminal, HandoffPlan};
use crate::platform::current_launcher;

#[tauri::command]
pub fn handoff_preview(
    state: State<'_, Arc<AppState>>,
    acp: State<'_, Arc<AcpManager>>,
    harness_id: String,
    session_id: String,
    cwd: String,
) -> AppResult<HandoffPlan> {
    let ctx = AdapterContext {
        opencode_db_path: state.opencode_db_path_string(),
        opencode_config_content: None,
        ephemeral_secret_env: BTreeMap::new(),
    };
    build_handoff_plan(&acp, &ctx, &harness_id, &session_id, Path::new(&cwd))
}

#[tauri::command]
pub fn handoff_open_terminal(
    state: State<'_, Arc<AppState>>,
    acp: State<'_, Arc<AcpManager>>,
    harness_id: String,
    session_id: String,
    cwd: String,
) -> AppResult<HandoffPlan> {
    let settings = state.get_settings()?;
    let terminal_cmd = if settings.terminal_command.trim().is_empty() {
        None
    } else {
        Some(settings.terminal_command.as_str())
    };
    let ctx = AdapterContext {
        opencode_db_path: state.opencode_db_path_string(),
        opencode_config_content: None,
        ephemeral_secret_env: BTreeMap::new(),
    };
    open_in_terminal(
        &acp,
        current_launcher().as_ref(),
        &ctx,
        terminal_cmd,
        &harness_id,
        &session_id,
        Path::new(&cwd),
    )
}

#[tauri::command]
pub fn handoff_open_ide(
    state: State<'_, Arc<AppState>>,
    acp: State<'_, Arc<AcpManager>>,
    cwd: String,
    file: Option<String>,
    line: Option<u32>,
    session_id: Option<String>,
) -> AppResult<()> {
    let settings = state.get_settings()?;
    let ide_cmd = if settings.ide_command.trim().is_empty() {
        None
    } else {
        Some(settings.ide_command.as_str())
    };
    open_in_ide(
        &acp,
        current_launcher().as_ref(),
        ide_cmd,
        Path::new(&cwd),
        file.as_deref().map(Path::new),
        line,
        session_id.as_deref(),
    )
}
