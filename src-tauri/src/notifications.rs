//! Notifiche native OS emesse solo quando il drawer è collassato o non ha il focus.

use crate::drawer::Language;
use crate::error::AppResult;
use crate::platform::NotificationBackend;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NotificationEventKind {
    TaskCompleted,
    TaskFailed,
    PermissionRequested,
}

#[allow(clippy::too_many_arguments)]
pub fn maybe_notify(
    backend: &dyn NotificationBackend,
    enabled: bool,
    drawer_is_open: bool,
    drawer_is_focused: bool,
    language: Language,
    kind: NotificationEventKind,
    title: &str,
    body: &str,
    session_id: Option<&str>,
) -> AppResult<bool> {
    if !enabled || (drawer_is_open && drawer_is_focused) {
        return Ok(false);
    }

    let prefix = match (language, kind) {
        (Language::En, NotificationEventKind::TaskCompleted) => "Completed",
        (Language::En, NotificationEventKind::TaskFailed) => "Attention",
        (Language::En, NotificationEventKind::PermissionRequested) => "Approval required",
        (Language::It, NotificationEventKind::TaskCompleted) => "Completato",
        (Language::It, NotificationEventKind::TaskFailed) => "Attenzione",
        (Language::It, NotificationEventKind::PermissionRequested) => "Richiesta conferma",
    };

    backend.notify(&format!("roomie · {prefix}: {title}"), body, session_id)?;
    Ok(true)
}
