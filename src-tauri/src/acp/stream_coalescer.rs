//! Coalescing lato Rust dei delta di streaming ACP (`SessionTextDelta` / `SessionThoughtDelta`)
//! sul confine IPC verso la WebView per evitare flood di `app.emit` sul main thread GTK.

use std::sync::{Arc, Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use crate::acp::types::AcpStreamEvent;

pub const DEFAULT_FLUSH_INTERVAL: Duration = Duration::from_millis(32);
pub const MAX_BUFFERED_BYTES: usize = 16 * 1024;

type EmitFn = Arc<dyn Fn(AcpStreamEvent) + Send + Sync>;

#[derive(Debug)]
enum PendingDelta {
    Text { session_id: String, buf: String },
    Thought { session_id: String, buf: String },
}

impl PendingDelta {
    fn into_event(self) -> AcpStreamEvent {
        match self {
            Self::Text { session_id, buf } => AcpStreamEvent::SessionTextDelta {
                session_id,
                delta: buf,
            },
            Self::Thought { session_id, buf } => AcpStreamEvent::SessionThoughtDelta {
                session_id,
                delta: buf,
            },
        }
    }
}

struct CoalescerState {
    pending: Option<(PendingDelta, Instant)>,
    closed: bool,
}

/// Accorpa delta consecutivi della stessa sessione e tipo prima di emetterli alla UI,
/// eseguendo un flush sincrono immediato prima di qualsiasi evento strutturale non-delta.
pub struct StreamEventCoalescer {
    emitter: EmitFn,
    shared: Arc<(Mutex<CoalescerState>, Condvar)>,
    max_bytes: usize,
    flusher: Option<JoinHandle<()>>,
}

impl StreamEventCoalescer {
    pub fn new(emitter: EmitFn) -> Self {
        Self::with_config(emitter, DEFAULT_FLUSH_INTERVAL, MAX_BUFFERED_BYTES)
    }

    pub fn with_config(emitter: EmitFn, flush_interval: Duration, max_bytes: usize) -> Self {
        let shared = Arc::new((
            Mutex::new(CoalescerState {
                pending: None,
                closed: false,
            }),
            Condvar::new(),
        ));
        let thread_shared = Arc::clone(&shared);
        let thread_emitter = Arc::clone(&emitter);
        let handle = thread::Builder::new()
            .name("roomie-stream-coalescer".into())
            .spawn(move || {
                let (lock, cvar) = &*thread_shared;
                loop {
                    let to_emit = {
                        let Ok(mut guard) = lock.lock() else {
                            break;
                        };
                        loop {
                            if let Some((_, first_at)) = guard.pending.as_ref() {
                                let deadline = *first_at + flush_interval;
                                let now = Instant::now();
                                if guard.closed || now >= deadline {
                                    break guard.pending.take().map(|(d, _)| d);
                                }
                                let remaining = deadline.saturating_duration_since(now);
                                guard = match cvar.wait_timeout(guard, remaining) {
                                    Ok((g, _)) => g,
                                    Err(_) => return,
                                };
                            } else if guard.closed {
                                return;
                            } else {
                                guard = match cvar.wait(guard) {
                                    Ok(g) => g,
                                    Err(_) => return,
                                };
                            }
                        }
                    };
                    if let Some(delta) = to_emit {
                        (thread_emitter)(delta.into_event());
                    }
                }
            })
            .ok();

        Self {
            emitter,
            shared,
            max_bytes: max_bytes.max(1),
            flusher: handle,
        }
    }

    pub fn push(&self, event: AcpStreamEvent) {
        match event {
            AcpStreamEvent::SessionTextDelta { session_id, delta } => {
                if delta.is_empty() {
                    return;
                }
                self.push_delta(true, session_id, delta);
            }
            AcpStreamEvent::SessionThoughtDelta { session_id, delta } => {
                if delta.is_empty() {
                    return;
                }
                self.push_delta(false, session_id, delta);
            }
            other => {
                let prev = self.take_pending();
                if let Some(delta) = prev {
                    (self.emitter)(delta.into_event());
                }
                (self.emitter)(other);
            }
        }
    }

    pub fn flush(&self) {
        if let Some(delta) = self.take_pending() {
            (self.emitter)(delta.into_event());
        }
    }

    fn take_pending(&self) -> Option<PendingDelta> {
        let (lock, _) = &*self.shared;
        lock.lock()
            .ok()
            .and_then(|mut guard| guard.pending.take().map(|(d, _)| d))
    }

    fn push_delta(&self, is_text: bool, session_id: String, delta: String) {
        let (lock, cvar) = &*self.shared;
        let mut flush_prev: Option<PendingDelta> = None;
        let mut flush_new: Option<PendingDelta> = None;

        {
            let Ok(mut guard) = lock.lock() else {
                let pending = if is_text {
                    PendingDelta::Text {
                        session_id,
                        buf: delta,
                    }
                } else {
                    PendingDelta::Thought {
                        session_id,
                        buf: delta,
                    }
                };
                (self.emitter)(pending.into_event());
                return;
            };

            let same_bucket = match (&mut guard.pending, is_text) {
                (Some((PendingDelta::Text { session_id: sid, buf }, _)), true)
                    if sid == &session_id =>
                {
                    buf.push_str(&delta);
                    if buf.len() >= self.max_bytes {
                        flush_new = guard.pending.take().map(|(d, _)| d);
                    }
                    true
                }
                (Some((PendingDelta::Thought { session_id: sid, buf }, _)), false)
                    if sid == &session_id =>
                {
                    buf.push_str(&delta);
                    if buf.len() >= self.max_bytes {
                        flush_new = guard.pending.take().map(|(d, _)| d);
                    }
                    true
                }
                _ => false,
            };

            if !same_bucket {
                flush_prev = guard.pending.take().map(|(d, _)| d);
                let incoming = if is_text {
                    PendingDelta::Text {
                        session_id,
                        buf: delta,
                    }
                } else {
                    PendingDelta::Thought {
                        session_id,
                        buf: delta,
                    }
                };
                let incoming_len = match &incoming {
                    PendingDelta::Text { buf, .. } | PendingDelta::Thought { buf, .. } => buf.len(),
                };
                if incoming_len >= self.max_bytes {
                    flush_new = Some(incoming);
                } else {
                    guard.pending = Some((incoming, Instant::now()));
                    cvar.notify_one();
                }
            }
        }

        if let Some(prev) = flush_prev {
            (self.emitter)(prev.into_event());
        }
        if let Some(cur) = flush_new {
            (self.emitter)(cur.into_event());
        }
    }
}

impl Drop for StreamEventCoalescer {
    fn drop(&mut self) {
        let (lock, cvar) = &*self.shared;
        let remaining = if let Ok(mut guard) = lock.lock() {
            guard.closed = true;
            cvar.notify_all();
            guard.pending.take().map(|(d, _)| d)
        } else {
            None
        };
        if let Some(delta) = remaining {
            (self.emitter)(delta.into_event());
        }
        if let Some(handle) = self.flusher.take() {
            let _ = handle.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::acp::types::{ToolCallRecord, ToolCallStatus};

    fn collect_events() -> (Arc<Mutex<Vec<AcpStreamEvent>>>, EmitFn) {
        let out = Arc::new(Mutex::new(Vec::new()));
        let out_ref = Arc::clone(&out);
        let emit: EmitFn = Arc::new(move |ev| {
            if let Ok(mut guard) = out_ref.lock() {
                guard.push(ev);
            }
        });
        (out, emit)
    }

    #[test]
    fn coalesces_consecutive_text_deltas_for_same_session() {
        let (out, emit) = collect_events();
        let coalescer =
            StreamEventCoalescer::with_config(emit, Duration::from_millis(80), MAX_BUFFERED_BYTES);

        coalescer.push(AcpStreamEvent::SessionTextDelta {
            session_id: "s1".into(),
            delta: "Ciao ".into(),
        });
        coalescer.push(AcpStreamEvent::SessionTextDelta {
            session_id: "s1".into(),
            delta: "mondo".into(),
        });
        coalescer.push(AcpStreamEvent::SessionTextDelta {
            session_id: "s1".into(),
            delta: "!".into(),
        });
        coalescer.flush();

        let events = out.lock().expect("lock").clone();
        assert_eq!(events.len(), 1);
        match &events[0] {
            AcpStreamEvent::SessionTextDelta { session_id, delta } => {
                assert_eq!(session_id, "s1");
                assert_eq!(delta, "Ciao mondo!");
            }
            other => panic!("unexpected event: {other:?}"),
        }
    }

    #[test]
    fn flushes_pending_delta_before_non_delta_event_preserving_order() {
        let (out, emit) = collect_events();
        let coalescer =
            StreamEventCoalescer::with_config(emit, Duration::from_secs(5), MAX_BUFFERED_BYTES);

        coalescer.push(AcpStreamEvent::SessionTextDelta {
            session_id: "s1".into(),
            delta: "Before ".into(),
        });
        coalescer.push(AcpStreamEvent::SessionTextDelta {
            session_id: "s1".into(),
            delta: "tool".into(),
        });
        coalescer.push(AcpStreamEvent::ToolCallUpdate {
            session_id: "s1".into(),
            tool_call: ToolCallRecord {
                tool_call_id: "t1".into(),
                title: "ls".into(),
                kind: "execute".into(),
                status: ToolCallStatus::InProgress,
                command: None,
                output: None,
                diff: None,
            },
        });
        coalescer.push(AcpStreamEvent::SessionTextDelta {
            session_id: "s1".into(),
            delta: "After".into(),
        });
        coalescer.push(AcpStreamEvent::PromptCompleted {
            session_id: "s1".into(),
            stop_reason: "end_turn".into(),
            usage: None,
        });

        let events = out.lock().expect("lock").clone();
        assert_eq!(events.len(), 4);
        assert!(matches!(
            &events[0],
            AcpStreamEvent::SessionTextDelta { delta, .. } if delta == "Before tool"
        ));
        assert!(matches!(&events[1], AcpStreamEvent::ToolCallUpdate { .. }));
        assert!(matches!(
            &events[2],
            AcpStreamEvent::SessionTextDelta { delta, .. } if delta == "After"
        ));
        assert!(matches!(&events[3], AcpStreamEvent::PromptCompleted { .. }));
    }

    #[test]
    fn flushes_on_kind_or_session_switch() {
        let (out, emit) = collect_events();
        let coalescer =
            StreamEventCoalescer::with_config(emit, Duration::from_secs(5), MAX_BUFFERED_BYTES);

        coalescer.push(AcpStreamEvent::SessionThoughtDelta {
            session_id: "s1".into(),
            delta: "Think".into(),
        });
        coalescer.push(AcpStreamEvent::SessionTextDelta {
            session_id: "s1".into(),
            delta: "Say".into(),
        });
        coalescer.push(AcpStreamEvent::SessionTextDelta {
            session_id: "s2".into(),
            delta: "Other".into(),
        });
        drop(coalescer);

        let events = out.lock().expect("lock").clone();
        assert_eq!(events.len(), 3);
        assert!(matches!(
            &events[0],
            AcpStreamEvent::SessionThoughtDelta { session_id, delta } if session_id == "s1" && delta == "Think"
        ));
        assert!(matches!(
            &events[1],
            AcpStreamEvent::SessionTextDelta { session_id, delta } if session_id == "s1" && delta == "Say"
        ));
        assert!(matches!(
            &events[2],
            AcpStreamEvent::SessionTextDelta { session_id, delta } if session_id == "s2" && delta == "Other"
        ));
    }

    #[test]
    fn flushes_immediately_when_max_bytes_exceeded() {
        let (out, emit) = collect_events();
        let coalescer = StreamEventCoalescer::with_config(emit, Duration::from_secs(5), 6);

        coalescer.push(AcpStreamEvent::SessionTextDelta {
            session_id: "s1".into(),
            delta: "abc".into(),
        });
        assert_eq!(out.lock().expect("lock").len(), 0);

        coalescer.push(AcpStreamEvent::SessionTextDelta {
            session_id: "s1".into(),
            delta: "def".into(),
        });
        let events = out.lock().expect("lock").clone();
        assert_eq!(events.len(), 1);
        assert!(matches!(
            &events[0],
            AcpStreamEvent::SessionTextDelta { delta, .. } if delta == "abcdef"
        ));
    }
}
