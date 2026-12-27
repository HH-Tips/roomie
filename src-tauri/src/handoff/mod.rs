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
        closed_acp_first: false,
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
    let mut plan = build_handoff_plan(acp, ctx, harness_id, session_id, cwd)?;
    // Chiusura pulita lato ACP obbligatoria prima dello handoff esterno.
    acp.close_session(session_id)?;
    plan.closed_acp_first = true;
    launcher.open_terminal_with_command(terminal_cmd, Path::new(&plan.cwd), &plan.resume_command)?;
    Ok(plan)
}

pub fn open_in_ide(
    acp: &AcpManager,
    launcher: &dyn TerminalLauncher,
    ide_cmd: Option<&str>,
    cwd: &Path,
    file: Option<&Path>,
    line: Option<u32>,
    session_id: Option<&str>,
) -> AppResult<()> {
    let valid_cwd = validate_absolute_cwd(cwd)?;
    let validated_file = match file {
        Some(f) => {
            let raw = f.to_string_lossy();
            if raw.trim_start().starts_with('-') {
                return Err(crate::error::AppError::Validation(
                    "percorso file IDE non valido".into(),
                ));
            }
            let candidate = if f.is_absolute() {
                f.to_path_buf()
            } else {
                valid_cwd.join(f)
            };
            if !candidate.exists() {
                return Err(crate::error::AppError::NotFound(format!(
                    "file non trovato: {}",
                    candidate.display()
                )));
            }
            Some(candidate.canonicalize().unwrap_or(candidate))
        }
        None => None,
    };
    if let Some(sid) = session_id.map(str::trim).filter(|s| !s.is_empty()) {
        acp.close_session(sid)?;
    }
    launcher.open_ide_at_path(ide_cmd, &valid_cwd, validated_file.as_deref(), line)
}
