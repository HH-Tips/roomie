//! Handoff pulito verso terminale o IDE esterno.
//!
//! Invariante architetturale:
//! Eseguire SEMPRE `session/close` lato ACP prima di aprire il terminale o IDE esterno,
//! così da evitare conflitti di scrittura sulla sessione. Per OpenCode includere
//! esplicitamente `OPENCODE_DB="<percorso_assoluto>"` nel comando di resume.

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::acp::adapters::AdapterContext;
use crate::acp::AcpManager;
use crate::context::validate_absolute_cwd;
use crate::error::AppResult;
use crate::platform::TerminalLauncher;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HandoffPlan {
    pub session_id: String,
    pub harness_id: String,
    pub cwd: String,
    pub resume_command: String,
    pub closed_acp_first: bool,
}

pub fn build_handoff_plan(
    acp: &AcpManager,
    ctx: &AdapterContext,
    harness_id: &str,
    session_id: &str,
    cwd: &Path,
) -> AppResult<HandoffPlan> {
    let valid_cwd = validate_absolute_cwd(cwd)?;
    let adapter = acp.find_adapter(harness_id)?;
    let resume_command = adapter.resume_command(ctx, session_id);

    Ok(HandoffPlan {
        session_id: session_id.to_string(),
        harness_id: harness_id.to_string(),
        cwd: valid_cwd.to_string_lossy().into_owned(),
        resume_command,
        closed_acp_first: true,
    })
}

pub fn open_in_terminal(
    acp: &AcpManager,
    launcher: &dyn TerminalLauncher,
    ctx: &AdapterContext,
    terminal_cmd: Option<&str>,
    harness_id: &str,
    session_id: &str,
    cwd: &Path,
) -> AppResult<HandoffPlan> {
    let plan = build_handoff_plan(acp, ctx, harness_id, session_id, cwd)?;
    // Chiusura pulita lato ACP obbligatoria prima dello handoff esterno.
    acp.close_session(session_id)?;
    launcher.open_terminal_with_command(terminal_cmd, Path::new(&plan.cwd), &plan.resume_command)?;
    Ok(plan)
}

pub fn open_in_ide(
    launcher: &dyn TerminalLauncher,
    ide_cmd: Option<&str>,
    cwd: &Path,
    file: Option<&Path>,
    line: Option<u32>,
) -> AppResult<()> {
    let valid_cwd = validate_absolute_cwd(cwd)?;
    launcher.open_ide_at_path(ide_cmd, &valid_cwd, file, line)
}
