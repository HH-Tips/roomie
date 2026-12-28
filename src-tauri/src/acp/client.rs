//! Client ACP v1 (JSON-RPC 2.0 su stdio) full-duplex con streaming eventi,
//! gestione richieste agente (`session/request_permission`, `fs/*`) e chiusura pulita.

use std::collections::{HashMap, HashSet, VecDeque};
use std::ffi::OsString;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::acp::adapters::{resolve_binary, SpawnSpec};
use crate::acp::types::{
    AcpStreamEvent, AdapterConnectionState, AgentCapabilities, AuthMethod, AvailableCommand,
    ConfigOption, ConfigOptionChoice, ContentBlock, DiffBlock, PermissionDecision,
    PermissionRequestEvent, ToolCallRecord, ToolCallStatus, TurnUsage, ACP_PROTOCOL_VERSION,
};
use crate::drawer::PermissionProfile;
use crate::error::{AppError, AppResult};

pub type EventSink = Arc<dyn Fn(AcpStreamEvent) + Send + Sync>;
pub type PermissionProfileProvider = Arc<dyn Fn() -> PermissionProfile + Send + Sync>;

pub type PermissionRuleLookupFn =
    Arc<dyn Fn(&str, &str) -> Option<PermissionDecision> + Send + Sync>;
pub type PermissionRuleSaveFn =
    Arc<dyn Fn(&str, &str, PermissionDecision) + Send + Sync>;
pub type WriteRulesListFn =
    Arc<dyn Fn(&str) -> Vec<(PathBuf, PermissionDecision)> + Send + Sync>;

/// Hook opzionali per persistere e consultare le regole permessi (`Consenti sempre` / `Nega sempre`).
#[derive(Clone)]
pub struct PermissionRuleHooks {
    pub lookup_rule: PermissionRuleLookupFn,
    pub save_rule: PermissionRuleSaveFn,
    pub list_write_rules: WriteRulesListFn,
}

impl Default for PermissionRuleHooks {
    fn default() -> Self {
        Self {
            lookup_rule: Arc::new(|_, _| None),
            save_rule: Arc::new(|_, _, _| {}),
            list_write_rules: Arc::new(|_| Vec::new()),
        }
    }
}

pub fn parse_turn_usage(res: &Value) -> Option<TurnUsage> {
    let usage_val = res
        .get("usage")
        .or_else(|| res.get("meta").and_then(|m| m.get("usage")))
        .or_else(|| res.get("_meta").and_then(|m| m.get("usage")))?;
    let get_u64 = |keys: &[&str]| -> Option<u64> {
        for key in keys {
            if let Some(v) = usage_val.get(*key).and_then(Value::as_u64) {
                return Some(v);
            }
        }
        None
    };
    let input_tokens = get_u64(&["inputTokens", "input_tokens", "promptTokens", "prompt_tokens"]);
    let output_tokens = get_u64(&[
        "outputTokens",
        "output_tokens",
        "completionTokens",
        "completion_tokens",
    ]);
    let total_tokens = get_u64(&["totalTokens", "total_tokens"]).or_else(|| {
        match (input_tokens, output_tokens) {
            (Some(i), Some(o)) => Some(i.saturating_add(o)),
            _ => None,
        }
    });
    let context_used = get_u64(&["contextUsed", "context_used", "used"]);
    let context_limit = get_u64(&["contextLimit", "context_limit", "size", "maxTokens"]);
    if input_tokens.is_none()
        && output_tokens.is_none()
        && total_tokens.is_none()
        && context_used.is_none()
        && context_limit.is_none()
    {
        return None;
    }
    Some(TurnUsage {
        input_tokens,
        output_tokens,
        total_tokens,
        context_used,
        context_limit,
    })
}
type PendingRpcSender = mpsc::Sender<Result<Value, (i64, String)>>;
type PendingRequestMap = Arc<Mutex<HashMap<u64, PendingRpcSender>>>;

#[derive(Debug, Serialize)]
struct JsonRpcRequest<'a> {
    jsonrpc: &'static str,
    id: u64,
    method: &'a str,
    params: Value,
}

#[derive(Debug, Deserialize)]
struct JsonRpcResponse {
    #[allow(dead_code)]
    pub id: Option<u64>,
    pub result: Option<Value>,
    pub error: Option<JsonRpcError>,
}

#[derive(Debug, Deserialize)]
struct JsonRpcError {
    pub code: i64,
    pub message: String,
}

#[derive(Debug, Clone)]
struct PermissionOptionInfo {
    option_id: String,
    kind: String,
}

#[derive(Debug, Clone)]
enum PendingPermissionKind {
    Standard {
        options: Vec<PermissionOptionInfo>,
        tool_kind: String,
    },
    FsWriteTextFile {
        path: String,
        content: String,
        allowlist_dir: Option<PathBuf>,
    },
}

#[derive(Debug, Clone)]
struct PendingPermission {
    rpc_id: Value,
    session_id: String,
    kind: PendingPermissionKind,
}

/// Verifica se `target` è contenuto dentro `cwd` risolvendo i link simbolici sugli
/// antenati esistenti ed evitando traversal `..` su segmenti non ancora creati.
pub fn is_path_within_cwd(target: &Path, cwd: &Path) -> bool {
    if !target.is_absolute() {
        return false;
    }
    let Ok(canonical_cwd) = cwd.canonicalize() else {
        return false;
    };

    if fs::symlink_metadata(target).is_ok() {
        return target
            .canonicalize()
            .map(|c| c.starts_with(&canonical_cwd))
            .unwrap_or(false);
    }

    let mut suffix: Vec<OsString> = Vec::new();
    let mut curr = target;
    while fs::symlink_metadata(curr).is_err() {
        let Some(last) = curr.components().next_back() else {
            return false;
        };
        match last {
            Component::Normal(name) => suffix.push(name.to_os_string()),
            Component::CurDir => {}
            Component::ParentDir => return false,
            Component::RootDir | Component::Prefix(_) => return false,
        }
        let Some(parent) = curr.parent() else {
            return false;
        };
        if parent == curr {
            return false;
        }
        curr = parent;
    }

    let Ok(mut resolved) = curr.canonicalize() else {
        return false;
    };
    for part in suffix.into_iter().rev() {
        resolved.push(part);
    }
    resolved.starts_with(&canonical_cwd)
}

/// Restituisce l'antenato directory esistente più profondo di `target` (canonicalizzato),
/// evitando di mettere in allowlist la root del filesystem.
fn resolve_existing_ancestor_dir(target: &Path) -> Option<PathBuf> {
    let mut curr = target.parent()?;
    while !curr.as_os_str().is_empty() && fs::symlink_metadata(curr).is_err() {
        let parent = curr.parent()?;
        if parent == curr {
            return None;
        }
        curr = parent;
    }
    let canonical = curr.canonicalize().ok()?;
    if !canonical.is_dir() || canonical.parent().is_none() {
        return None;
    }
    // Non consentire mai l'allowlist automatica dell'intera home directory dell'utente.
    if let Some(home_raw) = std::env::var_os(crate::platform::home_env_var()) {
        if let Ok(canonical_home) = Path::new(&home_raw).canonicalize() {
            if canonical == canonical_home {
                return None;
            }
        }
    }
    Some(canonical)
}

/// Risposta alla policy permessi lato client (protocollo cooperativo, non sandbox OS).
pub fn evaluate_permission_policy(
    profile: PermissionProfile,
    kind: &str,
) -> Option<PermissionDecision> {
    match profile {
        PermissionProfile::Ask => None,
        PermissionProfile::AutoEdit => match kind {
            "edit" | "write" | "read" | "search" => Some(PermissionDecision::AllowOnce),
            _ => None,
        },
        PermissionProfile::FullAuto => Some(PermissionDecision::AllowOnce),
    }
}

fn default_event_sink() -> EventSink {
    Arc::new(|_| {})
}

fn default_permission_provider() -> PermissionProfileProvider {
    Arc::new(|| PermissionProfile::Ask)
}

/// Supervisione full-duplex di un singolo subprocess ACP v1 su stdio.
/// Ogni harness vive isolato: un crash non impatta la UI né gli altri adapter.
pub struct AcpSubprocessClient {
    harness_id: String,
    next_id: AtomicU64,
    next_perm_id: Arc<AtomicU64>,
    child: Mutex<Option<Child>>,
    stdin: Arc<Mutex<Option<ChildStdin>>>,
    pending_requests: PendingRequestMap,
    pending_permissions: Arc<Mutex<HashMap<String, PendingPermission>>>,
    session_cwds: Arc<Mutex<HashMap<String, PathBuf>>>,
    fallback_cwd: Arc<Mutex<Option<PathBuf>>>,
    allowed_write_dirs: Arc<Mutex<HashSet<PathBuf>>>,
    active_collectors: Arc<Mutex<HashMap<String, String>>>,
    loading_sessions: Arc<Mutex<HashSet<String>>>,
    stderr_tail: Arc<Mutex<VecDeque<String>>>,
    pub state: Arc<Mutex<AdapterConnectionState>>,
    pub capabilities: Arc<Mutex<AgentCapabilities>>,
    event_sink: EventSink,
    permission_profile_provider: PermissionProfileProvider,
    permission_rule_hooks: PermissionRuleHooks,
}

impl AcpSubprocessClient {
    pub fn new(harness_id: impl Into<String>) -> Self {
        Self::with_hooks(
            harness_id,
            default_event_sink(),
            default_permission_provider(),
        )
    }

    pub fn with_hooks(
        harness_id: impl Into<String>,
        event_sink: EventSink,
        permission_profile_provider: PermissionProfileProvider,
    ) -> Self {
        Self::with_hooks_and_rules(
            harness_id,
            event_sink,
            permission_profile_provider,
            PermissionRuleHooks::default(),
        )
    }

    pub fn with_hooks_and_rules(
        harness_id: impl Into<String>,
        event_sink: EventSink,
        permission_profile_provider: PermissionProfileProvider,
        permission_rule_hooks: PermissionRuleHooks,
    ) -> Self {
        Self {
            harness_id: harness_id.into(),
            next_id: AtomicU64::new(1),
            next_perm_id: Arc::new(AtomicU64::new(1)),
            child: Mutex::new(None),
            stdin: Arc::new(Mutex::new(None)),
            pending_requests: Arc::new(Mutex::new(HashMap::new())),
            pending_permissions: Arc::new(Mutex::new(HashMap::new())),
            session_cwds: Arc::new(Mutex::new(HashMap::new())),
            fallback_cwd: Arc::new(Mutex::new(None)),
            allowed_write_dirs: Arc::new(Mutex::new(HashSet::new())),
            active_collectors: Arc::new(Mutex::new(HashMap::new())),
            loading_sessions: Arc::new(Mutex::new(HashSet::new())),
            stderr_tail: Arc::new(Mutex::new(VecDeque::with_capacity(32))),
            state: Arc::new(Mutex::new(AdapterConnectionState::Stopped)),
            capabilities: Arc::new(Mutex::new(AgentCapabilities::default())),
            event_sink,
            permission_profile_provider,
            permission_rule_hooks,
        }
    }

    pub fn revoke_allowed_write_dir(&self, dir: &Path) {
        if let Ok(mut allowed) = self.allowed_write_dirs.lock() {
            allowed.remove(dir);
        }
    }

    pub fn has_pending_permissions(&self) -> bool {
        self.pending_permissions
            .lock()
            .map(|p| !p.is_empty())
            .unwrap_or(false)
    }

    pub fn has_pending_permission(&self, request_id: &str) -> bool {
        self.pending_permissions
            .lock()
            .map(|p| p.contains_key(request_id))
            .unwrap_or(false)
    }

    pub fn clear_allowed_write_dirs(&self) {
        if let Ok(mut allowed) = self.allowed_write_dirs.lock() {
            allowed.clear();
        }
    }

    pub fn is_alive(&self) -> bool {
        let state_ok = self
            .state
            .lock()
            .map(|s| *s == AdapterConnectionState::Connected)
            .unwrap_or(false);
        if !state_ok {
            return false;
        }
        let mut child_guard = match self.child.lock() {
            Ok(g) => g,
            Err(_) => return false,
        };
        match child_guard.as_mut() {
            Some(child) => matches!(child.try_wait(), Ok(None)),
            None => false,
        }
    }

    pub fn spawn_and_initialize(&self, spec: &SpawnSpec) -> AppResult<AgentCapabilities> {
        let resolved_program = resolve_binary(&spec.command)
            .unwrap_or_else(|| Path::new(&spec.command).to_path_buf());

        let mut cmd = Command::new(&resolved_program);
        crate::platform::hide_console_window(&mut cmd);
        cmd.args(&spec.args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        if let Some(ref cwd) = spec.cwd {
            cmd.current_dir(cwd);
            let canonical = Path::new(cwd)
                .canonicalize()
                .unwrap_or_else(|_| PathBuf::from(cwd));
            if let Ok(mut guard) = self.fallback_cwd.lock() {
                *guard = Some(canonical);
            }
        }

        // Inietta variabili d'ambiente effimere (es. OPENCODE_DB, OPENCODE_CONFIG_CONTENT, API key).
        for (k, v) in &spec.env {
            cmd.env(k, v);
        }

        let mut child = cmd.spawn().map_err(|e| {
            self.update_state(
                AdapterConnectionState::Error,
                Some(format!("impossibile avviare '{}': {e}", spec.command)),
            );
            AppError::Acp(format!(
                "impossibile avviare '{}' per {}: {e}",
                spec.command, self.harness_id
            ))
        })?;

        let stdin = child.stdin.take().ok_or_else(|| {
            AppError::Acp(format!("stdin non disponibile per {}", self.harness_id))
        })?;
        let stdout = child.stdout.take().ok_or_else(|| {
            AppError::Acp(format!("stdout non disponibile per {}", self.harness_id))
        })?;
        let stderr = child.stderr.take();

        *self
            .child
            .lock()
            .map_err(|_| AppError::State("mutex child ACP corrotto".into()))? = Some(child);
        *self
            .stdin
            .lock()
            .map_err(|_| AppError::State("mutex stdin ACP corrotto".into()))? = Some(stdin);

        self.update_state(AdapterConnectionState::Starting, None);

        if let Some(stderr_pipe) = stderr {
            let tail = Arc::clone(&self.stderr_tail);
            thread::spawn(move || {
                let mut reader = BufReader::new(stderr_pipe);
                while let Some(line) = read_bounded_stdio_line(&mut reader, 64 * 1024) {
                    let trimmed = line.trim().to_string();
                    if trimmed.is_empty() {
                        continue;
                    }
                    if let Ok(mut guard) = tail.lock() {
                        if guard.len() >= 30 {
                            guard.pop_front();
                        }
                        guard.push_back(trimmed);
                    }
                }
            });
        }

        self.spawn_stdout_reader(stdout);

        let result = self.send_request(
            "initialize",
            json!({
                "protocolVersion": ACP_PROTOCOL_VERSION,
                "clientCapabilities": {
                    "fs": { "readTextFile": true, "writeTextFile": true },
                    "terminal": false
                },
                "clientInfo": {
                    "name": "roomie",
                    "version": env!("CARGO_PKG_VERSION")
                }
            }),
        )?;

        let caps = parse_capabilities(&result);
        *self
            .capabilities
            .lock()
            .map_err(|_| AppError::State("mutex capabilities ACP corrotto".into()))? = caps.clone();

        self.update_state(AdapterConnectionState::Connected, None);
        Ok(caps)
    }

    fn spawn_stdout_reader(&self, stdout: std::process::ChildStdout) {
        let harness_id = self.harness_id.clone();
        let next_perm_id = Arc::clone(&self.next_perm_id);
        let stdin = Arc::clone(&self.stdin);
        let pending_requests = Arc::clone(&self.pending_requests);
        let pending_permissions = Arc::clone(&self.pending_permissions);
        let session_cwds = Arc::clone(&self.session_cwds);
        let fallback_cwd = Arc::clone(&self.fallback_cwd);
        let allowed_write_dirs = Arc::clone(&self.allowed_write_dirs);
        let active_collectors = Arc::clone(&self.active_collectors);
        let loading_sessions = Arc::clone(&self.loading_sessions);
        let stderr_tail = Arc::clone(&self.stderr_tail);
        let state = Arc::clone(&self.state);
        let event_sink = Arc::clone(&self.event_sink);
        let perm_provider = Arc::clone(&self.permission_profile_provider);
        let rule_hooks_reader = self.permission_rule_hooks.clone();
        let harness_for_reader = self.harness_id.clone();

        thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            while let Some(raw) = read_bounded_stdio_line(&mut reader, 64 * 1024 * 1024) {
                let trimmed = raw.trim();
                if trimmed.is_empty() {
                    continue;
                }

                let Ok(msg) = serde_json::from_str::<Value>(trimmed) else {
                    continue;
                };

                if let Some(method) = msg.get("method").and_then(Value::as_str) {
                    let rpc_id = msg.get("id").filter(|v| !v.is_null()).cloned();
                    if let Some(id_val) = rpc_id {
                        handle_agent_request(
                            method,
                            id_val,
                            msg.get("params").cloned().unwrap_or(Value::Null),
                            &stdin,
                            &pending_permissions,
                            &next_perm_id,
                            &session_cwds,
                            &fallback_cwd,
                            &allowed_write_dirs,
                            &event_sink,
                            &perm_provider,
                            &rule_hooks_reader,
                            &harness_for_reader,
                        );
                    } else {
                        handle_notification(
                            method,
                            msg.get("params").unwrap_or(&Value::Null),
                            &event_sink,
                            &active_collectors,
                            &loading_sessions,
                        );
                    }
                    continue;
                }

                if let Some(id) = msg.get("id").and_then(Value::as_u64) {
                    let tx = pending_requests
                        .lock()
                        .ok()
                        .and_then(|mut map| map.remove(&id));
                    if let Some(sender) = tx {
                        if let Ok(resp) = serde_json::from_value::<JsonRpcResponse>(msg) {
                            if let Some(err) = resp.error {
                                let _ = sender.send(Err((err.code, err.message)));
                            } else {
                                let _ = sender.send(Ok(resp.result.unwrap_or(Value::Null)));
                            }
                        } else {
                            let _ = sender.send(Err((
                                -32603,
                                format!("risposta JSON-RPC non valida da '{harness_id}'"),
                            )));
                        }
                    }
                }
            }

            // Stream stdout chiuso: fallisci tutte le richieste pendenti con dettaglio stderr se disponibile.
            let stderr_note = stderr_tail
                .lock()
                .ok()
                .and_then(|tail| tail.back().cloned())
                .unwrap_or_default();
            let eof_msg = if stderr_note.is_empty() {
                format!("adapter '{harness_id}' terminato (EOF)")
            } else {
                format!("adapter '{harness_id}' terminato: {stderr_note}")
            };

            if let Ok(mut pending) = pending_requests.lock() {
                for (_, tx) in pending.drain() {
                    let _ = tx.send(Err((-32001, eof_msg.clone())));
                }
            }
            if let Ok(mut perms) = pending_permissions.lock() {
                perms.clear();
            }
            if let Ok(mut cwds) = session_cwds.lock() {
                cwds.clear();
            }
            if let Ok(mut allowed) = allowed_write_dirs.lock() {
                allowed.clear();
            }
            if let Ok(mut stdin_guard) = stdin.lock() {
                stdin_guard.take();
            }

            let should_emit = if let Ok(mut s) = state.lock() {
                if *s != AdapterConnectionState::Stopped {
                    *s = AdapterConnectionState::Disconnected;
                    true
                } else {
                    false
                }
            } else {
                false
            };

            if should_emit {
                (event_sink)(AcpStreamEvent::AdapterStateChanged {
                    harness_id,
                    state: AdapterConnectionState::Disconnected,
                    message: if stderr_note.is_empty() {
                        None
                    } else {
                        Some(stderr_note)
                    },
                });
            }
        });
    }

    pub fn send_request(&self, method: &str, params: Value) -> AppResult<Value> {
        self.send_request_with_timeout(method, params, Some(Duration::from_secs(30)))
    }

    pub fn send_request_with_timeout(
        &self,
        method: &str,
        params: Value,
        timeout: Option<Duration>,
    ) -> AppResult<Value> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        {
            let mut pending = self
                .pending_requests
                .lock()
                .map_err(|_| AppError::State("mutex pending_requests corrotto".into()))?;
            pending.insert(id, tx);
        }

        let payload = JsonRpcRequest {
            jsonrpc: "2.0",
            id,
            method,
            params,
        };
        let encoded = serde_json::to_string(&payload)
            .map_err(|e| AppError::Acp(format!("serializzazione richiesta ACP fallita: {e}")))?;

        if let Err(err) = write_json_line_arc(&self.stdin, &self.harness_id, &encoded) {
            if let Ok(mut pending) = self.pending_requests.lock() {
                pending.remove(&id);
            }
            return Err(err);
        }

        let response = match timeout {
            Some(dur) => match rx.recv_timeout(dur) {
                Ok(res) => res,
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if let Ok(mut pending) = self.pending_requests.lock() {
                        pending.remove(&id);
                    }
                    return Err(AppError::Acp(format!(
                        "timeout dopo {}s durante '{method}' su '{}'",
                        dur.as_secs(),
                        self.harness_id
                    )));
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    return Err(AppError::Acp(format!(
                        "connessione interrotta durante '{method}' su '{}'",
                        self.harness_id
                    )));
                }
            },
            None => match rx.recv() {
                Ok(res) => res,
                Err(_) => {
                    return Err(AppError::Acp(format!(
                        "connessione interrotta durante '{method}' su '{}'",
                        self.harness_id
                    )));
                }
            },
        };

        match response {
            Ok(value) => Ok(value),
            Err((code, message)) => {
                if is_auth_required_error(code, &message) {
                    self.update_state(AdapterConnectionState::AuthRequired, Some(message.clone()));
                }
                Err(AppError::Acp(format!("errore ACP ({code}): {message}")))
            }
        }
    }

    pub fn send_notification(&self, method: &str, params: Value) -> AppResult<()> {
        let payload = json!({
            "jsonrpc": "2.0",
            "method": method,
            "params": params
        });
        let encoded = serde_json::to_string(&payload)
            .map_err(|e| AppError::Acp(format!("serializzazione notifica ACP fallita: {e}")))?;
        write_json_line_arc(&self.stdin, &self.harness_id, &encoded)
    }

    /// Crea una nuova sessione ACP v1 (`session/new`) sulla `cwd` assoluta.
    pub fn new_session(&self, cwd: &str) -> AppResult<Value> {
        self.new_session_with_mcp(cwd, &[])
    }

    fn record_session_cwd(&self, session_id: &str, cwd: &str) {
        let path = Path::new(cwd);
        let canonical = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
        if let Ok(mut guard) = self.fallback_cwd.lock() {
            *guard = Some(canonical.clone());
        }
        if !session_id.is_empty() {
            if let Ok(mut cwds) = self.session_cwds.lock() {
                cwds.insert(session_id.to_string(), canonical);
            }
        }
    }

    /// Crea una nuova sessione ACP v1 (`session/new`) passando eventuali server MCP locali.
    pub fn new_session_with_mcp(&self, cwd: &str, mcp_servers: &[Value]) -> AppResult<Value> {
        let result = self.send_request(
            "session/new",
            json!({
                "cwd": cwd,
                "mcpServers": mcp_servers
            }),
        )?;
        let sid = result
            .get("sessionId")
            .and_then(Value::as_str)
            .unwrap_or_default();
        self.record_session_cwd(sid, cwd);
        Ok(result)
    }

    /// Riaggancia una sessione ACP v1 esistente tramite `session/resume` (senza replay storico).
    pub fn resume_session_with_mcp(
        &self,
        session_id: &str,
        cwd: &str,
        mcp_servers: &[Value],
    ) -> AppResult<Value> {
        let result = self.send_request(
            "session/resume",
            json!({
                "sessionId": session_id,
                "cwd": cwd,
                "mcpServers": mcp_servers
            }),
        )?;
        let sid = result
            .get("sessionId")
            .and_then(Value::as_str)
            .unwrap_or(session_id);
        self.record_session_cwd(sid, cwd);
        Ok(result)
    }

    /// Dirama una sessione ACP v1 esistente tramite `session/fork`.
    pub fn fork_session_with_mcp(
        &self,
        session_id: &str,
        cwd: &str,
        mcp_servers: &[Value],
    ) -> AppResult<Value> {
        let result = self.send_request(
            "session/fork",
            json!({
                "sessionId": session_id,
                "cwd": cwd,
                "mcpServers": mcp_servers
            }),
        )?;
        let sid = result
            .get("sessionId")
            .and_then(Value::as_str)
            .unwrap_or(session_id);
        self.record_session_cwd(sid, cwd);
        Ok(result)
    }

    /// Riaggancia una sessione ACP v1 esistente tramite `session/load`,
    /// sopprimendo i chunk di replay storico perché la UI conserva già la cronologia.
    pub fn load_session_with_mcp(
        &self,
        session_id: &str,
        cwd: &str,
        mcp_servers: &[Value],
    ) -> AppResult<Value> {
        struct LoadingGuard {
            session_id: String,
            set: Arc<Mutex<HashSet<String>>>,
        }
        impl Drop for LoadingGuard {
            fn drop(&mut self) {
                if let Ok(mut guard) = self.set.lock() {
                    guard.remove(&self.session_id);
                }
            }
        }

        if let Ok(mut guard) = self.loading_sessions.lock() {
            guard.insert(session_id.to_string());
        }
        let _guard = LoadingGuard {
            session_id: session_id.to_string(),
            set: Arc::clone(&self.loading_sessions),
        };

        let result = self.send_request(
            "session/load",
            json!({
                "sessionId": session_id,
                "cwd": cwd,
                "mcpServers": mcp_servers
            }),
        )?;
        let sid = result
            .get("sessionId")
            .and_then(Value::as_str)
            .unwrap_or(session_id);
        self.record_session_cwd(sid, cwd);
        Ok(result)
    }

    /// Aggiorna una `configOption` dinamica (`session/set_config_option`),
    /// con fallback a `session/set_model` / `session/set_mode` per adapter legacy.
    pub fn set_config_option_smart(
        &self,
        session_id: &str,
        config_id: &str,
        value: &str,
        uses_legacy_models: bool,
        uses_legacy_modes: bool,
    ) -> AppResult<Value> {
        if config_id == "model" && uses_legacy_models {
            return self.send_request(
                "session/set_model",
                json!({
                    "sessionId": session_id,
                    "modelId": value
                }),
            );
        }
        if config_id == "mode" && uses_legacy_modes {
            return self.send_request(
                "session/set_mode",
                json!({
                    "sessionId": session_id,
                    "modeId": value
                }),
            );
        }

        match self.send_request(
            "session/set_config_option",
            json!({
                "sessionId": session_id,
                "configId": config_id,
                "value": value
            }),
        ) {
            Ok(v) => Ok(v),
            Err(AppError::Acp(msg)) if msg.contains("-32601") => {
                if config_id == "model" {
                    self.send_request(
                        "session/set_model",
                        json!({ "sessionId": session_id, "modelId": value }),
                    )
                } else if config_id == "mode" {
                    self.send_request(
                        "session/set_mode",
                        json!({ "sessionId": session_id, "modeId": value }),
                    )
                } else {
                    Err(AppError::Acp(msg))
                }
            }
            Err(err) => Err(err),
        }
    }

    pub fn set_config_option(
        &self,
        session_id: &str,
        config_id: &str,
        value: &str,
    ) -> AppResult<Value> {
        self.set_config_option_smart(session_id, config_id, value, false, false)
    }

    /// Risolve una richiesta di permesso pendente inviando la scelta selezionata all'harness.
    pub fn resolve_permission(
        &self,
        request_id: &str,
        decision: PermissionDecision,
    ) -> AppResult<()> {
        let pending = {
            let mut map = self
                .pending_permissions
                .lock()
                .map_err(|_| AppError::State("mutex pending_permissions corrotto".into()))?;
            map.remove(request_id)
                .ok_or_else(|| AppError::NotFound(format!("richiesta permesso non trovata: {request_id}")))?
        };

        match pending.kind {
            PendingPermissionKind::Standard { options, tool_kind } => {
                if matches!(
                    decision,
                    PermissionDecision::AllowAlways | PermissionDecision::RejectAlways
                ) {
                    (self.permission_rule_hooks.save_rule)(
                        &self.harness_id,
                        &tool_kind,
                        decision,
                    );
                }
                let outcome = match select_permission_option(&options, decision) {
                    Some(option_id) => json!({
                        "outcome": "selected",
                        "optionId": option_id
                    }),
                    None => json!({
                        "outcome": "cancelled"
                    }),
                };
                let response = json!({
                    "jsonrpc": "2.0",
                    "id": pending.rpc_id,
                    "result": {
                        "outcome": outcome
                    }
                });
                let encoded = serde_json::to_string(&response)
                    .map_err(|e| AppError::Acp(format!("serializzazione permesso fallita: {e}")))?;
                write_json_line_arc(&self.stdin, &self.harness_id, &encoded)
            }
            PendingPermissionKind::FsWriteTextFile {
                path,
                content,
                allowlist_dir,
            } => match decision {
                PermissionDecision::AllowOnce => {
                    execute_fs_write_text_file(&self.stdin, &pending.rpc_id, &path, &content);
                    Ok(())
                }
                PermissionDecision::AllowAlways => {
                    if let Some(dir) = allowlist_dir {
                        if let Ok(mut allowed) = self.allowed_write_dirs.lock() {
                            allowed.insert(dir.clone());
                        }
                        (self.permission_rule_hooks.save_rule)(
                            &self.harness_id,
                            &format!("external_write:{}", dir.display()),
                            decision,
                        );
                    }
                    execute_fs_write_text_file(&self.stdin, &pending.rpc_id, &path, &content);
                    Ok(())
                }
                PermissionDecision::RejectOnce => {
                    write_json_reply(
                        &self.stdin,
                        &json!({
                            "jsonrpc": "2.0",
                            "id": pending.rpc_id,
                            "error": {
                                "code": -32003,
                                "message": "Scrittura file negata dall'utente: percorso fuori dalla cwd della sessione"
                            }
                        }),
                    );
                    Ok(())
                }
                PermissionDecision::RejectAlways => {
                    if let Some(dir) = allowlist_dir {
                        (self.permission_rule_hooks.save_rule)(
                            &self.harness_id,
                            &format!("external_write:{}", dir.display()),
                            decision,
                        );
                    }
                    write_json_reply(
                        &self.stdin,
                        &json!({
                            "jsonrpc": "2.0",
                            "id": pending.rpc_id,
                            "error": {
                                "code": -32003,
                                "message": "Scrittura file negata dall'utente: percorso fuori dalla cwd della sessione"
                            }
                        }),
                    );
                    Ok(())
                }
            },
        }
    }

    /// Interrompe il turno attivo (`session/cancel`) e annulla eventuali permessi pendenti.
    pub fn cancel_prompt(&self, session_id: &str) -> AppResult<()> {
        let cancelled_perms: Vec<PendingPermission> = {
            let mut map = self
                .pending_permissions
                .lock()
                .map_err(|_| AppError::State("mutex pending_permissions corrotto".into()))?;
            let keys: Vec<String> = map
                .iter()
                .filter(|(_, p)| p.session_id == session_id)
                .map(|(k, _)| k.clone())
                .collect();
            keys.into_iter().filter_map(|k| map.remove(&k)).collect()
        };

        for perm in cancelled_perms {
            let resp = match perm.kind {
                PendingPermissionKind::Standard { .. } => json!({
                    "jsonrpc": "2.0",
                    "id": perm.rpc_id,
                    "result": {
                        "outcome": {
                            "outcome": "cancelled"
                        }
                    }
                }),
                PendingPermissionKind::FsWriteTextFile { .. } => json!({
                    "jsonrpc": "2.0",
                    "id": perm.rpc_id,
                    "error": {
                        "code": -32003,
                        "message": "Scrittura file annullata"
                    }
                }),
            };
            if let Ok(encoded) = serde_json::to_string(&resp) {
                let _ = write_json_line_arc(&self.stdin, &self.harness_id, &encoded);
            }
        }

        self.send_notification("session/cancel", json!({ "sessionId": session_id }))
    }

    /// Invia un prompt testuale/multimodale: gli update vengono emessi in streaming su `event_sink`
    /// e al termine viene restituito `(testo_raccolto, stop_reason, usage)`.
    pub fn send_prompt_blocks_with_usage(
        &self,
        session_id: &str,
        blocks: Vec<ContentBlock>,
    ) -> AppResult<(String, String, Option<TurnUsage>)> {
        {
            let mut collectors = self
                .active_collectors
                .lock()
                .map_err(|_| AppError::State("mutex active_collectors corrotto".into()))?;
            collectors.insert(session_id.to_string(), String::new());
        }

        let prompt_value = serde_json::to_value(blocks)
            .map_err(|e| AppError::Acp(format!("serializzazione blocchi prompt fallita: {e}")))?;

        let result = self.send_request_with_timeout(
            "session/prompt",
            json!({
                "sessionId": session_id,
                "prompt": prompt_value
            }),
            None,
        );

        let collected = self
            .active_collectors
            .lock()
            .ok()
            .and_then(|mut map| map.remove(session_id))
            .unwrap_or_default();

        match result {
            Ok(res) => {
                let stop_reason = res
                    .get("stopReason")
                    .and_then(Value::as_str)
                    .unwrap_or("end_turn")
                    .to_string();
                let usage = parse_turn_usage(&res);
                (self.event_sink)(AcpStreamEvent::PromptCompleted {
                    session_id: session_id.to_string(),
                    stop_reason: stop_reason.clone(),
                    usage: usage.clone(),
                });
                Ok((collected, stop_reason, usage))
            }
            Err(err) => Err(err),
        }
    }

    /// Invia un prompt testuale/multimodale restituendo `(testo_raccolto, stop_reason)`.
    pub fn send_prompt_blocks(
        &self,
        session_id: &str,
        blocks: Vec<ContentBlock>,
    ) -> AppResult<(String, String)> {
        let (text, stop_reason, _) = self.send_prompt_blocks_with_usage(session_id, blocks)?;
        Ok((text, stop_reason))
    }

    /// Helper di compatibilità per inviare un prompt raw `Value`.
    pub fn send_prompt_collect(&self, session_id: &str, prompt: Value) -> AppResult<(String, String)> {
        let blocks: Vec<ContentBlock> = serde_json::from_value(prompt)
            .map_err(|e| AppError::Validation(format!("blocchi prompt non validi: {e}")))?;
        self.send_prompt_blocks(session_id, blocks)
    }

    pub fn close_session(&self, session_id: &str) -> AppResult<()> {
        if let Ok(mut cwds) = self.session_cwds.lock() {
            cwds.remove(session_id);
        }
        if let Ok(mut collectors) = self.active_collectors.lock() {
            collectors.remove(session_id);
        }
        let cancelled_perms: Vec<PendingPermission> = self
            .pending_permissions
            .lock()
            .ok()
            .map(|mut map| {
                let keys: Vec<String> = map
                    .iter()
                    .filter(|(_, p)| p.session_id == session_id)
                    .map(|(k, _)| k.clone())
                    .collect();
                keys.into_iter().filter_map(|k| map.remove(&k)).collect()
            })
            .unwrap_or_default();
        for perm in cancelled_perms {
            let resp = match perm.kind {
                PendingPermissionKind::Standard { .. } => json!({
                    "jsonrpc": "2.0",
                    "id": perm.rpc_id,
                    "result": { "outcome": { "outcome": "cancelled" } }
                }),
                PendingPermissionKind::FsWriteTextFile { .. } => json!({
                    "jsonrpc": "2.0",
                    "id": perm.rpc_id,
                    "error": { "code": -32003, "message": "Sessione chiusa" }
                }),
            };
            write_json_reply(&self.stdin, &resp);
        }
        let supports_close = self
            .capabilities
            .lock()
            .map(|c| c.session.close)
            .unwrap_or(false);
        if supports_close {
            let _ = self.send_request_with_timeout(
                "session/close",
                json!({ "sessionId": session_id }),
                Some(Duration::from_secs(3)),
            );
        }
        Ok(())
    }

    /// Shutdown pulito: chiude `stdin` (EOF) e attende brevemente prima di ricorrere al kill forzato.
    pub fn shutdown(&self) {
        self.update_state(AdapterConnectionState::Stopped, None);

        if let Ok(mut stdin_guard) = self.stdin.lock() {
            stdin_guard.take();
        }
        if let Ok(mut perms) = self.pending_permissions.lock() {
            perms.clear();
        }
        if let Ok(mut cwds) = self.session_cwds.lock() {
            cwds.clear();
        }
        if let Ok(mut allowed) = self.allowed_write_dirs.lock() {
            allowed.clear();
        }
        if let Ok(mut pending) = self.pending_requests.lock() {
            for (_, tx) in pending.drain() {
                let _ = tx.send(Err((-32001, "adapter arrestato".into())));
            }
        }
        if let Ok(mut child_guard) = self.child.lock() {
            if let Some(mut child) = child_guard.take() {
                let mut exited = false;
                for _ in 0..10 {
                    match child.try_wait() {
                        Ok(Some(_)) => {
                            exited = true;
                            break;
                        }
                        Ok(None) => thread::sleep(Duration::from_millis(20)),
                        Err(_) => break,
                    }
                }
                if !exited {
                    let _ = child.kill();
                    let _ = child.wait();
                }
            }
        }
    }

    fn update_state(&self, next: AdapterConnectionState, message: Option<String>) {
        if let Ok(mut guard) = self.state.lock() {
            *guard = next;
        }
        (self.event_sink)(AcpStreamEvent::AdapterStateChanged {
            harness_id: self.harness_id.clone(),
            state: next,
            message,
        });
    }
}

fn write_json_line_arc(
    stdin_arc: &Arc<Mutex<Option<ChildStdin>>>,
    harness_id: &str,
    encoded: &str,
) -> AppResult<()> {
    let mut stdin_guard = stdin_arc
        .lock()
        .map_err(|_| AppError::State("mutex stdin ACP corrotto".into()))?;
    let stdin = stdin_guard
        .as_mut()
        .ok_or_else(|| AppError::Acp(format!("adapter '{harness_id}' disconnesso")))?;

    writeln!(stdin, "{encoded}")
        .and_then(|()| stdin.flush())
        .map_err(|e| AppError::Acp(format!("scrittura su adapter '{harness_id}' fallita: {e}")))
}

fn write_json_reply(stdin_arc: &Arc<Mutex<Option<ChildStdin>>>, payload: &Value) {
    if let Ok(encoded) = serde_json::to_string(payload) {
        if let Ok(mut stdin_guard) = stdin_arc.lock() {
            if let Some(stdin) = stdin_guard.as_mut() {
                let _ = writeln!(stdin, "{encoded}");
                let _ = stdin.flush();
            }
        }
    }
}

fn rpc_id_to_string(id: &Value) -> String {
    match id {
        Value::Number(n) => n.to_string(),
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

fn is_auth_required_error(code: i64, message: &str) -> bool {
    if code == -32000 {
        return true;
    }
    let lower = message.to_ascii_lowercase();
    [
        "not logged in",
        "login required",
        "authentication required",
        "unauthenticated",
        "please log in",
        "please login",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

const MAX_FS_READ_BYTES: u64 = 16 * 1024 * 1024;

fn read_bounded_stdio_line<R: BufRead>(reader: &mut R, max_bytes: usize) -> Option<String> {
    let mut buf = Vec::new();
    let mut limited = std::io::Read::take(&mut *reader, (max_bytes + 1) as u64);
    let n = limited.read_until(b'\n', &mut buf).ok()?;
    if n == 0 {
        return None;
    }
    if buf.len() > max_bytes {
        // Scarta il resto della riga oversized fino al prossimo newline senza consumare la riga successiva.
        if !buf.ends_with(b"\n") {
            loop {
                let avail = match reader.fill_buf() {
                    Ok(avail) if !avail.is_empty() => avail,
                    Ok(_) => break,
                    Err(err) if err.kind() == std::io::ErrorKind::Interrupted => continue,
                    Err(_) => break,
                };
                if let Some(pos) = avail.iter().position(|&b| b == b'\n') {
                    reader.consume(pos + 1);
                    break;
                }
                let len = avail.len();
                reader.consume(len);
            }
        }
        return Some(String::new());
    }
    Some(String::from_utf8_lossy(&buf).into_owned())
}

fn select_permission_option(
    options: &[PermissionOptionInfo],
    decision: PermissionDecision,
) -> Option<String> {
    let preferred_kinds: &[&str] = match decision {
        PermissionDecision::AllowOnce => &["allow_once", "allow_always"],
        PermissionDecision::AllowAlways => &["allow_always", "allow_once"],
        PermissionDecision::RejectOnce => &["reject_once", "reject_always"],
        PermissionDecision::RejectAlways => &["reject_always", "reject_once"],
    };

    for target_kind in preferred_kinds {
        if let Some(found) = options.iter().find(|o| o.kind == *target_kind) {
            return Some(found.option_id.clone());
        }
    }

    match decision {
        PermissionDecision::RejectOnce | PermissionDecision::RejectAlways => None,
        PermissionDecision::AllowOnce => options
            .iter()
            .find(|o| !o.kind.starts_with("reject"))
            .map(|o| o.option_id.clone())
            .or_else(|| options.is_empty().then(|| "allow_once".into())),
        PermissionDecision::AllowAlways => options
            .iter()
            .find(|o| !o.kind.starts_with("reject"))
            .map(|o| o.option_id.clone())
            .or_else(|| options.is_empty().then(|| "allow_always".into())),
    }
}

fn execute_fs_write_text_file(
    stdin: &Arc<Mutex<Option<ChildStdin>>>,
    rpc_id: &Value,
    path: &str,
    content: &str,
) {
    let target = Path::new(path);
    if fs::symlink_metadata(target)
        .is_ok_and(|meta| meta.file_type().is_symlink())
    {
        write_json_reply(
            stdin,
            &json!({
                "jsonrpc": "2.0",
                "id": rpc_id,
                "error": { "code": -32003, "message": "Scrittura rifiutata su symlink" }
            }),
        );
        return;
    }
    let res = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .map(fs::create_dir_all)
        .transpose()
        .and_then(|_| fs::write(target, content));

    match res {
        Ok(()) => write_json_reply(
            stdin,
            &json!({ "jsonrpc": "2.0", "id": rpc_id, "result": {} }),
        ),
        Err(err) => write_json_reply(
            stdin,
            &json!({
                "jsonrpc": "2.0",
                "id": rpc_id,
                "error": { "code": -32002, "message": err.to_string() }
            }),
        ),
    }
}

fn most_specific_write_rule_decision(
    target_path: &Path,
    rules: &[(PathBuf, PermissionDecision)],
) -> Option<PermissionDecision> {
    let mut best: Option<(usize, PermissionDecision)> = None;
    for (dir, dec) in rules {
        if !is_path_within_cwd(target_path, dir) {
            continue;
        }
        let depth = dir.components().count();
        match best {
            None => best = Some((depth, *dec)),
            Some((best_depth, best_dec)) => {
                let is_reject = matches!(
                    dec,
                    PermissionDecision::RejectAlways | PermissionDecision::RejectOnce
                );
                let best_is_reject = matches!(
                    best_dec,
                    PermissionDecision::RejectAlways | PermissionDecision::RejectOnce
                );
                if depth > best_depth || (depth == best_depth && is_reject && !best_is_reject) {
                    best = Some((depth, *dec));
                }
            }
        }
    }
    best.map(|(_, dec)| dec)
}

#[allow(clippy::too_many_arguments)]
fn handle_agent_request(
    method: &str,
    rpc_id: Value,
    params: Value,
    stdin: &Arc<Mutex<Option<ChildStdin>>>,
    pending_permissions: &Arc<Mutex<HashMap<String, PendingPermission>>>,
    next_perm_id: &Arc<AtomicU64>,
    session_cwds: &Arc<Mutex<HashMap<String, PathBuf>>>,
    fallback_cwd: &Arc<Mutex<Option<PathBuf>>>,
    allowed_write_dirs: &Arc<Mutex<HashSet<PathBuf>>>,
    event_sink: &EventSink,
    perm_provider: &PermissionProfileProvider,
    rule_hooks: &PermissionRuleHooks,
    harness_id: &str,
) {
    match method {
        "session/request_permission" => {
            let session_id = params
                .get("sessionId")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let tool_call = params.get("toolCall").unwrap_or(&Value::Null);
            let tool_call_id = tool_call
                .get("toolCallId")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let title = tool_call
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or("Richiesta permesso strumento")
                .to_string();
            let kind = tool_call
                .get("kind")
                .and_then(Value::as_str)
                .unwrap_or("other")
                .to_string();
            let command = extract_command_from_raw_input(tool_call.get("rawInput"));

            let options: Vec<PermissionOptionInfo> = params
                .get("options")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|item| {
                            let option_id = item
                                .get("optionId")
                                .and_then(Value::as_str)?
                                .to_string();
                            let opt_kind = item
                                .get("kind")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .to_string();
                            Some(PermissionOptionInfo {
                                option_id,
                                kind: opt_kind,
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();

            let profile = (perm_provider)();
            let policy_or_rule = if profile == PermissionProfile::FullAuto {
                Some(PermissionDecision::AllowOnce)
            } else {
                (rule_hooks.lookup_rule)(harness_id, &kind)
                    .or_else(|| evaluate_permission_policy(profile, &kind))
            };
            if let Some(decision) = policy_or_rule {
                let outcome = match select_permission_option(&options, decision) {
                    Some(option_id) => json!({
                        "outcome": "selected",
                        "optionId": option_id
                    }),
                    None => json!({
                        "outcome": "cancelled"
                    }),
                };
                write_json_reply(
                    stdin,
                    &json!({
                        "jsonrpc": "2.0",
                        "id": rpc_id,
                        "result": {
                            "outcome": outcome
                        }
                    }),
                );
                return;
            }

            let seq = next_perm_id.fetch_add(1, Ordering::Relaxed);
            let request_id = format!("perm-{seq}-{}", rpc_id_to_string(&rpc_id));
            if let Ok(mut guard) = pending_permissions.lock() {
                guard.insert(
                    request_id.clone(),
                    PendingPermission {
                        rpc_id,
                        session_id: session_id.clone(),
                        kind: PendingPermissionKind::Standard {
                            options,
                            tool_kind: kind.clone(),
                        },
                    },
                );
            }

            let description = tool_call
                .get("description")
                .and_then(Value::as_str)
                .map(str::to_string)
                .unwrap_or_else(|| format!("L'agente richiede conferma per un'azione '{kind}'."));

            (event_sink)(AcpStreamEvent::PermissionRequested {
                request: PermissionRequestEvent {
                    request_id,
                    session_id,
                    harness_id: Some(harness_id.to_string()),
                    tool_call_id,
                    title,
                    description,
                    kind,
                    command,
                },
            });
        }
        "fs/read_text_file" => {
            use std::io::Read as _;
            let path = params
                .get("path")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if path.trim().is_empty() {
                write_json_reply(
                    stdin,
                    &json!({
                        "jsonrpc": "2.0",
                        "id": rpc_id,
                        "error": { "code": -32602, "message": "Parametro 'path' vuoto o mancante" }
                    }),
                );
                return;
            }
            let target_path = Path::new(path);
            if !target_path.is_absolute() {
                write_json_reply(
                    stdin,
                    &json!({
                        "jsonrpc": "2.0",
                        "id": rpc_id,
                        "error": { "code": -32602, "message": "Parametro 'path' deve essere assoluto" }
                    }),
                );
                return;
            }
            let meta = match fs::metadata(target_path) {
                Ok(m) => m,
                Err(err) => {
                    write_json_reply(
                        stdin,
                        &json!({
                            "jsonrpc": "2.0",
                            "id": rpc_id,
                            "error": { "code": -32002, "message": err.to_string() }
                        }),
                    );
                    return;
                }
            };
            if !meta.file_type().is_file() {
                write_json_reply(
                    stdin,
                    &json!({
                        "jsonrpc": "2.0",
                        "id": rpc_id,
                        "error": { "code": -32002, "message": "Il percorso indicato non è un file regolare" }
                    }),
                );
                return;
            }
            let read_res = fs::File::open(target_path).and_then(|f| {
                let mut bytes = Vec::new();
                f.take(MAX_FS_READ_BYTES.saturating_add(1))
                    .read_to_end(&mut bytes)?;
                if bytes.len() as u64 > MAX_FS_READ_BYTES {
                    return Err(std::io::Error::new(
                        std::io::ErrorKind::InvalidData,
                        "File troppo grande (limite 16 MB)",
                    ));
                }
                String::from_utf8(bytes)
                    .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))
            });
            match read_res {
                Ok(content) => {
                    let line_start = params
                        .get("line")
                        .and_then(Value::as_u64)
                        .map(|n| n.saturating_sub(1) as usize)
                        .unwrap_or(0);
                    let limit = params
                        .get("limit")
                        .and_then(Value::as_u64)
                        .map(|n| n as usize);

                    let sliced = if line_start > 0 || limit.is_some() {
                        let lines: Vec<&str> = content.lines().collect();
                        let start = line_start.min(lines.len());
                        let end = limit
                            .map(|l| start.saturating_add(l).min(lines.len()))
                            .unwrap_or(lines.len());
                        lines[start..end].join("\n")
                    } else {
                        content
                    };

                    write_json_reply(
                        stdin,
                        &json!({
                            "jsonrpc": "2.0",
                            "id": rpc_id,
                            "result": { "content": sliced }
                        }),
                    );
                }
                Err(err) => {
                    write_json_reply(
                        stdin,
                        &json!({
                            "jsonrpc": "2.0",
                            "id": rpc_id,
                            "error": { "code": -32002, "message": err.to_string() }
                        }),
                    );
                }
            }
        }
        "fs/write_text_file" => {
            let path = params
                .get("path")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if path.trim().is_empty() {
                write_json_reply(
                    stdin,
                    &json!({
                        "jsonrpc": "2.0",
                        "id": rpc_id,
                        "error": { "code": -32602, "message": "Parametro 'path' vuoto o mancante" }
                    }),
                );
                return;
            }
            let content = params
                .get("content")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let session_id = params
                .get("sessionId")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let target_path = Path::new(path);
            let session_cwd = if !session_id.is_empty() {
                session_cwds
                    .lock()
                    .ok()
                    .and_then(|map| map.get(&session_id).cloned())
            } else {
                fallback_cwd.lock().ok().and_then(|g| g.clone())
            };

            let profile_auto_allows =
                evaluate_permission_policy((perm_provider)(), "external_write").is_some();
            let persisted_write_rules = (rule_hooks.list_write_rules)(harness_id);
            let most_specific_rule =
                most_specific_write_rule_decision(target_path, &persisted_write_rules);

            if !profile_auto_allows
                && matches!(
                    most_specific_rule,
                    Some(PermissionDecision::RejectAlways | PermissionDecision::RejectOnce)
                )
            {
                write_json_reply(
                    stdin,
                    &json!({
                        "jsonrpc": "2.0",
                        "id": rpc_id,
                        "error": {
                            "code": -32003,
                            "message": "Scrittura file negata dalla regola permessi salvata"
                        }
                    }),
                );
                return;
            }

            let inside_cwd = session_cwd
                .as_ref()
                .is_some_and(|cwd| is_path_within_cwd(target_path, cwd));
            let in_allowlist = allowed_write_dirs
                .lock()
                .ok()
                .is_some_and(|dirs| dirs.iter().any(|dir| is_path_within_cwd(target_path, dir)));
            let persisted_allowed = matches!(
                most_specific_rule,
                Some(PermissionDecision::AllowAlways | PermissionDecision::AllowOnce)
            );

            if inside_cwd || in_allowlist || persisted_allowed || profile_auto_allows {
                execute_fs_write_text_file(stdin, &rpc_id, path, content);
                return;
            }

            let allowlist_dir = resolve_existing_ancestor_dir(target_path);
            let seq = next_perm_id.fetch_add(1, Ordering::Relaxed);
            let request_id = format!("fswrite-{seq}-{}", rpc_id_to_string(&rpc_id));
            if let Ok(mut guard) = pending_permissions.lock() {
                guard.insert(
                    request_id.clone(),
                    PendingPermission {
                        rpc_id,
                        session_id: session_id.clone(),
                        kind: PendingPermissionKind::FsWriteTextFile {
                            path: path.to_string(),
                            content: content.to_string(),
                            allowlist_dir,
                        },
                    },
                );
            }

            let description = match session_cwd {
                Some(cwd) => format!(
                    "L'agente richiede di scrivere fuori dalla cwd della sessione ({}): {}",
                    cwd.display(),
                    path
                ),
                None => format!(
                    "L'agente richiede di scrivere un file senza cwd di sessione nota: {}",
                    path
                ),
            };

            (event_sink)(AcpStreamEvent::PermissionRequested {
                request: PermissionRequestEvent {
                    request_id: request_id.clone(),
                    session_id,
                    harness_id: Some(harness_id.to_string()),
                    tool_call_id: request_id,
                    title: "Scrittura file fuori dalla cwd".into(),
                    description,
                    kind: "external_write".into(),
                    command: Some(path.to_string()),
                },
            });
        }
        _ => {
            write_json_reply(
                stdin,
                &json!({
                    "jsonrpc": "2.0",
                    "id": rpc_id,
                    "error": {
                        "code": -32601,
                        "message": format!("Metodo client ACP non supportato: {method}")
                    }
                }),
            );
        }
    }
}

fn handle_notification(
    method: &str,
    params: &Value,
    event_sink: &EventSink,
    active_collectors: &Arc<Mutex<HashMap<String, String>>>,
    loading_sessions: &Arc<Mutex<HashSet<String>>>,
) {
    if method != "session/update" {
        return;
    }

    let Some(session_id) = params.get("sessionId").and_then(Value::as_str) else {
        return;
    };
    let Some(update) = params.get("update") else {
        return;
    };
    let kind = update
        .get("sessionUpdate")
        .and_then(Value::as_str)
        .unwrap_or("");

    let is_replay = loading_sessions
        .lock()
        .map(|s| s.contains(session_id))
        .unwrap_or(false);

    match kind {
        "agent_message_chunk" => {
            if is_replay {
                return;
            }
            if let Some(text) = update
                .get("content")
                .and_then(|c| c.get("text"))
                .and_then(Value::as_str)
            {
                if let Ok(mut collectors) = active_collectors.lock() {
                    if let Some(buf) = collectors.get_mut(session_id) {
                        buf.push_str(text);
                    }
                }
                (event_sink)(AcpStreamEvent::SessionTextDelta {
                    session_id: session_id.to_string(),
                    delta: text.to_string(),
                });
            }
        }
        "agent_thought_chunk" => {
            if is_replay {
                return;
            }
            if let Some(text) = update
                .get("content")
                .and_then(|c| c.get("text"))
                .and_then(Value::as_str)
            {
                (event_sink)(AcpStreamEvent::SessionThoughtDelta {
                    session_id: session_id.to_string(),
                    delta: text.to_string(),
                });
            }
        }
        "tool_call" | "tool_call_update" => {
            if is_replay {
                return;
            }
            let is_initial = kind == "tool_call";
            if let Some(tool_call) = parse_tool_call_update(update, is_initial) {
                (event_sink)(AcpStreamEvent::ToolCallUpdate {
                    session_id: session_id.to_string(),
                    tool_call,
                });
            }
        }
        "config_option_update" => {
            let (options, _, _) = normalize_config_options(update);
            if !options.is_empty() {
                (event_sink)(AcpStreamEvent::ConfigOptionsUpdated {
                    session_id: session_id.to_string(),
                    options,
                });
            }
        }
        "available_commands_update" => {
            let commands = normalize_available_commands(update);
            (event_sink)(AcpStreamEvent::AvailableCommandsUpdated {
                session_id: session_id.to_string(),
                commands,
            });
        }
        "session_info_update" => {
            if let Some(title) = update
                .get("title")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|t| !t.is_empty())
            {
                (event_sink)(AcpStreamEvent::SessionInfoUpdated {
                    session_id: session_id.to_string(),
                    title: title.to_string(),
                });
            }
            if !is_replay && update.get("compacted").and_then(Value::as_bool) == Some(true) {
                (event_sink)(AcpStreamEvent::SessionStatusUpdated {
                    session_id: session_id.to_string(),
                    status_kind: "compacted".to_string(),
                    message: update
                        .get("message")
                        .or_else(|| update.get("summary"))
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_string),
                    attempt: None,
                    max_attempts: None,
                });
            }
        }
        "compaction" | "session_compacted" | "context_compaction" | "compacting" => {
            if is_replay {
                return;
            }
            let status_kind = if kind == "compacting" {
                "compacting"
            } else {
                "compacted"
            };
            let message = update
                .get("message")
                .or_else(|| update.get("summary"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            (event_sink)(AcpStreamEvent::SessionStatusUpdated {
                session_id: session_id.to_string(),
                status_kind: status_kind.to_string(),
                message,
                attempt: None,
                max_attempts: None,
            });
        }
        "retry" | "retrying" | "rate_limit_retry" => {
            if is_replay {
                return;
            }
            let message = update
                .get("message")
                .or_else(|| update.get("reason"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let attempt = update
                .get("attempt")
                .and_then(Value::as_u64)
                .and_then(|v| u32::try_from(v).ok());
            let max_attempts = update
                .get("maxAttempts")
                .or_else(|| update.get("max_attempts"))
                .and_then(Value::as_u64)
                .and_then(|v| u32::try_from(v).ok());
            (event_sink)(AcpStreamEvent::SessionStatusUpdated {
                session_id: session_id.to_string(),
                status_kind: "retrying".to_string(),
                message,
                attempt,
                max_attempts,
            });
        }
        _ => {}
    }
}

fn extract_command_from_raw_input(raw_input: Option<&Value>) -> Option<String> {
    let raw = raw_input?;
    if let Some(s) = raw.as_str() {
        return (!s.trim().is_empty()).then(|| s.to_string());
    }
    if let Some(obj) = raw.as_object() {
        for key in ["command", "cmd", "script"] {
            if let Some(s) = obj.get(key).and_then(Value::as_str) {
                if !s.trim().is_empty() {
                    return Some(s.to_string());
                }
            }
        }
    }
    None
}

fn parse_tool_call_update(update: &Value, is_initial: bool) -> Option<ToolCallRecord> {
    let tool_call_id = update
        .get("toolCallId")
        .and_then(Value::as_str)?
        .to_string();
    let title = update
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or("Strumento")
        .to_string();
    let kind = update
        .get("kind")
        .and_then(Value::as_str)
        .unwrap_or("other")
        .to_string();
    let status = match update.get("status").and_then(Value::as_str) {
        Some("pending") => ToolCallStatus::Pending,
        Some("in_progress") => ToolCallStatus::InProgress,
        Some("completed") => ToolCallStatus::Completed,
        Some("failed") => ToolCallStatus::Failed,
        _ => {
            if is_initial {
                ToolCallStatus::Pending
            } else {
                ToolCallStatus::InProgress
            }
        }
    };

    let command = extract_command_from_raw_input(update.get("rawInput"));

    let mut output_parts = Vec::new();
    if let Some(raw_output) = update.get("rawOutput") {
        if let Some(s) = raw_output.as_str() {
            if !s.trim().is_empty() {
                output_parts.push(s.to_string());
            }
        } else if let Some(stdout_str) = raw_output.get("stdout").and_then(Value::as_str) {
            if !stdout_str.trim().is_empty() {
                output_parts.push(stdout_str.to_string());
            }
        } else if let Some(out_str) = raw_output.get("output").and_then(Value::as_str) {
            if !out_str.trim().is_empty() {
                output_parts.push(out_str.to_string());
            }
        }
    }

    let mut diff_block: Option<DiffBlock> = None;
    if let Some(items) = update.get("content").and_then(Value::as_array) {
        for item in items {
            let item_type = item.get("type").and_then(Value::as_str).unwrap_or("");
            if item_type == "diff" {
                let path = item
                    .get("path")
                    .and_then(Value::as_str)
                    .unwrap_or("file")
                    .to_string();
                let old_text = item
                    .get("oldText")
                    .and_then(Value::as_str)
                    .map(str::to_string);
                let new_text = item
                    .get("newText")
                    .and_then(Value::as_str)
                    .map(str::to_string);
                let unified = item
                    .get("unified")
                    .and_then(Value::as_str)
                    .map(str::to_string)
                    .unwrap_or_else(|| {
                        synthesize_unified_diff(old_text.as_deref(), new_text.as_deref())
                    });
                diff_block = Some(DiffBlock {
                    path,
                    old_text,
                    new_text,
                    unified,
                });
            } else if item_type == "content" {
                if let Some(text) = item
                    .get("content")
                    .and_then(|c| c.get("text"))
                    .and_then(Value::as_str)
                {
                    if !text.trim().is_empty() {
                        output_parts.push(text.to_string());
                    }
                }
            }
        }
    }

    let output = if output_parts.is_empty() {
        None
    } else {
        Some(output_parts.join("\n"))
    };

    Some(ToolCallRecord {
        tool_call_id,
        title,
        kind,
        status,
        command,
        output,
        diff: diff_block,
    })
}

fn synthesize_unified_diff(old_text: Option<&str>, new_text: Option<&str>) -> String {
    let old_lines: Vec<&str> = old_text.unwrap_or("").lines().collect();
    let new_lines: Vec<&str> = new_text.unwrap_or("").lines().collect();
    let mut lines = vec![format!(
        "@@ -1,{} +1,{} @@",
        old_lines.len(),
        new_lines.len()
    )];
    for line in old_lines {
        lines.push(format!("-{line}"));
    }
    for line in new_lines {
        lines.push(format!("+{line}"));
    }
    lines.join("\n")
}

/// Normalizza `configOptions` ACP v1 (più eventuale fallback legacy `models`/`modes`)
/// in una lista uniforme di `ConfigOption`.
/// Restituisce `(options, uses_legacy_models, uses_legacy_modes)`.
pub fn normalize_config_options(value: &Value) -> (Vec<ConfigOption>, bool, bool) {
    let mut result = Vec::new();
    let mut has_model = false;
    let mut has_mode = false;

    if let Some(arr) = value.get("configOptions").and_then(Value::as_array) {
        for raw in arr {
            let Some(id) = raw.get("id").and_then(Value::as_str) else {
                continue;
            };
            let label = raw
                .get("label")
                .or_else(|| raw.get("name"))
                .and_then(Value::as_str)
                .unwrap_or(id)
                .to_string();
            let category = raw
                .get("category")
                .and_then(Value::as_str)
                .unwrap_or(id)
                .to_string();
            let current_value = raw
                .get("currentValue")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();

            let mut choices = Vec::new();
            if let Some(opts) = raw.get("options").and_then(Value::as_array) {
                for entry in opts {
                    if let Some(group_opts) = entry.get("options").and_then(Value::as_array) {
                        let group_name = entry.get("name").and_then(Value::as_str);
                        for sub in group_opts {
                            if let Some(choice) = parse_choice(sub, group_name) {
                                choices.push(choice);
                            }
                        }
                    } else if let Some(choice) = parse_choice(entry, None) {
                        choices.push(choice);
                    }
                }
            }

            if category == "model" || id == "model" {
                has_model = true;
            }
            if category == "mode" || id == "mode" {
                has_mode = true;
            }

            result.push(ConfigOption {
                id: id.to_string(),
                label,
                category,
                current_value,
                options: choices,
            });
        }
    }

    let mut uses_legacy_models = false;
    let mut uses_legacy_modes = false;

    if !has_model {
        if let Some(models) = value.get("models") {
            let current = models
                .get("currentModelId")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let choices: Vec<ConfigOptionChoice> = models
                .get("availableModels")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|m| {
                            let val = m.get("modelId").and_then(Value::as_str)?;
                            let lbl = m.get("name").and_then(Value::as_str).unwrap_or(val);
                            let desc = m
                                .get("description")
                                .and_then(Value::as_str)
                                .map(str::to_string);
                            Some(ConfigOptionChoice {
                                value: val.to_string(),
                                label: lbl.to_string(),
                                description: desc,
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            if !choices.is_empty() || !current.is_empty() {
                uses_legacy_models = true;
                result.push(ConfigOption {
                    id: "model".into(),
                    label: "Modello".into(),
                    category: "model".into(),
                    current_value: current,
                    options: choices,
                });
            }
        }
    }

    if !has_mode {
        if let Some(modes) = value.get("modes") {
            let current = modes
                .get("currentModeId")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let choices: Vec<ConfigOptionChoice> = modes
                .get("availableModes")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|m| {
                            let val = m.get("id").and_then(Value::as_str)?;
                            let lbl = m.get("name").and_then(Value::as_str).unwrap_or(val);
                            let desc = m
                                .get("description")
                                .and_then(Value::as_str)
                                .map(str::to_string);
                            Some(ConfigOptionChoice {
                                value: val.to_string(),
                                label: lbl.to_string(),
                                description: desc,
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            if !choices.is_empty() || !current.is_empty() {
                uses_legacy_modes = true;
                result.push(ConfigOption {
                    id: "mode".into(),
                    label: "Modalità".into(),
                    category: "mode".into(),
                    current_value: current,
                    options: choices,
                });
            }
        }
    }

    (result, uses_legacy_models, uses_legacy_modes)
}

fn parse_choice(item: &Value, group_prefix: Option<&str>) -> Option<ConfigOptionChoice> {
    let value = item.get("value").and_then(Value::as_str)?.to_string();
    let raw_label = item
        .get("label")
        .or_else(|| item.get("name"))
        .and_then(Value::as_str)
        .unwrap_or(&value);
    let label = match group_prefix {
        Some(prefix) if !prefix.is_empty() => format!("{prefix} · {raw_label}"),
        _ => raw_label.to_string(),
    };
    let description = item
        .get("description")
        .and_then(Value::as_str)
        .map(str::to_string);
    Some(ConfigOptionChoice {
        value,
        label,
        description,
    })
}

pub fn normalize_available_commands(value: &Value) -> Vec<AvailableCommand> {
    value
        .get("availableCommands")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    let raw_name = item.get("name").and_then(Value::as_str)?.trim();
                    if raw_name.is_empty() {
                        return None;
                    }
                    let name = if raw_name.starts_with('/') {
                        raw_name.to_string()
                    } else {
                        format!("/{raw_name}")
                    };
                    let description = item
                        .get("description")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    let input_hint = item
                        .get("inputHint")
                        .and_then(Value::as_str)
                        .or_else(|| {
                            item.get("input")
                                .and_then(|i| i.get("hint"))
                                .and_then(Value::as_str)
                        })
                        .map(str::to_string);
                    Some(AvailableCommand {
                        name,
                        description,
                        input_hint,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

fn parse_capabilities(value: &Value) -> AgentCapabilities {
    let protocol_version = value
        .get("protocolVersion")
        .and_then(Value::as_u64)
        .map(|v| v as u32)
        .unwrap_or(ACP_PROTOCOL_VERSION);

    let agent_info = value.get("agentInfo");
    let agent_name = agent_info
        .and_then(|v| v.get("name"))
        .and_then(Value::as_str)
        .map(str::to_string);
    let agent_version = agent_info
        .and_then(|v| v.get("version"))
        .and_then(Value::as_str)
        .map(str::to_string);

    let caps = value.get("agentCapabilities");
    let load_session = caps
        .and_then(|v| v.get("loadSession").or_else(|| v.get("load_session")))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let supports_images = caps
        .and_then(|v| {
            v.get("promptCapabilities")
                .or_else(|| v.get("prompt_capabilities"))
        })
        .and_then(|v| v.get("image"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let supports_mcp_http = caps
        .and_then(|v| {
            v.get("mcpCapabilities")
                .or_else(|| v.get("mcp_capabilities"))
        })
        .and_then(|v| v.get("http"))
        .and_then(Value::as_bool)
        .unwrap_or(false);

    let session_caps = caps.and_then(|v| {
        v.get("sessionCapabilities")
            .or_else(|| v.get("session_capabilities"))
    });

    let auth_methods = value
        .get("authMethods")
        .or_else(|| value.get("auth_methods"))
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|m| {
                    let id = m.get("id").and_then(Value::as_str)?.to_string();
                    let name = m
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or(&id)
                        .to_string();
                    let kind = m
                        .get("kind")
                        .and_then(Value::as_str)
                        .unwrap_or_else(|| {
                            if id.contains("key") {
                                "api-key"
                            } else if id.contains("platform") {
                                "adc"
                            } else {
                                "terminal-auth"
                            }
                        })
                        .to_string();
                    let description = m
                        .get("description")
                        .and_then(Value::as_str)
                        .map(str::to_string);
                    let command = m
                        .get("command")
                        .and_then(Value::as_str)
                        .map(str::to_string);
                    Some(AuthMethod {
                        id,
                        name,
                        kind,
                        description,
                        command,
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let mut parsed = AgentCapabilities {
        protocol_version,
        agent_name,
        agent_version,
        supports_images,
        supports_mcp_http,
        auth_methods,
        ..AgentCapabilities::default()
    };
    let cap_enabled = |caps: Option<&Value>, key: &str| -> bool {
        matches!(
            caps.and_then(|s| s.get(key)),
            Some(Value::Object(_)) | Some(Value::Bool(true))
        )
    };
    parsed.session.load_session = load_session;
    parsed.session.resume = cap_enabled(session_caps, "resume");
    parsed.session.list = cap_enabled(session_caps, "list");
    parsed.session.close = cap_enabled(session_caps, "close");
    parsed.session.delete = cap_enabled(session_caps, "delete");
    parsed.session.title = cap_enabled(session_caps, "title");
    parsed.session.fork = cap_enabled(session_caps, "fork");
    parsed
}

/// Helper per verificare se i provider custom iniettati compaiono in `configOptions`.
pub fn extract_config_option_values(options: &[ConfigOption]) -> Vec<String> {
    options
        .iter()
        .flat_map(|opt| opt.options.iter().map(|c| c.value.clone()))
        .collect()
}

impl Drop for AcpSubprocessClient {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_capabilities_treats_explicit_false_and_null_as_disabled() {
        let val = json!({
            "protocolVersion": 1,
            "agentCapabilities": {
                "loadSession": false,
                "sessionCapabilities": {
                    "resume": true,
                    "list": {},
                    "close": false,
                    "delete": null,
                    "title": false,
                    "fork": null
                }
            }
        });
        let caps = parse_capabilities(&val);
        assert!(!caps.session.load_session);
        assert!(caps.session.resume);
        assert!(caps.session.list);
        assert!(!caps.session.close);
        assert!(!caps.session.delete);
        assert!(!caps.session.title);
        assert!(!caps.session.fork);
    }

    #[test]
    fn parse_tool_call_defaults_status_based_on_initial_flag() {
        let initial = parse_tool_call_update(&json!({ "toolCallId": "t1" }), true)
            .expect("initial parsed");
        assert_eq!(initial.status, ToolCallStatus::Pending);

        let update = parse_tool_call_update(&json!({ "toolCallId": "t1" }), false)
            .expect("update parsed");
        assert_eq!(update.status, ToolCallStatus::InProgress);
    }

    #[test]
    fn is_path_within_cwd_handles_nested_traversal_relative_and_symlinks() {
        let base = std::env::temp_dir().join(format!("roomie-cwd-test-{}", uuid::Uuid::new_v4()));
        let cwd = base.join("workspace");
        let outside = base.join("outside");
        fs::create_dir_all(&cwd).expect("create cwd");
        fs::create_dir_all(&outside).expect("create outside");

        let existing_in = cwd.join("inside.txt");
        fs::write(&existing_in, "ok").expect("write inside");

        assert!(is_path_within_cwd(&existing_in, &cwd));
        assert!(is_path_within_cwd(&cwd.join("nested/new/file.txt"), &cwd));
        assert!(!is_path_within_cwd(&outside.join("secret.txt"), &cwd));
        assert!(!is_path_within_cwd(&cwd.join("../outside/escape.txt"), &cwd));
        assert!(!is_path_within_cwd(Path::new("relative/file.txt"), &cwd));

        #[cfg(unix)]
        {
            let link_out = cwd.join("link-out");
            std::os::unix::fs::symlink(&outside, &link_out).expect("symlink dir");
            assert!(!is_path_within_cwd(&link_out.join("evil.txt"), &cwd));

            let dangling = cwd.join("dangling-link");
            std::os::unix::fs::symlink(outside.join("missing.txt"), &dangling)
                .expect("dangling symlink");
            assert!(!is_path_within_cwd(&dangling, &cwd));
        }

        let _ = fs::remove_dir_all(&base);
    }
}
