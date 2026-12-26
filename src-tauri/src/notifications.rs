//! Notifiche native OS emesse solo quando il drawer è collassato o non ha il focus.

use crate::drawer::Language;
use crate::error::AppResult;
use crate::platform::{NotificationBackend, NotificationClickCallback};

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
    maybe_notify_with_action(
        backend,
        enabled,
        drawer_is_open,
        drawer_is_focused,
        language,
        kind,
        title,
        body,
        session_id,
        None,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn maybe_notify_with_action(
    backend: &dyn NotificationBackend,
    enabled: bool,
    drawer_is_open: bool,
    drawer_is_focused: bool,
    language: Language,
    kind: NotificationEventKind,
    title: &str,
    body: &str,
    session_id: Option<&str>,
    on_click: Option<NotificationClickCallback>,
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

    backend.notify_with_action(
        &format!("roomie · {prefix}: {title}"),
        body,
        session_id,
        on_click,
    )?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    #[derive(Default)]
    struct RecordingBackend {
        calls: Mutex<Vec<(String, Option<String>)>>,
    }

    impl NotificationBackend for RecordingBackend {
        fn notify(&self, title: &str, _body: &str, session_id: Option<&str>) -> AppResult<()> {
            self.calls
                .lock()
                .expect("lock")
                .push((title.to_string(), session_id.map(str::to_string)));
            Ok(())
        }

        fn notify_with_action(
            &self,
            title: &str,
            _body: &str,
            session_id: Option<&str>,
            on_click: Option<NotificationClickCallback>,
        ) -> AppResult<()> {
            self.calls
                .lock()
                .expect("lock")
                .push((title.to_string(), session_id.map(str::to_string)));
            if let (Some(sid), Some(cb)) = (session_id, on_click) {
                (cb)(sid.to_string());
            }
            Ok(())
        }
    }

    #[test]
    fn suppresses_when_open_and_focused_and_forwards_click_otherwise() {
        let backend = RecordingBackend::default();
        let clicked = Arc::new(Mutex::new(None::<String>));
        let clicked_cb = Arc::clone(&clicked);

        let sent_suppressed = maybe_notify_with_action(
            &backend,
            true,
            true,
            true,
            Language::En,
            NotificationEventKind::TaskCompleted,
            "Done",
            "Body",
            Some("chat-1"),
            Some(Arc::new(move |id| {
                *clicked_cb.lock().expect("lock") = Some(id);
            })),
        )
        .expect("ok");
        assert!(!sent_suppressed);
        assert!(clicked.lock().expect("lock").is_none());

        let clicked_cb2 = Arc::clone(&clicked);
        let sent = maybe_notify_with_action(
            &backend,
            true,
            false,
            false,
            Language::En,
            NotificationEventKind::PermissionRequested,
            "Approve",
            "Body",
            Some("chat-42"),
            Some(Arc::new(move |id| {
                *clicked_cb2.lock().expect("lock") = Some(id);
            })),
        )
        .expect("ok");
        assert!(sent);
        assert_eq!(clicked.lock().expect("lock").as_deref(), Some("chat-42"));
    }

    #[test]
    fn formats_task_failed_in_en_and_it_and_suppresses_when_focused() {
        let backend = RecordingBackend::default();
        let suppressed = maybe_notify_with_action(
            &backend,
            true,
            true,
            true,
            Language::En,
            NotificationEventKind::TaskFailed,
            "Response failed",
            "Session s-1 failed.",
            Some("chat-1"),
            None,
        )
        .expect("ok");
        assert!(!suppressed);

        let sent_en = maybe_notify_with_action(
            &backend,
            true,
            false,
            false,
            Language::En,
            NotificationEventKind::TaskFailed,
            "Response failed",
            "Session s-1 failed.",
            Some("chat-1"),
            None,
        )
        .expect("ok");
        assert!(sent_en);

        let sent_it = maybe_notify_with_action(
            &backend,
            true,
            true,
            false,
            Language::It,
            NotificationEventKind::TaskFailed,
            "Risposta non riuscita",
            "Sessione s-1 fallita.",
            Some("chat-1"),
            None,
        )
        .expect("ok");
        assert!(sent_it);

        let calls = backend.calls.lock().expect("lock");
        assert_eq!(calls.len(), 2);
        assert_eq!(calls[0].0, "roomie · Attention: Response failed");
        assert_eq!(calls[1].0, "roomie · Attenzione: Risposta non riuscita");
    }
}
