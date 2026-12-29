//! Multiplexer sessioni e supervisione lazy degli adapter ACP v1.

use std::collections::{BTreeMap, HashSet};
use std::path::Path;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use crate::acp::adapters::{build_default_registry, resolve_binary, AdapterContext, HarnessAdapter};
use crate::acp::client::{
    normalize_available_commands, normalize_config_options, AcpSubprocessClient, EventSink,
    PermissionProfileProvider, PermissionRuleHooks,
};
use crate::acp::orchestrator_mcp::OrchestratorMcpBridge;
use crate::acp::screen_mcp::ScreenCaptureBridge;
use crate::acp::skills_mcp::SkillsMcpBridge;
use crate::acp::types::{
    AcpStreamEvent, AdapterConnectionState, ConfigOption, ContentBlock, CreateSessionResponse,
    CustomAdapterConfig, HarnessDescriptor, McpServerConfig, PermissionDecision, SessionInfo,
    TurnUsage,
};
use crate::context::validate_absolute_cwd;
use crate::drawer::PermissionProfile;
use crate::error::{AppError, AppResult};
use crate::providers::verify_opencode_bootstrap_ids;

pub type TurnObserver = Arc<dyn Fn(&AcpStreamEvent) + Send + Sync>;
type ConfigOptionsCache = Arc<Mutex<BTreeMap<(String, String), Vec<ConfigOption>>>>;
type ProbeConfigUpdates = Arc<(Mutex<BTreeMap<String, Vec<ConfigOption>>>, Condvar)>;

/// Istruzioni compatte sulla formattazione supportata dalla chat di `roomie`,
/// inviate una sola volta come primo blocco nelle nuove sessioni ACP.
const ROOMIE_FORMATTING_HINT: &str = "\
[roomie UI formatting]\n\
This chat renders Markdown, GitHub alert callouts (`> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]`, `> [!CAUTION]`), and safe colored inline text.\n\
Use colored text sparingly to highlight statuses, warnings, or key values:\n\
- Semantic theme-aware colors: `<span data-color=\"blue|green|amber|red|purple|cyan|pink|muted\">text</span>`\n\
- Soft background highlight: `<span data-bg=\"blue|green|amber|red|purple|cyan|pink|muted\">text</span>` (combinable with `data-color`)\n\
- Custom hex color (e.g. `<span style=\"color:#22c55e\">text</span>` or `<span style=\"background-color:#334155;color:#f8fafc\">text</span>`) is also accepted.\n\
Keep normal prose uncolored and ensure high readability in both light and dark themes.\n\
Optional mascot emotion tags (hidden from rendered chat, drive the resident Bit mascot only for the active chat):\n\
You may occasionally include a standalone emotion token separated by whitespace or punctuation (never inside code blocks). You must use EXCLUSIVELY one of the 6 supported tags listed below (complete list): `:happy:`, `:sad:`, `:cry:`, `:surprised:`, `:confused:`, `:love:`. Do NOT invent or use any other `:shortcode:` tag (such as `:smile:`, `:wink:`, `:thinking:`, etc.) because unrecognized tags are not hidden and will be rendered verbatim in the chat. Use them sparingly when tone genuinely fits, and do NOT spam multiple emotion tags in the same message (especially short ones — at most one per reply) to avoid constantly interrupting the mascot animations.\n\
\n\
[roomie screen context]\n\
You have access to the `capture_screen` tool (MCP server `roomie-screen`), which captures the user's screen excluding the roomie window.\n\
When the user's request is vague, refers to something on screen (e.g. \"this\", \"here\", \"this error\"), or lacks essential context, call `capture_screen` instead of guessing.\n\
If the tool returns that screen capture is disabled for this chat (opt-in), briefly ask the user to enable the monitor icon toggle in the composer bar.\n\
\n\
[roomie interactive questions]\n\
You have access to the `ask_user_question` tool (MCP server `roomie-skills`) to ask the user one or more multiple-choice questions directly inline in the chat.\n\
Use it when you need the user to pick between concrete options or clarify preferences instead of writing a plain-text bulleted quiz. Set `multiSelect: false` (default) for mutually exclusive choices (radio) or `multiSelect: true` when multiple selections are allowed (checkboxes). Roomie automatically shows a free-text input field so the user can enter a custom answer whenever the preset options don't fit.";

#[derive(Debug, Clone, Default)]
struct SessionProtocolMeta {
    uses_legacy_models: bool,
    uses_legacy_modes: bool,
    formatting_hint_sent: bool,
}

struct RunningSessionGuard {
    session_id: String,
    running: Arc<Mutex<HashSet<String>>>,
}

impl Drop for RunningSessionGuard {
    fn drop(&mut self) {
        if let Ok(mut set) = self.running.lock() {
            set.remove(&self.session_id);
        }
    }
}

pub struct AcpManager {
    clients: Arc<Mutex<BTreeMap<String, Arc<AcpSubprocessClient>>>>,
    last_activity: Mutex<BTreeMap<String, Instant>>,
    spawn_locks: Mutex<BTreeMap<String, Arc<Mutex<()>>>>,
    pending_invalidation: Mutex<HashSet<String>>,
    sessions: Arc<Mutex<BTreeMap<String, SessionInfo>>>,
    session_meta: Mutex<BTreeMap<String, SessionProtocolMeta>>,
    session_to_chat: Mutex<BTreeMap<String, String>>,
    running_sessions: Arc<Mutex<HashSet<String>>>,
    managed_orchestrator_sessions: Arc<Mutex<HashSet<String>>>,
    cached_config_options: ConfigOptionsCache,
    probe_config_updates: ProbeConfigUpdates,
    turn_observers: Arc<Mutex<BTreeMap<String, TurnObserver>>>,
    custom_adapters: Mutex<Vec<CustomAdapterConfig>>,
    user_mcp_servers: Mutex<Vec<McpServerConfig>>,
    event_sink: Mutex<EventSink>,
    permission_profile_provider: Mutex<PermissionProfileProvider>,
    permission_rule_hooks: Mutex<PermissionRuleHooks>,
    screen_bridge: Mutex<Option<Arc<ScreenCaptureBridge>>>,
    skills_bridge: Mutex<Option<Arc<SkillsMcpBridge>>>,
    orchestrator_bridge: Mutex<Option<Arc<OrchestratorMcpBridge>>>,
}

impl Default for AcpManager {
    fn default() -> Self {
        Self::with_custom_adapters(Vec::new())
    }
}

impl AcpManager {
    pub fn with_custom_adapters(custom_adapters: Vec<CustomAdapterConfig>) -> Self {
        Self {
            clients: Arc::new(Mutex::new(BTreeMap::new())),
            last_activity: Mutex::new(BTreeMap::new()),
            spawn_locks: Mutex::new(BTreeMap::new()),
            pending_invalidation: Mutex::new(HashSet::new()),
            sessions: Arc::new(Mutex::new(BTreeMap::new())),
            session_meta: Mutex::new(BTreeMap::new()),
            session_to_chat: Mutex::new(BTreeMap::new()),
            running_sessions: Arc::new(Mutex::new(HashSet::new())),
            managed_orchestrator_sessions: Arc::new(Mutex::new(HashSet::new())),
            cached_config_options: Arc::new(Mutex::new(BTreeMap::new())),
            probe_config_updates: Arc::new((Mutex::new(BTreeMap::new()), Condvar::new())),
            turn_observers: Arc::new(Mutex::new(BTreeMap::new())),
            custom_adapters: Mutex::new(custom_adapters),
            user_mcp_servers: Mutex::new(Vec::new()),
            event_sink: Mutex::new(Arc::new(|_| {})),
            permission_profile_provider: Mutex::new(Arc::new(|| PermissionProfile::Ask)),
            permission_rule_hooks: Mutex::new(PermissionRuleHooks::default()),
            screen_bridge: Mutex::new(None),
            skills_bridge: Mutex::new(None),
            orchestrator_bridge: Mutex::new(None),
        }
    }

    pub fn set_screen_bridge(&self, bridge: Arc<ScreenCaptureBridge>) {
        if let Ok(mut guard) = self.screen_bridge.lock() {
            *guard = Some(bridge);
        }
    }

    pub fn set_skills_bridge(&self, bridge: Arc<SkillsMcpBridge>) {
        if let Ok(mut guard) = self.skills_bridge.lock() {
            *guard = Some(bridge);
        }
    }

    pub fn set_orchestrator_bridge(&self, bridge: Arc<OrchestratorMcpBridge>) {
        if let Ok(mut guard) = self.orchestrator_bridge.lock() {
            *guard = Some(bridge);
        }
    }

    pub fn orchestrator_bridge(&self) -> Option<Arc<OrchestratorMcpBridge>> {
        self.orchestrator_bridge.lock().ok().and_then(|g| g.clone())
    }

    pub fn opencode_orchestrator_mcp_config(&self) -> Option<(String, String)> {
        let guard = self.orchestrator_bridge.lock().ok()?;
        let bridge = guard.as_ref()?;
        Some((bridge.mcp_http_url(), bridge.token().to_string()))
    }

    pub fn mark_orchestrator_managed_session(&self, session_id: &str) {
        if let Ok(mut guard) = self.managed_orchestrator_sessions.lock() {
            guard.insert(session_id.to_string());
        }
    }

    pub fn unmark_orchestrator_managed_session(&self, session_id: &str) {
        if let Ok(mut guard) = self.managed_orchestrator_sessions.lock() {
            guard.remove(session_id);
        }
    }

    pub fn is_orchestrator_managed_session(&self, session_id: &str) -> bool {
        self.managed_orchestrator_sessions
            .lock()
            .map(|guard| guard.contains(session_id))
            .unwrap_or(false)
    }

    pub fn register_turn_observer(&self, session_id: &str, observer: TurnObserver) {
        if let Ok(mut guard) = self.turn_observers.lock() {
            guard.insert(session_id.to_string(), observer);
        }
    }

    pub fn unregister_turn_observer(&self, session_id: &str) {
        if let Ok(mut guard) = self.turn_observers.lock() {
            guard.remove(session_id);
        }
    }

    pub fn get_session_config_options(&self, session_id: &str) -> Vec<ConfigOption> {
        self.sessions
            .lock()
            .ok()
            .and_then(|map| map.get(session_id).map(|s| s.config_options.clone()))
            .unwrap_or_default()
    }

    pub fn opencode_skills_mcp_config(&self) -> Option<(String, String)> {
        let guard = self.skills_bridge.lock().ok()?;
        let bridge = guard.as_ref()?;
        Some((bridge.mcp_http_url(), bridge.token().to_string()))
    }

    pub fn set_chat_screen_capture(&self, chat_id: &str, enabled: bool) {
        if let Ok(guard) = self.screen_bridge.lock() {
            if let Some(bridge) = guard.as_ref() {
                bridge.set_chat_enabled(chat_id, enabled);
                bridge.set_active_chat(chat_id);
            }
        }
        if let Ok(guard) = self.skills_bridge.lock() {
            if let Some(bridge) = guard.as_ref() {
                bridge.set_active_chat(chat_id);
            }
        }
    }

    pub fn set_user_mcp_servers(&self, servers: Vec<McpServerConfig>) {
        if let Ok(mut guard) = self.user_mcp_servers.lock() {
            *guard = servers;
        }
    }

    /// Aggiorna a caldo la lista degli adapter ACP v1 custom, invalidando quelli
    /// rimossi o modificati quando sono idle.
    pub fn set_custom_adapters(&self, next: Vec<CustomAdapterConfig>) {
        let to_invalidate: Vec<String> = {
            let Ok(mut guard) = self.custom_adapters.lock() else {
                return;
            };
            let mut ids = Vec::new();
            for prev in guard.iter() {
                match next.iter().find(|n| n.id == prev.id) {
                    None => ids.push(prev.id.clone()),
                    Some(curr) if curr != prev => ids.push(prev.id.clone()),
                    Some(_) => {}
                }
            }
            *guard = next;
            ids
        };
        for id in to_invalidate {
            self.invalidate_adapter_when_idle(&id);
        }
    }

    pub fn opencode_mcp_config(&self) -> Option<(String, String)> {
        let guard = self.screen_bridge.lock().ok()?;
        let bridge = guard.as_ref()?;
        Some((bridge.mcp_http_url(), bridge.token().to_string()))
    }

    fn active_mcp_servers(
        &self,
        chat_id: &str,
        prefer_http: bool,
        include_orchestrator_mcp: bool,
    ) -> Vec<serde_json::Value> {
        let mut servers = Vec::new();
        if let Ok(guard) = self.screen_bridge.lock() {
            if let Some(entry) = guard
                .as_ref()
                .and_then(|bridge| bridge.mcp_server_entry(chat_id, prefer_http))
            {
                servers.push(entry);
            }
        }
        if let Ok(guard) = self.skills_bridge.lock() {
            if let Some(entry) = guard
                .as_ref()
                .and_then(|bridge| bridge.mcp_server_entry(prefer_http))
            {
                servers.push(entry);
            }
        }
        if include_orchestrator_mcp {
            if let Ok(guard) = self.orchestrator_bridge.lock() {
                if let Some(entry) = guard
                    .as_ref()
                    .and_then(|bridge| bridge.mcp_server_entry(prefer_http))
                {
                    servers.push(entry);
                }
            }
        }
        if let Ok(guard) = self.user_mcp_servers.lock() {
            for cfg in guard.iter() {
                if let Some(entry) = cfg.to_acp_entry(prefer_http) {
                    servers.push(entry);
                }
            }
        }
        servers
    }

    pub fn set_event_sink(&self, sink: EventSink) {
        if let Ok(mut guard) = self.event_sink.lock() {
            *guard = sink;
        }
    }

    pub fn set_permission_profile_provider(&self, provider: PermissionProfileProvider) {
        if let Ok(mut guard) = self.permission_profile_provider.lock() {
            *guard = provider;
        }
    }

    pub fn set_permission_rule_hooks(&self, hooks: PermissionRuleHooks) {
        if let Ok(mut guard) = self.permission_rule_hooks.lock() {
            *guard = hooks;
        }
    }

    pub fn revoke_write_allowlist_dir(&self, harness_id: &str, dir: &Path) {
        if let Ok(clients) = self.clients.lock() {
            if let Some(client) = clients.get(harness_id) {
                client.revoke_allowed_write_dir(dir);
            }
        }
    }

    pub fn clear_all_write_allowlists(&self) {
        if let Ok(clients) = self.clients.lock() {
            for client in clients.values() {
                client.clear_allowed_write_dirs();
            }
        }
    }

    fn current_hooks(&self) -> (EventSink, PermissionProfileProvider) {
        let sink = self
            .event_sink
            .lock()
            .map(|g| Arc::clone(&g))
            .unwrap_or_else(|_| Arc::new(|_| {}));
        let perm = self
            .permission_profile_provider
            .lock()
            .map(|g| Arc::clone(&g))
            .unwrap_or_else(|_| Arc::new(|| PermissionProfile::Ask));
        (sink, perm)
    }

    fn current_rule_hooks(&self) -> PermissionRuleHooks {
        self.permission_rule_hooks
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default()
    }

    pub fn list_harnesses(&self) -> AppResult<Vec<HarnessDescriptor>> {
        let custom = self
            .custom_adapters
            .lock()
            .map_err(|_| AppError::State("mutex custom_adapters corrotto".into()))?
            .clone();
        let clients = self
            .clients
            .lock()
            .map_err(|_| AppError::State("mutex clients ACP corrotto".into()))?;

        let descriptors = build_default_registry(&custom)
            .into_iter()
            .map(|adapter| {
                let mut desc = adapter.descriptor();
                let resolved = resolve_binary(&desc.command);
                desc.available = resolved.is_some();
                desc.resolved_binary = resolved.map(|p| p.to_string_lossy().into_owned());

                if let Some(client) = clients.get(adapter.id()) {
                    if let Ok(state) = client.state.lock() {
                        desc.state = *state;
                    }
                    if let Ok(caps) = client.capabilities.lock() {
                        if caps.protocol_version > 0 {
                            desc.capabilities = caps.clone();
                        }
                    }
                }
                desc
            })
            .collect();
        Ok(descriptors)
    }

    pub fn find_adapter(&self, harness_id: &str) -> AppResult<Box<dyn HarnessAdapter>> {
        let custom = self
            .custom_adapters
            .lock()
            .map_err(|_| AppError::State("mutex custom_adapters corrotto".into()))?
            .clone();
        build_default_registry(&custom)
            .into_iter()
            .find(|a| a.id() == harness_id)
            .ok_or_else(|| AppError::NotFound(format!("harness ACP sconosciuto: {harness_id}")))
    }

    pub fn list_sessions(&self) -> AppResult<Vec<SessionInfo>> {
        let sessions = self
            .sessions
            .lock()
            .map_err(|_| AppError::State("mutex sessions ACP corrotto".into()))?;
        Ok(sessions.values().cloned().collect())
    }

    pub fn get_session(&self, session_id: &str) -> AppResult<SessionInfo> {
        let sessions = self
            .sessions
            .lock()
            .map_err(|_| AppError::State("mutex sessions ACP corrotto".into()))?;
        sessions
            .get(session_id)
            .cloned()
            .ok_or_else(|| AppError::NotFound(format!("sessione non trovata: {session_id}")))
    }

    pub fn chat_id_for_session(&self, session_id: &str) -> Option<String> {
        self.session_to_chat
            .lock()
            .ok()
            .and_then(|map| map.get(session_id).cloned())
    }

    pub fn close_session(&self, session_id: &str) -> AppResult<()> {
        let harness_id = {
            let mut sessions = self
                .sessions
                .lock()
                .map_err(|_| AppError::State("mutex sessions ACP corrotto".into()))?;
            sessions.remove(session_id).map(|s| s.harness_id)
        };
        if let Ok(mut meta) = self.session_meta.lock() {
            meta.remove(session_id);
        }
        let orphaned_chat_id = if let Ok(mut map) = self.session_to_chat.lock() {
            let removed = map.remove(session_id);
            removed.filter(|cid| !map.values().any(|other| other == cid))
        } else {
            None
        };
        if let Some(chat_id) = orphaned_chat_id {
            if let Ok(guard) = self.screen_bridge.lock() {
                if let Some(bridge) = guard.as_ref() {
                    bridge.revoke_chat_token(&chat_id);
                }
            }
        }

        if let Some(hid) = harness_id {
            let client = self
                .clients
                .lock()
                .map_err(|_| AppError::State("mutex clients ACP corrotto".into()))?
                .get(&hid)
                .cloned();
            if let Some(c) = client {
                if c.is_alive() {
                    c.close_session(session_id)?;
                }
            }
        }
        Ok(())
    }

    pub fn invalidate_adapter(&self, harness_id: &str) {
        if let Ok(mut pending) = self.pending_invalidation.lock() {
            pending.remove(harness_id);
        }
        let removed_sessions: Vec<String> = self
            .sessions
            .lock()
            .ok()
            .map(|mut map| {
                let ids: Vec<String> = map
                    .iter()
                    .filter(|(_, s)| s.harness_id == harness_id)
                    .map(|(id, _)| id.clone())
                    .collect();
                for id in &ids {
                    map.remove(id);
                }
                ids
            })
            .unwrap_or_default();
        if !removed_sessions.is_empty() {
            if let Ok(mut meta) = self.session_meta.lock() {
                for id in &removed_sessions {
                    meta.remove(id);
                }
            }
            let revoked_chats: Vec<String> = self
                .session_to_chat
                .lock()
                .ok()
                .map(|mut map| {
                    removed_sessions
                        .iter()
                        .filter_map(|id| map.remove(id))
                        .collect()
                })
                .unwrap_or_default();
            if !revoked_chats.is_empty() {
                if let Ok(guard) = self.screen_bridge.lock() {
                    if let Some(bridge) = guard.as_ref() {
                        for cid in revoked_chats {
                            bridge.revoke_chat_token(&cid);
                        }
                    }
                }
            }
        }
        if let Ok(mut activity) = self.last_activity.lock() {
            activity.remove(harness_id);
        }
        if let Ok(mut cache) = self.cached_config_options.lock() {
            cache.retain(|(hid, _), _| hid != harness_id);
        }
        let removed = self
            .clients
            .lock()
            .ok()
            .and_then(|mut map| map.remove(harness_id));
        if let Some(client) = removed {
            client.shutdown();
        }
    }

    fn touch_activity(&self, harness_id: &str) {
        if let Ok(mut activity) = self.last_activity.lock() {
            activity.insert(harness_id.to_string(), Instant::now());
        }
    }

    /// Arresta in sicurezza gli adapter ACP rimasti inattivi oltre `timeout`,
    /// saltando quelli con prompt in corso o richieste di permesso pendenti.
    pub fn reap_idle_adapters(&self, timeout: Duration) -> Vec<String> {
        if timeout.is_zero() {
            return Vec::new();
        }
        let now = Instant::now();
        let candidates: Vec<String> = {
            let Ok(clients) = self.clients.lock() else {
                return Vec::new();
            };
            let Ok(activity) = self.last_activity.lock() else {
                return Vec::new();
            };
            clients
                .iter()
                .filter_map(|(hid, client)| {
                    if !client.is_alive() {
                        return None;
                    }
                    let last = activity.get(hid).copied().unwrap_or(now);
                    if now.saturating_duration_since(last) < timeout {
                        return None;
                    }
                    if self.has_running_session_for(hid) || client.has_pending_permissions() {
                        return None;
                    }
                    Some(hid.clone())
                })
                .collect()
        };

        let mut reaped = Vec::new();
        for hid in candidates {
            let Ok(spawn_lock) = self.harness_spawn_lock(&hid) else {
                continue;
            };
            let Ok(_lock_guard) = spawn_lock.try_lock() else {
                continue;
            };
            let client = {
                let Ok(mut clients) = self.clients.lock() else {
                    continue;
                };
                let check_now = Instant::now();
                let still_idle = self
                    .last_activity
                    .lock()
                    .ok()
                    .and_then(|activity| activity.get(&hid).copied())
                    .is_some_and(|last| check_now.saturating_duration_since(last) >= timeout);
                let alive_and_idle = clients.get(&hid).is_some_and(|c| {
                    c.is_alive()
                        && still_idle
                        && !self.has_running_session_for(&hid)
                        && !c.has_pending_permissions()
                });
                if alive_and_idle {
                    clients.remove(&hid)
                } else {
                    None
                }
            };
            let Some(client) = client else {
                continue;
            };
            let session_ids: Vec<String> = self
                .sessions
                .lock()
                .map(|sessions| {
                    sessions
                        .values()
                        .filter(|s| s.harness_id == hid)
                        .map(|s| s.session_id.clone())
                        .collect()
                })
                .unwrap_or_default();
            for sid in &session_ids {
                if client.is_alive() {
                    let _ = client.close_session(sid);
                }
            }
            client.shutdown();
            if let Ok(mut sessions) = self.sessions.lock() {
                for sid in &session_ids {
                    sessions.remove(sid);
                }
            }
            if let Ok(mut meta) = self.session_meta.lock() {
                for sid in &session_ids {
                    meta.remove(sid);
                }
            }
            let revoked_chats: Vec<String> = self
                .session_to_chat
                .lock()
                .ok()
                .map(|mut map| {
                    session_ids
                        .iter()
                        .filter_map(|sid| map.remove(sid))
                        .collect()
                })
                .unwrap_or_default();
            if !revoked_chats.is_empty() {
                if let Ok(guard) = self.screen_bridge.lock() {
                    if let Some(bridge) = guard.as_ref() {
                        for cid in revoked_chats {
                            bridge.revoke_chat_token(&cid);
                        }
                    }
                }
            }
            if let Ok(mut activity) = self.last_activity.lock() {
                activity.remove(&hid);
            }
            reaped.push(hid);
        }
        reaped
    }

    /// Invalida subito l'adapter se non ha prompt in corso; altrimenti rimanda lo shutdown
    /// al completamento dell'ultimo turno attivo per evitare di uccidere una risposta in streaming.
    pub fn invalidate_adapter_when_idle(&self, harness_id: &str) {
        if self.has_running_session_for(harness_id) {
            if let Ok(mut pending) = self.pending_invalidation.lock() {
                pending.insert(harness_id.to_string());
            }
            return;
        }
        self.invalidate_adapter(harness_id);
    }

    fn has_running_session_for(&self, harness_id: &str) -> bool {
        let running_ids: Vec<String> = self
            .running_sessions
            .lock()
            .map(|set| set.iter().cloned().collect())
            .unwrap_or_default();
        if running_ids.is_empty() {
            return false;
        }
        self.sessions
            .lock()
            .map(|sessions| {
                running_ids.iter().any(|sid| {
                    sessions
                        .get(sid)
                        .is_some_and(|info| info.harness_id == harness_id)
                })
            })
            .unwrap_or(false)
    }

    fn harness_spawn_lock(&self, harness_id: &str) -> AppResult<Arc<Mutex<()>>> {
        let mut locks = self
            .spawn_locks
            .lock()
            .map_err(|_| AppError::State("mutex spawn_locks corrotto".into()))?;
        Ok(Arc::clone(
            locks
                .entry(harness_id.to_string())
                .or_insert_with(|| Arc::new(Mutex::new(()))),
        ))
    }

    fn ensure_client(
        &self,
        harness_id: &str,
        ctx: &AdapterContext,
        cwd: &Path,
    ) -> AppResult<Arc<AcpSubprocessClient>> {
        if let Some(existing) = self
            .clients
            .lock()
            .map_err(|_| AppError::State("mutex clients ACP corrotto".into()))?
            .get(harness_id)
            .cloned()
        {
            if existing.is_alive() {
                self.touch_activity(harness_id);
                return Ok(existing);
            }
        }

        let harness_lock = self.harness_spawn_lock(harness_id)?;
        let _spawn_guard = harness_lock
            .lock()
            .map_err(|_| AppError::State("mutex spawn_lock harness corrotto".into()))?;

        // Ricontrolla dopo aver acquisito il lock di spawn.
        if let Some(existing) = self
            .clients
            .lock()
            .map_err(|_| AppError::State("mutex clients ACP corrotto".into()))?
            .get(harness_id)
            .cloned()
        {
            if existing.is_alive() {
                self.touch_activity(harness_id);
                return Ok(existing);
            }
        }

        let adapter = self.find_adapter(harness_id)?;
        let spec = adapter.spawn_spec(ctx, cwd)?;
        let (outer_sink, perm_provider) = self.current_hooks();
        let rule_hooks = self.current_rule_hooks();
        let sessions_ref = Arc::clone(&self.sessions);
        let clients_ref = Arc::clone(&self.clients);
        let observers_ref = Arc::clone(&self.turn_observers);
        let cache_ref = Arc::clone(&self.cached_config_options);
        let probe_updates_ref = Arc::clone(&self.probe_config_updates);
        let harness_id_owned = harness_id.to_string();
        let wrapped_sink: EventSink = Arc::new(move |event: AcpStreamEvent| {
            if let AcpStreamEvent::ConfigOptionsUpdated {
                ref session_id,
                ref options,
            } = event
            {
                if !options.is_empty() {
                    let is_tracked = if let Ok(mut sessions) = sessions_ref.lock() {
                        if let Some(s) = sessions.get_mut(session_id) {
                            s.config_options = options.clone();
                            true
                        } else {
                            false
                        }
                    } else {
                        false
                    };
                    let current_model = options
                        .iter()
                        .find(|o| o.category == "model" || o.id == "model")
                        .map(|o| o.current_value.trim())
                        .unwrap_or("");
                    if let Ok(mut cache) = cache_ref.lock() {
                        cache.insert(
                            (harness_id_owned.clone(), current_model.to_string()),
                            options.clone(),
                        );
                        if !current_model.is_empty() {
                            cache
                                .entry((harness_id_owned.clone(), String::new()))
                                .or_insert_with(|| options.clone());
                        }
                    }
                    if !is_tracked {
                        if let Ok(mut pending) = probe_updates_ref.0.lock() {
                            pending.insert(session_id.clone(), options.clone());
                            probe_updates_ref.1.notify_all();
                        }
                    }
                }
            }
            let observer = {
                let sid = match &event {
                    AcpStreamEvent::SessionTextDelta { session_id, .. }
                    | AcpStreamEvent::SessionThoughtDelta { session_id, .. }
                    | AcpStreamEvent::ToolCallUpdate { session_id, .. }
                    | AcpStreamEvent::ConfigOptionsUpdated { session_id, .. }
                    | AcpStreamEvent::AvailableCommandsUpdated { session_id, .. }
                    | AcpStreamEvent::SessionInfoUpdated { session_id, .. }
                    | AcpStreamEvent::SessionStatusUpdated { session_id, .. }
                    | AcpStreamEvent::PromptCompleted { session_id, .. } => Some(session_id.as_str()),
                    AcpStreamEvent::PermissionRequested { request } => {
                        Some(request.session_id.as_str())
                    }
                    AcpStreamEvent::AdapterStateChanged { .. } => None,
                };
                sid.and_then(|id| observers_ref.lock().ok().and_then(|map| map.get(id).cloned()))
            };
            if let Some(obs) = observer {
                obs(&event);
            }
            if let AcpStreamEvent::AdapterStateChanged {
                ref harness_id,
                state: AdapterConnectionState::Disconnected,
                ..
            } = event
            {
                if let Ok(mut sessions) = sessions_ref.lock() {
                    for s in sessions.values_mut() {
                        if s.harness_id == *harness_id {
                            s.disconnected = true;
                            s.is_running = false;
                        }
                    }
                }
                if let Ok(mut clients) = clients_ref.lock() {
                    let remove = clients
                        .get(harness_id)
                        .is_some_and(|c| !c.is_alive());
                    if remove {
                        clients.remove(harness_id);
                    }
                }
            }
            (outer_sink)(event);
        });
        let client = Arc::new(AcpSubprocessClient::with_hooks_and_rules(
            harness_id,
            wrapped_sink,
            perm_provider,
            rule_hooks,
        ));
        client.spawn_and_initialize(&spec)?;

        let old = self
            .clients
            .lock()
            .map_err(|_| AppError::State("mutex clients ACP corrotto".into()))?
            .insert(harness_id.to_string(), Arc::clone(&client));
        self.touch_activity(harness_id);
        if let Some(prev) = old {
            prev.shutdown();
        }

        Ok(client)
    }

    pub fn initialize_harness(
        &self,
        harness_id: &str,
        ctx: &AdapterContext,
        cwd: &Path,
    ) -> AppResult<HarnessDescriptor> {
        let valid_cwd = validate_absolute_cwd(cwd)?;
        let client = self.ensure_client(harness_id, ctx, &valid_cwd)?;
        let adapter = self.find_adapter(harness_id)?;
        let mut desc = adapter.descriptor();
        let resolved = resolve_binary(&desc.command);
        desc.available = resolved.is_some();
        desc.resolved_binary = resolved.map(|p| p.to_string_lossy().into_owned());
        desc.state = client
            .state
            .lock()
            .map(|s| *s)
            .unwrap_or(AdapterConnectionState::Connected);
        if let Ok(caps) = client.capabilities.lock() {
            if caps.protocol_version > 0 {
                desc.capabilities = caps.clone();
            }
        }
        Ok(desc)
    }

    pub fn restart_adapter(
        &self,
        harness_id: &str,
        ctx: &AdapterContext,
        cwd: &Path,
    ) -> AppResult<HarnessDescriptor> {
        self.invalidate_adapter(harness_id);
        self.initialize_harness(harness_id, ctx, cwd)
    }

    pub fn shutdown_all(&self) {
        let active_sessions: Vec<(String, String)> = self
            .sessions
            .lock()
            .map(|map| {
                map.values()
                    .map(|s| (s.session_id.clone(), s.harness_id.clone()))
                    .collect()
            })
            .unwrap_or_default();
        let live_clients: BTreeMap<String, Arc<AcpSubprocessClient>> = self
            .clients
            .lock()
            .map(|mut map| std::mem::take(&mut *map))
            .unwrap_or_default();

        for (sid, hid) in active_sessions {
            if let Some(client) = live_clients.get(&hid) {
                if client.is_alive() {
                    let _ = client.close_session(&sid);
                }
            }
        }
        for client in live_clients.values() {
            client.shutdown();
        }
        if let Ok(mut sessions) = self.sessions.lock() {
            sessions.clear();
        }
        if let Ok(mut meta) = self.session_meta.lock() {
            meta.clear();
        }
        let revoked_chats: Vec<String> = self
            .session_to_chat
            .lock()
            .ok()
            .map(|mut map| std::mem::take(&mut *map).into_values().collect::<Vec<String>>())
            .unwrap_or_default();
        if !revoked_chats.is_empty() {
            if let Ok(guard) = self.screen_bridge.lock() {
                if let Some(bridge) = guard.as_ref() {
                    for cid in revoked_chats {
                        bridge.revoke_chat_token(&cid);
                    }
                }
            }
        }
        if let Ok(mut pending) = self.pending_invalidation.lock() {
            pending.clear();
        }
        if let Ok(mut activity) = self.last_activity.lock() {
            activity.clear();
        }
        if let Ok(mut managed) = self.managed_orchestrator_sessions.lock() {
            managed.clear();
        }
        if let Ok(mut cache) = self.cached_config_options.lock() {
            cache.clear();
        }
        if let Ok(mut pending) = self.probe_config_updates.0.lock() {
            pending.clear();
        }
        if let Ok(mut observers) = self.turn_observers.lock() {
            observers.clear();
        }
    }

    fn cache_config_options(&self, harness_id: &str, model_key: &str, options: &[ConfigOption]) {
        if !options.is_empty() {
            if let Ok(mut cache) = self.cached_config_options.lock() {
                cache.insert(
                    (harness_id.to_string(), model_key.to_string()),
                    options.to_vec(),
                );
                if !model_key.is_empty() {
                    cache
                        .entry((harness_id.to_string(), String::new()))
                        .or_insert_with(|| options.to_vec());
                }
            }
        }
    }

    fn wait_for_probe_config_update(
        &self,
        probe_sid: &str,
        timeout: Duration,
    ) -> Option<Vec<ConfigOption>> {
        let deadline = Instant::now() + timeout;
        let (lock, cvar) = &*self.probe_config_updates;
        let mut guard = lock.lock().ok()?;
        loop {
            if let Some(opts) = guard.remove(probe_sid) {
                if !opts.is_empty() {
                    return Some(opts);
                }
            }
            let now = Instant::now();
            if now >= deadline {
                return None;
            }
            let remaining = deadline.saturating_duration_since(now);
            let (next_guard, wait_res) = cvar.wait_timeout(guard, remaining).ok()?;
            guard = next_guard;
            if wait_res.timed_out() {
                return guard.remove(probe_sid).filter(|opts| !opts.is_empty());
            }
        }
    }

    /// Scopre dinamicamente le `configOptions` (modelli e reasoning effort) di un harness
    /// aprendo una sessione di probe effimera (o riusando la cache quando consentito).
    pub fn probe_harness_config_options(
        &self,
        harness_id: &str,
        ctx: &AdapterContext,
        cwd: &Path,
        _injected_provider_ids: &[String],
        model_id: Option<&str>,
        force_refresh: bool,
    ) -> AppResult<Vec<ConfigOption>> {
        struct ProbeGuard<'a> {
            client: Arc<AcpSubprocessClient>,
            probe_sid: String,
            probe_updates: &'a (Mutex<BTreeMap<String, Vec<ConfigOption>>>, Condvar),
        }

        impl Drop for ProbeGuard<'_> {
            fn drop(&mut self) {
                let _ = self.client.close_session(&self.probe_sid);
                if let Ok(mut pending) = self.probe_updates.0.lock() {
                    pending.remove(&self.probe_sid);
                }
            }
        }

        let model_filter = model_id.map(str::trim).filter(|m| !m.is_empty());
        let model_key = model_filter.unwrap_or("");
        if force_refresh {
            if let Ok(mut cache) = self.cached_config_options.lock() {
                cache.retain(|(hid, _), _| hid != harness_id);
            }
        } else {
            if let Ok(cache) = self.cached_config_options.lock() {
                if let Some(opts) = cache
                    .get(&(harness_id.to_string(), model_key.to_string()))
                    .filter(|v| !v.is_empty())
                {
                    return Ok(opts.clone());
                }
            }
            if model_filter.is_none() {
                if let Ok(sessions) = self.sessions.lock() {
                    if let Some(found) = sessions
                        .values()
                        .find(|s| s.harness_id == harness_id && !s.config_options.is_empty())
                    {
                        let opts = found.config_options.clone();
                        drop(sessions);
                        self.cache_config_options(harness_id, "", &opts);
                        return Ok(opts);
                    }
                }
            }
        }

        let valid_cwd = validate_absolute_cwd(cwd)?;
        let client = self.ensure_client(harness_id, ctx, &valid_cwd)?;
        let cwd_str = valid_cwd.to_string_lossy().into_owned();
        let created = client.new_session_with_mcp(&cwd_str, &[])?;
        let probe_sid = created
            .get("sessionId")
            .and_then(serde_json::Value::as_str)
            .map(str::to_string)
            .ok_or_else(|| {
                AppError::Acp(format!(
                    "risposta session/new priva di sessionId per probe '{harness_id}'"
                ))
            })?;
        let _probe_guard = ProbeGuard {
            client: Arc::clone(&client),
            probe_sid: probe_sid.clone(),
            probe_updates: &self.probe_config_updates,
        };

        let (mut config_options, uses_legacy_models, uses_legacy_modes) =
            normalize_config_options(&created);

        if config_options.is_empty() {
            if let Some(async_opts) =
                self.wait_for_probe_config_update(&probe_sid, Duration::from_millis(400))
            {
                config_options = async_opts;
            }
        }

        if let Some(desired_model) = model_filter {
            if let Ok(mut pending) = self.probe_config_updates.0.lock() {
                pending.remove(&probe_sid);
            }
            if let Some(model_opt) = config_options
                .iter()
                .find(|o| o.category == "model" || o.id == "model")
                .cloned()
            {
                if model_opt.current_value != desired_model
                    && model_opt.options.iter().any(|c| c.value == desired_model)
                {
                    if let Ok(updated) = client.set_config_option_smart(
                        &probe_sid,
                        &model_opt.id,
                        desired_model,
                        uses_legacy_models,
                        uses_legacy_modes,
                    ) {
                        let (next_opts, _, _) = normalize_config_options(&updated);
                        if !next_opts.is_empty() {
                            config_options = next_opts;
                        } else if let Some(async_opts) = self
                            .wait_for_probe_config_update(&probe_sid, Duration::from_millis(250))
                        {
                            config_options = async_opts;
                        } else {
                            for opt in &mut config_options {
                                if opt.id == model_opt.id {
                                    opt.current_value = desired_model.to_string();
                                }
                            }
                        }
                    }
                }
            }
        }

        drop(_probe_guard);
        self.cache_config_options(harness_id, model_key, &config_options);
        Ok(config_options)
    }

    /// Garantisce che l'adapter sia avviato e inizializzato (spawn lazy) e crea una sessione ACP.
    pub fn create_session(
        &self,
        harness_id: &str,
        ctx: &AdapterContext,
        cwd: &Path,
        injected_provider_ids: &[String],
        chat_id: Option<&str>,
    ) -> AppResult<CreateSessionResponse> {
        self.create_session_with_options(
            harness_id,
            ctx,
            cwd,
            injected_provider_ids,
            chat_id,
            false,
        )
    }

    pub fn create_session_with_options(
        &self,
        harness_id: &str,
        ctx: &AdapterContext,
        cwd: &Path,
        injected_provider_ids: &[String],
        chat_id: Option<&str>,
        include_orchestrator_mcp: bool,
    ) -> AppResult<CreateSessionResponse> {
        let valid_cwd = validate_absolute_cwd(cwd)?;
        let client = self.ensure_client(harness_id, ctx, &valid_cwd)?;
        let cwd_str = valid_cwd.to_string_lossy().into_owned();
        let prefer_http = client
            .capabilities
            .lock()
            .map(|c| c.supports_mcp_http)
            .unwrap_or(false);
        let mcp_servers =
            self.active_mcp_servers(chat_id.unwrap_or(""), prefer_http, include_orchestrator_mcp);
        let created = client.new_session_with_mcp(&cwd_str, &mcp_servers)?;

        let session_id = created
            .get("sessionId")
            .and_then(serde_json::Value::as_str)
            .map(str::to_string)
            .ok_or_else(|| {
                AppError::Acp(format!(
                    "risposta session/new priva di sessionId per '{harness_id}'"
                ))
            })?;

        let (config_options, uses_legacy_models, uses_legacy_modes) =
            normalize_config_options(&created);
        self.cache_config_options(harness_id, "", &config_options);
        let available_commands = normalize_available_commands(&created);
        let capabilities = client
            .capabilities
            .lock()
            .map(|c| c.clone())
            .unwrap_or_default();

        let now = now_epoch_secs();
        let info = SessionInfo {
            session_id: session_id.clone(),
            harness_id: harness_id.to_string(),
            title: "Nuova sessione".into(),
            cwd: cwd_str.clone(),
            created_at: now,
            updated_at: now,
            is_running: false,
            disconnected: false,
            unread: false,
            config_options: config_options.clone(),
            available_commands: available_commands.clone(),
        };

        if let Ok(mut sessions) = self.sessions.lock() {
            sessions.insert(session_id.clone(), info);
        }
        if let Ok(mut meta) = self.session_meta.lock() {
            meta.insert(
                session_id.clone(),
                SessionProtocolMeta {
                    uses_legacy_models,
                    uses_legacy_modes,
                    formatting_hint_sent: false,
                },
            );
        }
        if let Some(cid) = chat_id.filter(|s| !s.trim().is_empty()) {
            if let Ok(mut map) = self.session_to_chat.lock() {
                map.insert(session_id.clone(), cid.to_string());
            }
        }

        if !config_options.is_empty() {
            let (sink, _) = self.current_hooks();
            (sink)(AcpStreamEvent::ConfigOptionsUpdated {
                session_id: session_id.clone(),
                options: config_options.clone(),
            });
        }
        if !available_commands.is_empty() {
            let (sink, _) = self.current_hooks();
            (sink)(AcpStreamEvent::AvailableCommandsUpdated {
                session_id: session_id.clone(),
                commands: available_commands.clone(),
            });
        }

        let bootstrap_check = if harness_id == "opencode" && !injected_provider_ids.is_empty() {
            Some(verify_opencode_bootstrap_ids(
                injected_provider_ids,
                &config_options,
            ))
        } else {
            None
        };

        Ok(CreateSessionResponse {
            session_id,
            harness_id: harness_id.to_string(),
            cwd: cwd_str,
            config_options,
            available_commands,
            capabilities,
            bootstrap_check,
        })
    }

    /// Riaggancia una sessione ACP esistente rispettando le capability negoziate:
    /// prova prima `session/resume`, poi `session/load` (con replay storico soppresso).
    pub fn resume_session(
        &self,
        harness_id: &str,
        session_id: &str,
        ctx: &AdapterContext,
        cwd: &Path,
        injected_provider_ids: &[String],
        chat_id: Option<&str>,
    ) -> AppResult<CreateSessionResponse> {
        self.resume_session_with_options(
            harness_id,
            session_id,
            ctx,
            cwd,
            injected_provider_ids,
            chat_id,
            false,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn resume_session_with_options(
        &self,
        harness_id: &str,
        session_id: &str,
        ctx: &AdapterContext,
        cwd: &Path,
        injected_provider_ids: &[String],
        chat_id: Option<&str>,
        include_orchestrator_mcp: bool,
    ) -> AppResult<CreateSessionResponse> {
        let valid_cwd = validate_absolute_cwd(cwd)?;
        let client = self.ensure_client(harness_id, ctx, &valid_cwd)?;
        let cwd_str = valid_cwd.to_string_lossy().into_owned();
        let capabilities = client
            .capabilities
            .lock()
            .map(|c| c.clone())
            .unwrap_or_default();
        let mcp_servers = self.active_mcp_servers(
            chat_id.unwrap_or(""),
            capabilities.supports_mcp_http,
            include_orchestrator_mcp,
        );

        let resumed = if capabilities.session.resume {
            match client.resume_session_with_mcp(session_id, &cwd_str, &mcp_servers) {
                Ok(val) => val,
                Err(resume_err) => {
                    if capabilities.session.load_session {
                        client.load_session_with_mcp(session_id, &cwd_str, &mcp_servers)?
                    } else {
                        return Err(resume_err);
                    }
                }
            }
        } else if capabilities.session.load_session {
            client.load_session_with_mcp(session_id, &cwd_str, &mcp_servers)?
        } else {
            return Err(AppError::Acp(format!(
                "l'harness '{harness_id}' non annuncia né session/resume né session/load"
            )));
        };

        let effective_session_id = resumed
            .get("sessionId")
            .and_then(serde_json::Value::as_str)
            .unwrap_or(session_id)
            .to_string();

        let (config_options, uses_legacy_models, uses_legacy_modes) =
            normalize_config_options(&resumed);
        self.cache_config_options(harness_id, "", &config_options);
        let available_commands = normalize_available_commands(&resumed);

        let now = now_epoch_secs();
        let info = SessionInfo {
            session_id: effective_session_id.clone(),
            harness_id: harness_id.to_string(),
            title: "Sessione ripristinata".into(),
            cwd: cwd_str.clone(),
            created_at: now,
            updated_at: now,
            is_running: false,
            disconnected: false,
            unread: false,
            config_options: config_options.clone(),
            available_commands: available_commands.clone(),
        };

        if let Ok(mut sessions) = self.sessions.lock() {
            sessions.insert(effective_session_id.clone(), info);
        }
        if let Ok(mut meta) = self.session_meta.lock() {
            meta.insert(
                effective_session_id.clone(),
                SessionProtocolMeta {
                    uses_legacy_models,
                    uses_legacy_modes,
                    // La sessione esisteva già: non reinviare l'hint iniziale di formattazione.
                    formatting_hint_sent: true,
                },
            );
        }
        if let Some(cid) = chat_id.filter(|s| !s.trim().is_empty()) {
            if let Ok(mut map) = self.session_to_chat.lock() {
                map.insert(effective_session_id.clone(), cid.to_string());
            }
        }

        if !config_options.is_empty() {
            let (sink, _) = self.current_hooks();
            (sink)(AcpStreamEvent::ConfigOptionsUpdated {
                session_id: effective_session_id.clone(),
                options: config_options.clone(),
            });
        }
        if !available_commands.is_empty() {
            let (sink, _) = self.current_hooks();
            (sink)(AcpStreamEvent::AvailableCommandsUpdated {
                session_id: effective_session_id.clone(),
                commands: available_commands.clone(),
            });
        }

        let bootstrap_check = if harness_id == "opencode" && !injected_provider_ids.is_empty() {
            Some(verify_opencode_bootstrap_ids(
                injected_provider_ids,
                &config_options,
            ))
        } else {
            None
        };

        Ok(CreateSessionResponse {
            session_id: effective_session_id,
            harness_id: harness_id.to_string(),
            cwd: cwd_str,
            config_options,
            available_commands,
            capabilities,
            bootstrap_check,
        })
    }

    /// Dirama una sessione ACP esistente rispettando la capability `session.fork`.
    pub fn fork_session(
        &self,
        harness_id: &str,
        session_id: &str,
        ctx: &AdapterContext,
        cwd: &Path,
        injected_provider_ids: &[String],
        chat_id: Option<&str>,
    ) -> AppResult<CreateSessionResponse> {
        let valid_cwd = validate_absolute_cwd(cwd)?;
        let client = self.ensure_client(harness_id, ctx, &valid_cwd)?;
        let cwd_str = valid_cwd.to_string_lossy().into_owned();
        let capabilities = client
            .capabilities
            .lock()
            .map(|c| c.clone())
            .unwrap_or_default();
        if !capabilities.session.fork {
            return Err(AppError::Acp(format!(
                "l'harness '{harness_id}' non annuncia session/fork"
            )));
        }
        let mcp_servers = self.active_mcp_servers(
            chat_id.unwrap_or(""),
            capabilities.supports_mcp_http,
            false,
        );
        let forked = client.fork_session_with_mcp(session_id, &cwd_str, &mcp_servers)?;

        let new_session_id = forked
            .get("sessionId")
            .and_then(serde_json::Value::as_str)
            .map(str::to_string)
            .ok_or_else(|| {
                AppError::Acp(format!(
                    "risposta session/fork priva di sessionId per '{harness_id}'"
                ))
            })?;

        let (config_options, uses_legacy_models, uses_legacy_modes) =
            normalize_config_options(&forked);
        self.cache_config_options(harness_id, "", &config_options);
        let available_commands = normalize_available_commands(&forked);

        let now = now_epoch_secs();
        let info = SessionInfo {
            session_id: new_session_id.clone(),
            harness_id: harness_id.to_string(),
            title: "Sessione diramata".into(),
            cwd: cwd_str.clone(),
            created_at: now,
            updated_at: now,
            is_running: false,
            disconnected: false,
            unread: false,
            config_options: config_options.clone(),
            available_commands: available_commands.clone(),
        };

        if let Ok(mut sessions) = self.sessions.lock() {
            sessions.insert(new_session_id.clone(), info);
        }
        if let Ok(mut meta) = self.session_meta.lock() {
            meta.insert(
                new_session_id.clone(),
                SessionProtocolMeta {
                    uses_legacy_models,
                    uses_legacy_modes,
                    formatting_hint_sent: true,
                },
            );
        }
        if let Some(cid) = chat_id.filter(|s| !s.trim().is_empty()) {
            if let Ok(mut map) = self.session_to_chat.lock() {
                map.insert(new_session_id.clone(), cid.to_string());
            }
        }

        if !config_options.is_empty() {
            let (sink, _) = self.current_hooks();
            (sink)(AcpStreamEvent::ConfigOptionsUpdated {
                session_id: new_session_id.clone(),
                options: config_options.clone(),
            });
        }
        if !available_commands.is_empty() {
            let (sink, _) = self.current_hooks();
            (sink)(AcpStreamEvent::AvailableCommandsUpdated {
                session_id: new_session_id.clone(),
                commands: available_commands.clone(),
            });
        }

        let bootstrap_check = if harness_id == "opencode" && !injected_provider_ids.is_empty() {
            Some(verify_opencode_bootstrap_ids(
                injected_provider_ids,
                &config_options,
            ))
        } else {
            None
        };

        Ok(CreateSessionResponse {
            session_id: new_session_id,
            harness_id: harness_id.to_string(),
            cwd: cwd_str,
            config_options,
            available_commands,
            capabilities,
            bootstrap_check,
        })
    }

    /// Invia un prompt su una sessione attiva (massimo 1 prompt attivo per `sessionId`).
    pub fn send_prompt_blocks(
        &self,
        harness_id: &str,
        session_id: &str,
        blocks: Vec<ContentBlock>,
    ) -> AppResult<(String, String, Option<TurnUsage>)> {
        {
            let mut running = self
                .running_sessions
                .lock()
                .map_err(|_| AppError::State("mutex running_sessions corrotto".into()))?;
            if running.contains(session_id) {
                return Err(AppError::Acp(format!(
                    "un prompt è già in esecuzione sulla sessione '{session_id}'"
                )));
            }
            running.insert(session_id.to_string());
        }
        let _guard = RunningSessionGuard {
            session_id: session_id.to_string(),
            running: Arc::clone(&self.running_sessions),
        };

        let client = self
            .clients
            .lock()
            .map_err(|_| AppError::State("mutex clients ACP corrotto".into()))?
            .get(harness_id)
            .cloned()
            .ok_or_else(|| AppError::Acp(format!("adapter '{harness_id}' non avviato")))?;

        let active_chat = self
            .session_to_chat
            .lock()
            .ok()
            .and_then(|map| map.get(session_id).cloned());
        if let Some(cid) = active_chat {
            if let Ok(guard) = self.screen_bridge.lock() {
                if let Some(bridge) = guard.as_ref() {
                    bridge.set_active_chat(&cid);
                }
            }
            if let Ok(guard) = self.skills_bridge.lock() {
                if let Some(bridge) = guard.as_ref() {
                    bridge.set_active_chat(&cid);
                }
            }
        }

        if let Ok(mut sessions) = self.sessions.lock() {
            if let Some(s) = sessions.get_mut(session_id) {
                s.is_running = true;
                s.updated_at = now_epoch_secs();
            }
        }

        let mut blocks = blocks;
        let should_send_hint = if !blocks.is_empty() {
            if let Ok(mut meta) = self.session_meta.lock() {
                if let Some(m) = meta.get_mut(session_id) {
                    if !m.formatting_hint_sent {
                        m.formatting_hint_sent = true;
                        true
                    } else {
                        false
                    }
                } else {
                    false
                }
            } else {
                false
            }
        } else {
            false
        };
        let injected_formatting_hint = if should_send_hint {
            let mut hint = ROOMIE_FORMATTING_HINT.to_string();
            let skills_bridge = self
                .skills_bridge
                .lock()
                .ok()
                .and_then(|g| g.clone());
            if let Some(bridge) = skills_bridge {
                let skills = bridge.enabled_skills();
                if !skills.is_empty() {
                    hint.push_str(
                        "\n\n[roomie skills]\n\
                        You have access to the `roomie-skills` MCP server (`list_skills`, `read_skill`, `create_skill`, `update_skill`, `delete_skill`, `list_mcp_servers`, `save_mcp_server`, `set_mcp_server_enabled`, `delete_mcp_server`, `list_mascots`, `get_mascot`, `create_mascot`, `update_mascot`, `set_active_mascot`, `delete_mascot`).\n\
                        Built-in skills (`source: \"builtin\"`), built-in MCP servers (`roomie-screen`, `roomie-skills`), and the default mascot (`id: \"default\"`) are read-only and cannot be modified or deleted.\n\
                        Available skills (call `read_skill` with the skill name when relevant):\n",
                    );
                    for s in skills {
                        if s.description.trim().is_empty() {
                            hint.push_str(&format!("- `{}`\n", s.name));
                        } else {
                            hint.push_str(&format!("- `{}`: {}\n", s.name, s.description));
                        }
                    }
                }
            }
            blocks.insert(0, ContentBlock::Text { text: hint });
            true
        } else {
            false
        };

        self.touch_activity(harness_id);
        let result = client.send_prompt_blocks_with_usage(session_id, blocks);

        if result.is_err() && injected_formatting_hint {
            if let Ok(mut meta) = self.session_meta.lock() {
                if let Some(m) = meta.get_mut(session_id) {
                    m.formatting_hint_sent = false;
                }
            }
        }

        if let Ok(mut sessions) = self.sessions.lock() {
            if let Some(s) = sessions.get_mut(session_id) {
                s.is_running = false;
                s.updated_at = now_epoch_secs();
                if result.is_err() && !client.is_alive() {
                    s.disconnected = true;
                }
            }
        }
        self.touch_activity(harness_id);

        drop(_guard);
        let should_invalidate = {
            let pending = self
                .pending_invalidation
                .lock()
                .map(|p| p.contains(harness_id))
                .unwrap_or(false);
            pending && !self.has_running_session_for(harness_id)
        };
        if should_invalidate {
            self.invalidate_adapter(harness_id);
        }

        result
    }

    /// Helper testuale per test o chiamanti semplici.
    pub fn send_prompt(
        &self,
        harness_id: &str,
        session_id: &str,
        text: &str,
    ) -> AppResult<(String, String)> {
        let (text, stop_reason, _) = self.send_prompt_blocks(
            harness_id,
            session_id,
            vec![ContentBlock::Text {
                text: text.to_string(),
            }],
        )?;
        Ok((text, stop_reason))
    }

    pub fn set_config_option(
        &self,
        harness_id: &str,
        session_id: &str,
        config_id: &str,
        value: &str,
    ) -> AppResult<serde_json::Value> {
        self.touch_activity(harness_id);
        let client = self
            .clients
            .lock()
            .map_err(|_| AppError::State("mutex clients ACP corrotto".into()))?
            .get(harness_id)
            .cloned()
            .ok_or_else(|| AppError::Acp(format!("adapter '{harness_id}' non avviato")))?;

        let meta = self
            .session_meta
            .lock()
            .ok()
            .and_then(|m| m.get(session_id).cloned())
            .unwrap_or_default();

        client.set_config_option_smart(
            session_id,
            config_id,
            value,
            meta.uses_legacy_models,
            meta.uses_legacy_modes,
        )
    }

    pub fn cancel_prompt(&self, harness_id: &str, session_id: &str) -> AppResult<()> {
        self.touch_activity(harness_id);
        let client = self
            .clients
            .lock()
            .map_err(|_| AppError::State("mutex clients ACP corrotto".into()))?
            .get(harness_id)
            .cloned()
            .ok_or_else(|| AppError::Acp(format!("adapter '{harness_id}' non avviato")))?;
        client.cancel_prompt(session_id)
    }

    pub fn resolve_permission(
        &self,
        harness_id: &str,
        request_id: &str,
        decision: PermissionDecision,
    ) -> AppResult<()> {
        let client = {
            let clients = self
                .clients
                .lock()
                .map_err(|_| AppError::State("mutex clients ACP corrotto".into()))?;
            if let Some(c) = clients.get(harness_id) {
                if c.has_pending_permission(request_id) {
                    Some(Arc::clone(c))
                } else {
                    clients
                        .values()
                        .find(|other| other.has_pending_permission(request_id))
                        .cloned()
                        .or_else(|| Some(Arc::clone(c)))
                }
            } else {
                clients
                    .values()
                    .find(|other| other.has_pending_permission(request_id))
                    .cloned()
            }
        }
        .ok_or_else(|| AppError::Acp(format!("adapter '{harness_id}' non avviato")))?;
        client.resolve_permission(request_id, decision)
    }
}

fn now_epoch_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}
