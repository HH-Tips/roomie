use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::acp::skills_mcp::{delete_user_skill, discover_skills, SkillsOverview};
use crate::acp::types::{CustomAdapterConfig, McpServerConfig};
use crate::context::default_cwd;
use crate::error::{AppError, AppResult};
use crate::mascot::{
    delete_mascot as delete_mascot_file, get_mascot as get_mascot_file,
    list_mascots as list_mascot_files, read_mascot_model_glb as read_mascot_model_glb_file,
    save_3d_mascot_bundle as save_3d_mascot_bundle_file,
    save_mascot_with_options as save_mascot_file_with_options, MascotDefinition, MascotsOverview,
    DEFAULT_MASCOT_ID,
};
use crate::providers::{validate_provider, CustomProviderConfig};
use crate::storage::{
    OrchestratorConfig, PinnedFavorite, PromptSnippet, RoomieConfig, StoragePaths,
    ORCHESTRATOR_HARNESS_ID,
};
use crate::stt::SttConfig;

pub const DRAWER_STATE_EVENT: &str = "roomie://drawer-state";
pub const MIN_DRAWER_WIDTH_PERCENT: u8 = 35;
pub const MAX_DRAWER_WIDTH_PERCENT: u8 = 70;
pub const MAX_DRAWER_HEIGHT_PX: u16 = 1600;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DrawerActivityStatus {
    Idle,
    Running,
    AwaitingApproval,
    Completed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PermissionProfile {
    Ask,
    AutoEdit,
    FullAuto,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ThemeMode {
    Dark,
    Light,
    System,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Language {
    #[default]
    En,
    It,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WindowMode {
    #[default]
    Drawer,
    Window,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DrawerSettings {
    pub auto_hide: bool,
    pub hover_delay_ms: u32,
    pub collapse_hysteresis_ms: u32,
    pub overlay_history: bool,
    pub theme: ThemeMode,
    #[serde(default)]
    pub language: Language,
    #[serde(default)]
    pub window_mode: WindowMode,
    pub hotkey: String,
    pub width_percent: u8,
    pub height_px: u16,
    pub pause_hover: bool,
    pub permission_profile: PermissionProfile,
    #[serde(default = "default_true")]
    pub notifications_enabled: bool,
    #[serde(default)]
    pub autostart_enabled: bool,
    /// Se `true` (default), in modalità finestra nativa il tasto di chiusura OS nasconde
    /// `roomie` nel system tray invece di terminare il processo.
    #[serde(default = "default_true")]
    pub close_to_tray: bool,
    /// Abilita (opt-in) il tool MCP `capture_screen` per gli agenti ACP,
    /// che cattura lo schermo escludendo la finestra `roomie`.
    #[serde(default)]
    pub screen_capture_enabled: bool,
    #[serde(default = "default_mono_font")]
    pub monospace_font: String,
    /// Minuti di inattività dopo cui arrestare automaticamente gli adapter ACP idle (0 = disabilitato).
    #[serde(default)]
    pub adapter_idle_timeout_mins: u32,
    #[serde(default)]
    pub default_cwd: String,
    #[serde(default)]
    pub terminal_command: String,
    #[serde(default)]
    pub ide_command: String,
    #[serde(default)]
    pub disabled_harnesses: Vec<String>,
    #[serde(default)]
    pub harness_order: Vec<String>,
    #[serde(default)]
    pub last_models: BTreeMap<String, String>,
    #[serde(default)]
    pub last_config_options: BTreeMap<String, BTreeMap<String, String>>,
    #[serde(default = "default_mascot_id")]
    pub active_mascot: String,
}

fn default_true() -> bool {
    true
}

fn default_mono_font() -> String {
    "JetBrains Mono".to_string()
}

/// Normalizza il nome del font monospace rimuovendo caratteri non sicuri per CSS.
pub fn sanitize_monospace_font(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, ';' | '{' | '}' | '"' | '\'' | '\\'))
        .take(80)
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        default_mono_font()
    } else {
        trimmed.to_string()
    }
}

fn default_mascot_id() -> String {
    DEFAULT_MASCOT_ID.to_string()
}

impl Default for DrawerSettings {
    fn default() -> Self {
        Self {
            auto_hide: true,
            hover_delay_ms: 500,
            collapse_hysteresis_ms: 350,
            overlay_history: true,
            theme: ThemeMode::Dark,
            language: Language::default(),
            window_mode: WindowMode::default(),
            hotkey: "Ctrl+Alt+Space".to_string(),
            width_percent: 65,
            height_px: 540,
            pause_hover: false,
            permission_profile: PermissionProfile::Ask,
            notifications_enabled: true,
            autostart_enabled: false,
            close_to_tray: true,
            screen_capture_enabled: false,
            monospace_font: default_mono_font(),
            adapter_idle_timeout_mins: 0,
            default_cwd: String::new(),
            terminal_command: String::new(),
            ide_command: String::new(),
            disabled_harnesses: Vec::new(),
            harness_order: Vec::new(),
            last_models: BTreeMap::new(),
            last_config_options: BTreeMap::new(),
            active_mascot: default_mascot_id(),
        }
    }
}

impl DrawerSettings {
    pub fn validate(&self) -> AppResult<()> {
        if !(MIN_DRAWER_WIDTH_PERCENT..=MAX_DRAWER_WIDTH_PERCENT).contains(&self.width_percent) {
            return Err(AppError::Validation(format!(
                "widthPercent deve essere compreso tra {MIN_DRAWER_WIDTH_PERCENT} e {MAX_DRAWER_WIDTH_PERCENT}"
            )));
        }
        if !(100..=1500).contains(&self.hover_delay_ms) {
            return Err(AppError::Validation(
                "hoverDelayMs deve essere compreso tra 100 e 1500".into(),
            ));
        }
        if !(150..=1000).contains(&self.collapse_hysteresis_ms) {
            return Err(AppError::Validation(
                "collapseHysteresisMs deve essere compreso tra 150 e 1000".into(),
            ));
        }
        if !(360..=MAX_DRAWER_HEIGHT_PX).contains(&self.height_px) {
            return Err(AppError::Validation(format!(
                "heightPx deve essere compreso tra 360 e {MAX_DRAWER_HEIGHT_PX}"
            )));
        }
        if self.adapter_idle_timeout_mins > 240 {
            return Err(AppError::Validation(
                "adapterIdleTimeoutMins deve essere compreso tra 0 e 240".into(),
            ));
        }
        if self.monospace_font.chars().count() > 80
            || self
                .monospace_font
                .chars()
                .any(|c| c.is_control() || matches!(c, ';' | '{' | '}'))
        {
            return Err(AppError::Validation(
                "monospaceFont contiene caratteri non validi o supera 80 caratteri".into(),
            ));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DrawerState {
    pub is_open: bool,
    pub is_pinned: bool,
    pub is_fullscreen_suppressed: bool,
    #[serde(default)]
    pub is_normal_window: bool,
    #[serde(default)]
    pub supports_anchored_drawer: bool,
    pub status: DrawerActivityStatus,
    pub pending_approvals: u32,
    pub permission_profile: PermissionProfile,
}

impl Default for DrawerState {
    fn default() -> Self {
        Self {
            is_open: true,
            is_pinned: false,
            is_fullscreen_suppressed: false,
            is_normal_window: false,
            supports_anchored_drawer: false,
            status: DrawerActivityStatus::Idle,
            pending_approvals: 0,
            permission_profile: PermissionProfile::Ask,
        }
    }
}

/// Stato condiviso gestito da Tauri per la shell del drawer.
#[derive(Default)]
pub struct AppState {
    pub drawer: Mutex<DrawerState>,
    pub settings: Mutex<DrawerSettings>,
    pub custom_providers: Mutex<Vec<CustomProviderConfig>>,
    pub custom_adapters: Mutex<Vec<CustomAdapterConfig>>,
    pub mcp_servers: Mutex<Vec<McpServerConfig>>,
    pub pinned_favorites: Mutex<Vec<PinnedFavorite>>,
    pub prompt_snippets: Mutex<Vec<PromptSnippet>>,
    pub disabled_skills: Mutex<Vec<String>>,
    pub extra_skill_dirs: Mutex<Vec<String>>,
    pub stt_config: Mutex<SttConfig>,
    pub orchestrator: Mutex<OrchestratorConfig>,
    config_io_lock: Mutex<()>,
    history_io_lock: Mutex<()>,
    temp_chat_dirs: Mutex<std::collections::BTreeSet<PathBuf>>,
    config_file: Option<PathBuf>,
    skills_dir: Option<PathBuf>,
    mascots_dir: Option<PathBuf>,
    history_file: Option<PathBuf>,
    temp_history_file: Option<PathBuf>,
    roomie_db: Option<PathBuf>,
    whisper_dir: Option<PathBuf>,
    pub opencode_db_path: Option<PathBuf>,
}

impl AppState {
    /// Carica le preferenze da `config.toml` se accessibile; in caso contrario usa i default.
    pub fn from_storage() -> Self {
        let Ok(paths) = StoragePaths::resolve() else {
            return Self::default();
        };
        let mut loaded = RoomieConfig::load(&paths.config_file).unwrap_or_default();
        loaded.drawer.width_percent = loaded
            .drawer
            .width_percent
            .clamp(MIN_DRAWER_WIDTH_PERCENT, MAX_DRAWER_WIDTH_PERCENT);
        if loaded.drawer.default_cwd.trim().is_empty() {
            if let Ok(cwd) = default_cwd() {
                loaded.drawer.default_cwd = cwd.to_string_lossy().into_owned();
            }
        }
        let drawer = DrawerState {
            permission_profile: loaded.drawer.permission_profile,
            ..DrawerState::default()
        };
        Self {
            drawer: Mutex::new(drawer),
            settings: Mutex::new(loaded.drawer),
            custom_providers: Mutex::new(loaded.custom_providers),
            custom_adapters: Mutex::new(loaded.custom_adapters),
            mcp_servers: Mutex::new(loaded.mcp_servers),
            pinned_favorites: Mutex::new(loaded.pinned_favorites),
            prompt_snippets: Mutex::new(loaded.prompt_snippets),
            disabled_skills: Mutex::new(loaded.disabled_skills),
            extra_skill_dirs: Mutex::new(loaded.extra_skill_dirs),
            stt_config: Mutex::new(loaded.stt),
            orchestrator: Mutex::new(loaded.orchestrator),
            config_io_lock: Mutex::new(()),
            history_io_lock: Mutex::new(()),
            temp_chat_dirs: Mutex::new(std::collections::BTreeSet::new()),
            config_file: Some(paths.config_file),
            skills_dir: Some(paths.skills_dir),
            mascots_dir: Some(paths.mascots_dir),
            history_file: Some(paths.history_file),
            temp_history_file: Some(crate::context::temp_history_file_path()),
            roomie_db: Some(paths.roomie_db),
            whisper_dir: Some(paths.whisper_dir),
            opencode_db_path: Some(paths.opencode_db),
        }
    }

    pub fn get_permission_profile(&self) -> PermissionProfile {
        self.drawer
            .lock()
            .map(|g| g.permission_profile)
            .unwrap_or(PermissionProfile::Ask)
    }

    pub fn opencode_db_path_string(&self) -> String {
        self.opencode_db_path
            .as_ref()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default()
    }

    pub fn whisper_dir(&self) -> AppResult<PathBuf> {
        if let Some(ref dir) = self.whisper_dir {
            return Ok(dir.clone());
        }
        Ok(StoragePaths::resolve()?.whisper_dir)
    }

    pub fn load_history(&self) -> AppResult<Vec<serde_json::Value>> {
        let _io_guard = self
            .history_io_lock
            .lock()
            .map_err(|_| AppError::State("mutex history_io_lock corrotto".into()))?;
        if let Some(ref db_path) = self.roomie_db {
            return crate::storage::db::load_history_sqlite(db_path, self.history_file.as_deref());
        }
        let Some(ref path) = self.history_file else {
            return Ok(Vec::new());
        };
        crate::storage::load_history_json(path)
    }

    pub fn create_temp_chat_dir(&self) -> AppResult<String> {
        let dir = crate::context::create_temp_chat_dir()?;
        let mut guard = self
            .temp_chat_dirs
            .lock()
            .map_err(|_| AppError::State("mutex temp_chat_dirs corrotto".into()))?;
        guard.insert(dir.clone());
        Ok(dir.to_string_lossy().into_owned())
    }

    pub fn cleanup_temp_chat_dir(&self, path: &str) -> AppResult<()> {
        let target = PathBuf::from(path);
        let canonical = target.canonicalize().ok();
        {
            let mut guard = self
                .temp_chat_dirs
                .lock()
                .map_err(|_| AppError::State("mutex temp_chat_dirs corrotto".into()))?;
            guard.remove(&target);
            if let Some(ref canon) = canonical {
                guard.remove(canon);
            }
        }
        crate::context::cleanup_temp_chat_dir(&target)
    }

    pub fn untrack_temp_chat_dir(&self, path: &str) -> AppResult<()> {
        let target = PathBuf::from(path);
        let canonical = target.canonicalize().ok();
        let mut guard = self
            .temp_chat_dirs
            .lock()
            .map_err(|_| AppError::State("mutex temp_chat_dirs corrotto".into()))?;
        guard.remove(&target);
        if let Some(ref canon) = canonical {
            guard.remove(canon);
        }
        Ok(())
    }

    fn temp_history_path(&self) -> PathBuf {
        self.temp_history_file
            .clone()
            .unwrap_or_else(crate::context::temp_history_file_path)
    }

    fn extract_temp_chat_dir(item: &serde_json::Value) -> Option<&str> {
        item.get("tempCwd")
            .and_then(serde_json::Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .or_else(|| {
                item.get("cwd")
                    .and_then(serde_json::Value::as_str)
                    .filter(|s| !s.trim().is_empty())
            })
    }

    fn filter_valid_temp_history_items(items: &[serde_json::Value]) -> Vec<serde_json::Value> {
        items
            .iter()
            .filter(|item| {
                let is_temp =
                    item.get("temporary").and_then(serde_json::Value::as_bool) == Some(true);
                let has_messages = item
                    .get("messages")
                    .and_then(serde_json::Value::as_array)
                    .is_some_and(|m| !m.is_empty());
                let dir_exists = Self::extract_temp_chat_dir(item).is_some_and(|raw| {
                    crate::context::is_valid_existing_temp_chat_dir(std::path::Path::new(raw))
                });
                is_temp && has_messages && dir_exists
            })
            .cloned()
            .collect()
    }

    pub fn load_temp_history(&self) -> AppResult<Vec<serde_json::Value>> {
        let _io_guard = self
            .history_io_lock
            .lock()
            .map_err(|_| AppError::State("mutex history_io_lock corrotto".into()))?;
        let path = self.temp_history_path();
        let raw = crate::storage::load_history_json(&path)?;
        let valid = Self::filter_valid_temp_history_items(&raw);
        if valid.len() != raw.len() {
            if valid.is_empty() {
                let _ = std::fs::remove_file(&path);
            } else {
                let _ = crate::storage::save_history_json(&path, &valid);
            }
        }
        Ok(valid)
    }

    pub fn save_temp_history(&self, items: &[serde_json::Value]) -> AppResult<()> {
        let _io_guard = self
            .history_io_lock
            .lock()
            .map_err(|_| AppError::State("mutex history_io_lock corrotto".into()))?;
        let valid = Self::filter_valid_temp_history_items(items);
        let path = self.temp_history_path();
        if valid.is_empty() {
            if path.exists() {
                let _ = std::fs::remove_file(&path);
            }
            return Ok(());
        }
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
            crate::platform::restrict_private_dir_permissions(parent);
        }
        crate::storage::save_history_json(&path, &valid)
    }

    pub fn cleanup_unused_temp_chat_dirs(&self) {
        let mut active_dirs = std::collections::BTreeSet::new();
        match self.load_temp_history() {
            Ok(saved_temp) => {
                for item in &saved_temp {
                    if let Some(raw) = Self::extract_temp_chat_dir(item) {
                        let p = PathBuf::from(raw);
                        if let Ok(canon) = p.canonicalize() {
                            active_dirs.insert(canon);
                        }
                        active_dirs.insert(p);
                    }
                }
            }
            Err(_) => {
                if self.temp_history_path().exists() {
                    return;
                }
            }
        }

        let dirs: Vec<PathBuf> = {
            let Ok(mut guard) = self.temp_chat_dirs.lock() else {
                return;
            };
            std::mem::take(&mut *guard).into_iter().collect()
        };
        for dir in dirs {
            let canon = dir.canonicalize().ok();
            let is_referenced = active_dirs.contains(&dir)
                || canon.as_ref().is_some_and(|c| active_dirs.contains(c));
            if !is_referenced {
                let _ = crate::context::cleanup_temp_chat_dir(&dir);
            }
        }
    }

    pub fn save_history(&self, items: &[serde_json::Value]) -> AppResult<()> {
        let _io_guard = self
            .history_io_lock
            .lock()
            .map_err(|_| AppError::State("mutex history_io_lock corrotto".into()))?;
        let persistent_items: Vec<serde_json::Value> = items
            .iter()
            .filter(|item| item.get("temporary").and_then(serde_json::Value::as_bool) != Some(true))
            .cloned()
            .collect();
        #[cfg(feature = "sqlite")]
        if let Some(ref db_path) = self.roomie_db {
            return crate::storage::db::save_history_sqlite(db_path, &persistent_items);
        }
        let Some(ref path) = self.history_file else {
            return Ok(());
        };
        crate::storage::save_history_json(path, &persistent_items)
    }

    pub fn search_history(
        &self,
        query: &str,
    ) -> AppResult<Vec<crate::storage::db::HistorySearchHit>> {
        let _io_guard = self
            .history_io_lock
            .lock()
            .map_err(|_| AppError::State("mutex history_io_lock corrotto".into()))?;
        let Some(ref db_path) = self.roomie_db else {
            return Ok(Vec::new());
        };
        crate::storage::db::search_history_sqlite(db_path, query, 50)
    }

    pub fn list_recent_cwds(&self) -> AppResult<Vec<crate::storage::db::RecentCwdEntry>> {
        let _io_guard = self
            .history_io_lock
            .lock()
            .map_err(|_| AppError::State("mutex history_io_lock corrotto".into()))?;
        let Some(ref db_path) = self.roomie_db else {
            return Ok(Vec::new());
        };
        crate::storage::db::list_recent_cwds_sqlite(db_path, 40)
    }

    pub fn record_recent_cwd(
        &self,
        path: &str,
    ) -> AppResult<Vec<crate::storage::db::RecentCwdEntry>> {
        let _io_guard = self
            .history_io_lock
            .lock()
            .map_err(|_| AppError::State("mutex history_io_lock corrotto".into()))?;
        let Some(ref db_path) = self.roomie_db else {
            return Ok(Vec::new());
        };
        let now_ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        crate::storage::db::record_recent_cwd_sqlite(db_path, path, now_ts, 20)
    }

    pub fn set_recent_cwd_pinned(
        &self,
        path: &str,
        pinned: bool,
    ) -> AppResult<Vec<crate::storage::db::RecentCwdEntry>> {
        let _io_guard = self
            .history_io_lock
            .lock()
            .map_err(|_| AppError::State("mutex history_io_lock corrotto".into()))?;
        let Some(ref db_path) = self.roomie_db else {
            return Ok(Vec::new());
        };
        let now_ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        if pinned {
            crate::storage::db::set_recent_cwd_pinned_sqlite(db_path, path, true, now_ts)
        } else {
            crate::storage::db::unpin_recent_cwd_sqlite(db_path, path)
        }
    }

    pub fn remove_recent_cwd(
        &self,
        path: &str,
    ) -> AppResult<Vec<crate::storage::db::RecentCwdEntry>> {
        let _io_guard = self
            .history_io_lock
            .lock()
            .map_err(|_| AppError::State("mutex history_io_lock corrotto".into()))?;
        let Some(ref db_path) = self.roomie_db else {
            return Ok(Vec::new());
        };
        crate::storage::db::remove_recent_cwd_sqlite(db_path, path)
    }

    pub fn list_custom_adapters(&self) -> AppResult<Vec<CustomAdapterConfig>> {
        self.custom_adapters
            .lock()
            .map(|guard| guard.clone())
            .map_err(|_| AppError::State("mutex custom_adapters corrotto".into()))
    }

    pub fn upsert_custom_adapter(
        &self,
        mut adapter: CustomAdapterConfig,
    ) -> AppResult<Vec<CustomAdapterConfig>> {
        adapter.id = adapter.id.trim().to_string();
        adapter.display_name = adapter.display_name.trim().to_string();
        adapter.command = adapter.command.trim().to_string();
        adapter.resume_template = adapter
            .resume_template
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        if adapter.id.eq_ignore_ascii_case(ORCHESTRATOR_HARNESS_ID) {
            return Err(AppError::Validation(format!(
                "ID adapter '{ORCHESTRATOR_HARNESS_ID}' riservato al sistema."
            )));
        }
        adapter.validate()?;

        let updated = {
            let mut guard = self
                .custom_adapters
                .lock()
                .map_err(|_| AppError::State("mutex custom_adapters corrotto".into()))?;
            if let Some(existing) = guard.iter_mut().find(|a| a.id == adapter.id) {
                *existing = adapter;
            } else {
                guard.push(adapter);
            }
            guard.clone()
        };
        self.update_config_file(|cfg| {
            cfg.custom_adapters = updated.clone();
        })?;
        Ok(updated)
    }

    pub fn delete_custom_adapter(&self, id: &str) -> AppResult<Vec<CustomAdapterConfig>> {
        let trimmed = id.trim();
        let updated = {
            let mut guard = self
                .custom_adapters
                .lock()
                .map_err(|_| AppError::State("mutex custom_adapters corrotto".into()))?;
            guard.retain(|a| a.id != trimmed);
            guard.clone()
        };
        self.update_config_file(|cfg| {
            cfg.custom_adapters = updated.clone();
        })?;
        Ok(updated)
    }

    pub fn list_pinned_favorites(&self) -> AppResult<Vec<PinnedFavorite>> {
        self.pinned_favorites
            .lock()
            .map(|g| g.clone())
            .map_err(|_| AppError::State("mutex pinned_favorites corrotto".into()))
    }

    pub fn upsert_pinned_favorite(
        &self,
        mut fav: PinnedFavorite,
    ) -> AppResult<Vec<PinnedFavorite>> {
        fav.id = fav.id.trim().to_string();
        fav.label = fav.label.trim().to_string();
        fav.harness_id = fav.harness_id.trim().to_string();
        fav.model_id = fav.model_id.trim().to_string();
        if fav.id.is_empty() || fav.harness_id.is_empty() || fav.model_id.is_empty() {
            return Err(AppError::Validation(
                "Preset non valido: id, harness e modello sono obbligatori.".into(),
            ));
        }
        if fav.label.is_empty() {
            fav.label = format!("{} · {}", fav.harness_id, fav.model_id);
        }
        let updated = {
            let mut guard = self
                .pinned_favorites
                .lock()
                .map_err(|_| AppError::State("mutex pinned_favorites corrotto".into()))?;
            if let Some(existing) = guard.iter_mut().find(|f| f.id == fav.id) {
                *existing = fav;
            } else {
                guard.push(fav);
            }
            guard.clone()
        };
        self.update_config_file(|cfg| {
            cfg.pinned_favorites = updated.clone();
        })?;
        Ok(updated)
    }

    pub fn delete_pinned_favorite(&self, id: &str) -> AppResult<Vec<PinnedFavorite>> {
        let trimmed = id.trim();
        let updated = {
            let mut guard = self
                .pinned_favorites
                .lock()
                .map_err(|_| AppError::State("mutex pinned_favorites corrotto".into()))?;
            guard.retain(|f| f.id != trimmed);
            guard.clone()
        };
        self.update_config_file(|cfg| {
            cfg.pinned_favorites = updated.clone();
        })?;
        Ok(updated)
    }

    pub fn list_prompt_snippets(&self) -> AppResult<Vec<PromptSnippet>> {
        self.prompt_snippets
            .lock()
            .map(|g| g.clone())
            .map_err(|_| AppError::State("mutex prompt_snippets corrotto".into()))
    }

    pub fn upsert_prompt_snippet(
        &self,
        snippet: PromptSnippet,
    ) -> AppResult<Vec<PromptSnippet>> {
        let clean = snippet.normalized_and_validated()?;
        let updated = {
            let mut guard = self
                .prompt_snippets
                .lock()
                .map_err(|_| AppError::State("mutex prompt_snippets corrotto".into()))?;
            if let Some(existing) = guard.iter_mut().find(|s| s.id == clean.id) {
                *existing = clean;
            } else {
                guard.push(clean);
            }
            guard.clone()
        };
        self.update_config_file(|cfg| {
            cfg.prompt_snippets = updated.clone();
        })?;
        Ok(updated)
    }

    pub fn delete_prompt_snippet(&self, id: &str) -> AppResult<Vec<PromptSnippet>> {
        let trimmed = id.trim();
        let updated = {
            let mut guard = self
                .prompt_snippets
                .lock()
                .map_err(|_| AppError::State("mutex prompt_snippets corrotto".into()))?;
            guard.retain(|s| s.id != trimmed);
            guard.clone()
        };
        self.update_config_file(|cfg| {
            cfg.prompt_snippets = updated.clone();
        })?;
        Ok(updated)
    }

    pub fn list_permission_rules(&self) -> AppResult<Vec<crate::storage::db::PermissionRuleEntry>> {
        let _io_guard = self
            .history_io_lock
            .lock()
            .map_err(|_| AppError::State("mutex history_io_lock corrotto".into()))?;
        let Some(ref db_path) = self.roomie_db else {
            return Ok(Vec::new());
        };
        crate::storage::db::list_permission_rules_sqlite(db_path)
    }

    pub fn upsert_permission_rule(
        &self,
        harness_id: &str,
        tool_kind: &str,
        decision: &str,
    ) -> AppResult<Vec<crate::storage::db::PermissionRuleEntry>> {
        let _io_guard = self
            .history_io_lock
            .lock()
            .map_err(|_| AppError::State("mutex history_io_lock corrotto".into()))?;
        let Some(ref db_path) = self.roomie_db else {
            return Ok(Vec::new());
        };
        let now_ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        crate::storage::db::upsert_permission_rule_sqlite(
            db_path, harness_id, tool_kind, decision, now_ts,
        )
    }

    pub fn delete_permission_rule(
        &self,
        harness_id: &str,
        tool_kind: &str,
    ) -> AppResult<Vec<crate::storage::db::PermissionRuleEntry>> {
        let _io_guard = self
            .history_io_lock
            .lock()
            .map_err(|_| AppError::State("mutex history_io_lock corrotto".into()))?;
        let Some(ref db_path) = self.roomie_db else {
            return Ok(Vec::new());
        };
        crate::storage::db::delete_permission_rule_sqlite(db_path, harness_id, tool_kind)
    }

    pub fn clear_permission_rules(&self) -> AppResult<()> {
        let _io_guard = self
            .history_io_lock
            .lock()
            .map_err(|_| AppError::State("mutex history_io_lock corrotto".into()))?;
        let Some(ref db_path) = self.roomie_db else {
            return Ok(());
        };
        crate::storage::db::clear_permission_rules_sqlite(db_path)
    }

    pub fn list_custom_providers(&self) -> AppResult<Vec<CustomProviderConfig>> {
        self.custom_providers
            .lock()
            .map(|guard| guard.clone())
            .map_err(|_| AppError::State("mutex custom_providers corrotto".into()))
    }

    pub fn upsert_custom_provider(
        &self,
        provider: CustomProviderConfig,
    ) -> AppResult<Vec<CustomProviderConfig>> {
        validate_provider(&provider)?;
        let updated = {
            let mut guard = self
                .custom_providers
                .lock()
                .map_err(|_| AppError::State("mutex custom_providers corrotto".into()))?;
            if let Some(existing) = guard.iter_mut().find(|p| p.id == provider.id) {
                *existing = provider;
            } else {
                guard.push(provider);
            }
            guard.clone()
        };
        self.persist_custom_providers(&updated)?;
        Ok(updated)
    }

    pub fn set_custom_provider_models_enabled(
        &self,
        provider_id: &str,
        model_ids: &[String],
        enabled: bool,
    ) -> AppResult<Vec<CustomProviderConfig>> {
        let updated = {
            let mut guard = self
                .custom_providers
                .lock()
                .map_err(|_| AppError::State("mutex custom_providers corrotto".into()))?;
            let provider = guard
                .iter_mut()
                .find(|p| p.id == provider_id)
                .ok_or_else(|| {
                    AppError::NotFound(format!("provider remoto non trovato: {provider_id}"))
                })?;
            for model in &mut provider.models {
                if model_ids.iter().any(|id| id == &model.id) {
                    model.enabled = enabled;
                }
            }
            guard.clone()
        };
        self.persist_custom_providers(&updated)?;
        Ok(updated)
    }

    pub fn delete_custom_provider(&self, provider_id: &str) -> AppResult<Vec<CustomProviderConfig>> {
        let updated = {
            let mut guard = self
                .custom_providers
                .lock()
                .map_err(|_| AppError::State("mutex custom_providers corrotto".into()))?;
            guard.retain(|p| p.id != provider_id);
            guard.clone()
        };
        self.persist_custom_providers(&updated)?;
        Ok(updated)
    }

    pub fn get_drawer_state(&self) -> AppResult<DrawerState> {
        self.drawer
            .lock()
            .map(|guard| guard.clone())
            .map_err(|_| AppError::State("mutex drawer corrotto".into()))
    }

    pub fn set_drawer_open(&self, open: bool) -> AppResult<DrawerState> {
        let mut guard = self
            .drawer
            .lock()
            .map_err(|_| AppError::State("mutex drawer corrotto".into()))?;
        guard.is_open = open;
        Ok(guard.clone())
    }

    pub fn set_fullscreen_suppressed(&self, suppressed: bool) -> AppResult<Option<DrawerState>> {
        let mut guard = self
            .drawer
            .lock()
            .map_err(|_| AppError::State("mutex drawer corrotto".into()))?;
        if guard.is_fullscreen_suppressed == suppressed {
            return Ok(None);
        }
        guard.is_fullscreen_suppressed = suppressed;
        Ok(Some(guard.clone()))
    }

    pub fn set_drawer_pinned(&self, pinned: bool) -> AppResult<DrawerState> {
        let mut guard = self
            .drawer
            .lock()
            .map_err(|_| AppError::State("mutex drawer corrotto".into()))?;
        guard.is_pinned = pinned;
        Ok(guard.clone())
    }

    pub fn set_window_capabilities(
        &self,
        is_normal_window: bool,
        supports_anchored_drawer: bool,
    ) -> AppResult<DrawerState> {
        let mut guard = self
            .drawer
            .lock()
            .map_err(|_| AppError::State("mutex drawer corrotto".into()))?;
        guard.is_normal_window = is_normal_window;
        guard.supports_anchored_drawer = supports_anchored_drawer;
        if is_normal_window {
            guard.is_pinned = true;
            guard.is_open = true;
        }
        Ok(guard.clone())
    }

    pub fn set_permission_profile(&self, profile: PermissionProfile) -> AppResult<DrawerState> {
        let next_settings = {
            let mut settings_guard = self
                .settings
                .lock()
                .map_err(|_| AppError::State("mutex settings corrotto".into()))?;
            settings_guard.permission_profile = profile;
            settings_guard.clone()
        };

        let next_drawer = {
            let mut guard = self
                .drawer
                .lock()
                .map_err(|_| AppError::State("mutex drawer corrotto".into()))?;
            guard.permission_profile = profile;
            guard.clone()
        };

        self.persist_settings(&next_settings)?;

        Ok(next_drawer)
    }

    pub fn get_settings(&self) -> AppResult<DrawerSettings> {
        self.settings
            .lock()
            .map(|guard| guard.clone())
            .map_err(|_| AppError::State("mutex settings corrotto".into()))
    }

    pub fn update_settings(&self, mut settings: DrawerSettings) -> AppResult<DrawerSettings> {
        settings.monospace_font = sanitize_monospace_font(&settings.monospace_font);
        settings.validate()?;
        {
            let mut guard = self
                .settings
                .lock()
                .map_err(|_| AppError::State("mutex settings corrotto".into()))?;
            *guard = settings.clone();
        }
        {
            let mut drawer_guard = self
                .drawer
                .lock()
                .map_err(|_| AppError::State("mutex drawer corrotto".into()))?;
            drawer_guard.permission_profile = settings.permission_profile;
        }
        self.persist_settings(&settings)?;
        Ok(settings)
    }

    pub fn get_orchestrator_config(&self) -> AppResult<OrchestratorConfig> {
        self.orchestrator
            .lock()
            .map(|guard| guard.clone())
            .map_err(|_| AppError::State("mutex orchestrator corrotto".into()))
    }

    pub fn update_orchestrator_config(
        &self,
        config: OrchestratorConfig,
    ) -> AppResult<OrchestratorConfig> {
        let normalized = config.normalized_and_validated()?;
        {
            let mut guard = self
                .orchestrator
                .lock()
                .map_err(|_| AppError::State("mutex orchestrator corrotto".into()))?;
            *guard = normalized.clone();
        }
        self.update_config_file(|cfg| {
            cfg.orchestrator = normalized.clone();
        })?;
        Ok(normalized)
    }

    fn update_config_file<F>(&self, mutate: F) -> AppResult<()>
    where
        F: FnOnce(&mut RoomieConfig),
    {
        if let Some(ref path) = self.config_file {
            let _io_guard = self
                .config_io_lock
                .lock()
                .map_err(|_| AppError::State("mutex config_io_lock corrotto".into()))?;
            let mut cfg = if path.exists() {
                RoomieConfig::load(path)?
            } else {
                RoomieConfig::default()
            };
            mutate(&mut cfg);
            cfg.save(path)?;
        }
        Ok(())
    }

    fn persist_settings(&self, settings: &DrawerSettings) -> AppResult<()> {
        self.update_config_file(|cfg| {
            cfg.drawer = settings.clone();
        })
    }

    fn persist_custom_providers(&self, providers: &[CustomProviderConfig]) -> AppResult<()> {
        self.update_config_file(|cfg| {
            cfg.custom_providers = providers.to_vec();
        })
    }

    pub fn list_mcp_servers(&self) -> AppResult<Vec<McpServerConfig>> {
        self.mcp_servers
            .lock()
            .map(|guard| guard.clone())
            .map_err(|_| AppError::State("mutex mcp_servers corrotto".into()))
    }

    pub fn upsert_mcp_server(&self, mut server: McpServerConfig) -> AppResult<Vec<McpServerConfig>> {
        server.id = server.id.trim().to_string();
        server.command = server
            .command
            .map(|c| c.trim().to_string())
            .filter(|c| !c.is_empty());
        server.url = server
            .url
            .map(|u| u.trim().to_string())
            .filter(|u| !u.is_empty());
        server.validate()?;

        let updated = {
            let mut guard = self
                .mcp_servers
                .lock()
                .map_err(|_| AppError::State("mutex mcp_servers corrotto".into()))?;
            if let Some(existing) = guard.iter_mut().find(|s| s.id == server.id) {
                *existing = server;
            } else {
                guard.push(server);
            }
            guard.clone()
        };
        self.persist_mcp_servers(&updated)?;
        Ok(updated)
    }

    pub fn set_mcp_server_enabled(
        &self,
        id: &str,
        enabled: bool,
    ) -> AppResult<Vec<McpServerConfig>> {
        let trimmed = id.trim();
        if trimmed.eq_ignore_ascii_case(crate::acp::types::BUILTIN_SCREEN_MCP_ID)
            || trimmed.eq_ignore_ascii_case(crate::acp::skills_mcp::BUILTIN_SKILLS_MCP_ID)
            || trimmed.eq_ignore_ascii_case(
                crate::acp::orchestrator_mcp::BUILTIN_ORCHESTRATOR_MCP_ID,
            )
        {
            return Err(AppError::Validation(format!(
                "Il server MCP '{trimmed}' è built-in e non può essere modificato o disabilitato."
            )));
        }
        let updated = {
            let mut guard = self
                .mcp_servers
                .lock()
                .map_err(|_| AppError::State("mutex mcp_servers corrotto".into()))?;
            let Some(server) = guard.iter_mut().find(|s| s.id == trimmed) else {
                return Err(AppError::NotFound(format!("server MCP non trovato: {trimmed}")));
            };
            server.enabled = enabled;
            guard.clone()
        };
        self.persist_mcp_servers(&updated)?;
        Ok(updated)
    }

    pub fn delete_mcp_server(&self, id: &str) -> AppResult<Vec<McpServerConfig>> {
        let trimmed = id.trim();
        if trimmed.eq_ignore_ascii_case(crate::acp::types::BUILTIN_SCREEN_MCP_ID)
            || trimmed.eq_ignore_ascii_case(crate::acp::skills_mcp::BUILTIN_SKILLS_MCP_ID)
            || trimmed.eq_ignore_ascii_case(
                crate::acp::orchestrator_mcp::BUILTIN_ORCHESTRATOR_MCP_ID,
            )
        {
            return Err(AppError::Validation(format!(
                "Il server MCP '{trimmed}' è built-in e non può essere eliminato."
            )));
        }
        let updated = {
            let mut guard = self
                .mcp_servers
                .lock()
                .map_err(|_| AppError::State("mutex mcp_servers corrotto".into()))?;
            guard.retain(|s| s.id != trimmed);
            guard.clone()
        };
        self.persist_mcp_servers(&updated)?;
        Ok(updated)
    }

    pub fn skills_dir(&self) -> Option<PathBuf> {
        self.skills_dir.clone()
    }

    pub fn mascots_dir(&self) -> Option<PathBuf> {
        self.mascots_dir.clone()
    }

    pub fn mascots_overview(&self) -> AppResult<MascotsOverview> {
        let dir = self.mascots_dir.clone().unwrap_or_default();
        let active_id = self
            .settings
            .lock()
            .map(|g| {
                let id = g.active_mascot.trim();
                if id.is_empty() {
                    DEFAULT_MASCOT_ID.to_string()
                } else {
                    id.to_string()
                }
            })
            .map_err(|_| AppError::State("mutex settings corrotto".into()))?;
        Ok(list_mascot_files(&dir, &active_id))
    }

    pub fn get_mascot(&self, id: &str) -> AppResult<MascotDefinition> {
        let dir = self.mascots_dir.clone().unwrap_or_default();
        get_mascot_file(&dir, id).map_err(AppError::Validation)
    }

    pub fn save_mascot(
        &self,
        def: MascotDefinition,
        must_not_exist: bool,
        require_full_animations: bool,
    ) -> AppResult<MascotsOverview> {
        let dir = self.mascots_dir.clone().unwrap_or_default();
        save_mascot_file_with_options(&dir, def, must_not_exist, require_full_animations)
            .map_err(AppError::Validation)?;
        self.mascots_overview()
    }

    pub fn save_3d_mascot_bundle(
        &self,
        def: MascotDefinition,
        glb_source_path: &std::path::Path,
        must_not_exist: bool,
    ) -> AppResult<MascotsOverview> {
        let dir = self.mascots_dir.clone().unwrap_or_default();
        save_3d_mascot_bundle_file(&dir, def, glb_source_path, must_not_exist)
            .map_err(AppError::Validation)?;
        self.mascots_overview()
    }

    pub fn read_mascot_model_glb(&self, id: &str) -> AppResult<Vec<u8>> {
        let dir = self.mascots_dir.clone().unwrap_or_default();
        read_mascot_model_glb_file(&dir, id).map_err(AppError::Validation)
    }

    pub fn set_active_mascot(&self, id: &str) -> AppResult<MascotsOverview> {
        let target_id = id.trim();
        let dir = self.mascots_dir.clone().unwrap_or_default();
        let found = get_mascot_file(&dir, target_id).map_err(AppError::Validation)?;
        let next_settings = {
            let mut guard = self
                .settings
                .lock()
                .map_err(|_| AppError::State("mutex settings corrotto".into()))?;
            guard.active_mascot = found.id;
            guard.clone()
        };
        self.persist_settings(&next_settings)?;
        self.mascots_overview()
    }

    pub fn delete_mascot(&self, id: &str) -> AppResult<MascotsOverview> {
        let dir = self.mascots_dir.clone().unwrap_or_default();
        let deleted = delete_mascot_file(&dir, id).map_err(AppError::Validation)?;
        let next_settings = {
            let mut guard = self
                .settings
                .lock()
                .map_err(|_| AppError::State("mutex settings corrotto".into()))?;
            if guard.active_mascot.eq_ignore_ascii_case(&deleted.id) {
                guard.active_mascot = DEFAULT_MASCOT_ID.to_string();
                Some(guard.clone())
            } else {
                None
            }
        };
        if let Some(ref settings) = next_settings {
            self.persist_settings(settings)?;
        }
        self.mascots_overview()
    }

    pub fn skills_overview(&self) -> AppResult<SkillsOverview> {
        let dir = self.skills_dir.clone().unwrap_or_default();
        let extra_dirs = self
            .extra_skill_dirs
            .lock()
            .map(|g| g.clone())
            .map_err(|_| AppError::State("mutex extra_skill_dirs corrotto".into()))?;
        let disabled = self
            .disabled_skills
            .lock()
            .map(|g| g.clone())
            .map_err(|_| AppError::State("mutex disabled_skills corrotto".into()))?;
        let skills = discover_skills(&dir, &extra_dirs, &disabled);
        Ok(SkillsOverview {
            skills_dir: dir.to_string_lossy().into_owned(),
            extra_dirs,
            skills,
        })
    }

    pub fn set_skill_enabled(&self, id: &str, enabled: bool) -> AppResult<SkillsOverview> {
        let key = id.trim().to_string();
        if key.is_empty() {
            return Err(AppError::Validation("ID skill non valido.".into()));
        }
        let updated = {
            let mut guard = self
                .disabled_skills
                .lock()
                .map_err(|_| AppError::State("mutex disabled_skills corrotto".into()))?;
            if enabled {
                guard.retain(|s| !s.eq_ignore_ascii_case(&key));
            } else if !guard.iter().any(|s| s.eq_ignore_ascii_case(&key)) {
                guard.push(key);
            }
            guard.clone()
        };
        self.persist_skills_prefs(Some(&updated), None)?;
        self.skills_overview()
    }

    pub fn add_extra_skill_dir(&self, raw_dir: &str) -> AppResult<SkillsOverview> {
        let trimmed = raw_dir.trim();
        if trimmed.is_empty() {
            return Err(AppError::Validation("Inserisci il percorso di una cartella.".into()));
        }
        let path = PathBuf::from(trimmed);
        if !path.is_absolute() {
            return Err(AppError::Validation(
                "Inserisci un percorso assoluto per la cartella skills.".into(),
            ));
        }
        let normalized = normalize_dir_string(trimmed);
        let updated = {
            let mut guard = self
                .extra_skill_dirs
                .lock()
                .map_err(|_| AppError::State("mutex extra_skill_dirs corrotto".into()))?;
            if !guard.iter().any(|d| normalize_dir_string(d) == normalized) {
                guard.push(normalized);
            }
            guard.clone()
        };
        self.persist_skills_prefs(None, Some(&updated))?;
        self.skills_overview()
    }

    pub fn remove_extra_skill_dir(&self, raw_dir: &str) -> AppResult<SkillsOverview> {
        let normalized = normalize_dir_string(raw_dir.trim());
        let updated = {
            let mut guard = self
                .extra_skill_dirs
                .lock()
                .map_err(|_| AppError::State("mutex extra_skill_dirs corrotto".into()))?;
            guard.retain(|d| normalize_dir_string(d) != normalized);
            guard.clone()
        };
        self.persist_skills_prefs(None, Some(&updated))?;
        self.skills_overview()
    }

    pub fn delete_skill(&self, id: &str) -> AppResult<SkillsOverview> {
        let dir = self.skills_dir.clone().unwrap_or_default();
        let extra_dirs = self
            .extra_skill_dirs
            .lock()
            .map(|g| g.clone())
            .map_err(|_| AppError::State("mutex extra_skill_dirs corrotto".into()))?;
        let disabled = self
            .disabled_skills
            .lock()
            .map(|g| g.clone())
            .map_err(|_| AppError::State("mutex disabled_skills corrotto".into()))?;
        let skills = discover_skills(&dir, &extra_dirs, &disabled);
        let deleted =
            delete_user_skill(&skills, &dir, &extra_dirs, id).map_err(AppError::Validation)?;
        self.cleanup_disabled_skill(&deleted.id, &deleted.name)?;
        self.skills_overview()
    }

    pub fn cleanup_disabled_skill(&self, id: &str, name: &str) -> AppResult<()> {
        let updated_disabled = {
            let mut guard = self
                .disabled_skills
                .lock()
                .map_err(|_| AppError::State("mutex disabled_skills corrotto".into()))?;
            let before = guard.len();
            guard.retain(|s| !s.eq_ignore_ascii_case(id) && !s.eq_ignore_ascii_case(name));
            if guard.len() != before {
                Some(guard.clone())
            } else {
                None
            }
        };
        if let Some(ref updated) = updated_disabled {
            self.persist_skills_prefs(Some(updated), None)?;
        }
        Ok(())
    }

    fn persist_skills_prefs(
        &self,
        disabled_skills: Option<&[String]>,
        extra_skill_dirs: Option<&[String]>,
    ) -> AppResult<()> {
        self.update_config_file(|cfg| {
            if let Some(disabled) = disabled_skills {
                cfg.disabled_skills = disabled.to_vec();
            }
            if let Some(extra) = extra_skill_dirs {
                cfg.extra_skill_dirs = extra.to_vec();
            }
        })
    }

    fn persist_mcp_servers(&self, servers: &[McpServerConfig]) -> AppResult<()> {
        self.update_config_file(|cfg| {
            cfg.mcp_servers = servers.to_vec();
        })
    }

    pub fn get_stt_config(&self) -> AppResult<SttConfig> {
        self.stt_config
            .lock()
            .map(|g| g.clone())
            .map_err(|_| AppError::State("mutex stt_config corrotto".into()))
    }

    pub fn update_stt_config(&self, config: SttConfig) -> AppResult<SttConfig> {
        if config.backend != crate::stt::SttBackendKind::Disabled {
            crate::stt::validate_stt_config(&config)?;
        }
        let next = {
            let mut guard = self
                .stt_config
                .lock()
                .map_err(|_| AppError::State("mutex stt_config corrotto".into()))?;
            *guard = config.clone();
            guard.clone()
        };
        let to_save = next.clone();
        self.update_config_file(|cfg| {
            cfg.stt = to_save;
        })?;
        Ok(next)
    }

    pub fn toggle_pause_hover(&self) -> AppResult<DrawerSettings> {
        let mut next = self.get_settings()?;
        next.pause_hover = !next.pause_hover;
        self.update_settings(next)
    }
}

fn normalize_dir_string(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() <= 1 {
        return trimmed.to_string();
    }
    let stripped = trimmed.trim_end_matches(['/', '\\']);
    if stripped.is_empty() {
        trimmed.chars().next().map(|c| c.to_string()).unwrap_or_default()
    } else if stripped.len() == 2 && stripped.ends_with(':') {
        // Windows drive root (e.g. "C:\")
        format!("{stripped}\\")
    } else {
        stripped.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn width_percent_validation_accepts_35_to_70() {
        for valid in [MIN_DRAWER_WIDTH_PERCENT, 65, MAX_DRAWER_WIDTH_PERCENT] {
            let settings = DrawerSettings {
                width_percent: valid,
                ..DrawerSettings::default()
            };
            assert!(
                settings.validate().is_ok(),
                "width_percent={valid} dovrebbe essere valido"
            );
        }

        for invalid in [MIN_DRAWER_WIDTH_PERCENT - 1, MAX_DRAWER_WIDTH_PERCENT + 1] {
            let settings = DrawerSettings {
                width_percent: invalid,
                ..DrawerSettings::default()
            };
            assert!(
                settings.validate().is_err(),
                "width_percent={invalid} dovrebbe essere rifiutato"
            );
        }
    }

    #[test]
    fn set_fullscreen_suppressed_emits_only_on_change() {
        let state = AppState::default();
        assert!(state.set_fullscreen_suppressed(false).unwrap().is_none());
        let entered = state
            .set_fullscreen_suppressed(true)
            .unwrap()
            .expect("should emit on transition to true");
        assert!(entered.is_fullscreen_suppressed);
        assert!(state.set_fullscreen_suppressed(true).unwrap().is_none());
        let exited = state
            .set_fullscreen_suppressed(false)
            .unwrap()
            .expect("should emit on transition to false");
        assert!(!exited.is_fullscreen_suppressed);
    }

    #[test]
    fn temp_chat_dirs_track_untrack_and_cleanup_unused() {
        let base = std::env::temp_dir().join(format!(
            "roomie-temp-hist-cleanup-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&base).expect("mkdir test base");
        let temp_history_file = base.join("history.json");
        let state = AppState {
            temp_history_file: Some(temp_history_file.clone()),
            ..AppState::default()
        };

        let untracked = state.create_temp_chat_dir().expect("create untracked");
        let saved_active = state.create_temp_chat_dir().expect("create saved active");
        let unused_empty = state.create_temp_chat_dir().expect("create unused empty");
        let untracked_path = PathBuf::from(&untracked);
        let saved_active_path = PathBuf::from(&saved_active);
        let unused_empty_path = PathBuf::from(&unused_empty);

        state
            .save_temp_history(&[serde_json::json!({
                "id": "temp-active",
                "title": "Saved temp chat",
                "temporary": true,
                "tempCwd": saved_active,
                "cwd": saved_active,
                "messages": [{ "id": "m1", "role": "user", "content": "hi" }]
            })])
            .expect("save temp history");

        state.untrack_temp_chat_dir(&untracked).expect("untrack");
        state.cleanup_unused_temp_chat_dirs();

        assert!(untracked_path.is_dir(), "untracked dir must survive");
        assert!(saved_active_path.is_dir(), "saved temp chat dir must survive");
        assert!(!unused_empty_path.exists(), "unused empty dir must be cleaned up");

        let _ = crate::context::cleanup_temp_chat_dir(&untracked_path);
        let _ = crate::context::cleanup_temp_chat_dir(&saved_active_path);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn temp_history_roundtrip_and_prunes_missing_folders() {
        let base = std::env::temp_dir().join(format!(
            "roomie-temp-hist-prune-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&base).expect("mkdir test base");
        let temp_history_file = base.join("history.json");
        let state = AppState {
            temp_history_file: Some(temp_history_file.clone()),
            ..AppState::default()
        };

        let dir1 = state.create_temp_chat_dir().expect("create dir1");
        let dir2 = state.create_temp_chat_dir().expect("create dir2");
        let dir1_path = PathBuf::from(&dir1);
        let dir2_path = PathBuf::from(&dir2);

        state
            .save_temp_history(&[
                serde_json::json!({
                    "id": "t1",
                    "temporary": true,
                    "tempCwd": dir1,
                    "cwd": dir1,
                    "messages": [{ "id": "m1", "role": "user", "content": "one" }]
                }),
                serde_json::json!({
                    "id": "t2",
                    "temporary": true,
                    "tempCwd": dir2,
                    "cwd": dir2,
                    "messages": [{ "id": "m2", "role": "user", "content": "two" }]
                }),
                serde_json::json!({
                    "id": "t-empty",
                    "temporary": true,
                    "tempCwd": dir1,
                    "cwd": dir1,
                    "messages": []
                }),
                serde_json::json!({
                    "id": "regular",
                    "temporary": false,
                    "cwd": dir1,
                    "messages": [{ "id": "m3", "role": "user", "content": "three" }]
                }),
            ])
            .expect("save temp history");

        let loaded = state.load_temp_history().expect("load temp history");
        assert_eq!(loaded.len(), 2);

        // Remove dir1 externally -> load_temp_history drops t1 and rewrites file.
        crate::context::cleanup_temp_chat_dir(&dir1_path).expect("remove dir1");
        let loaded_after_one = state.load_temp_history().expect("load after removing dir1");
        assert_eq!(loaded_after_one.len(), 1);
        assert_eq!(
            loaded_after_one[0].get("id").and_then(|v| v.as_str()),
            Some("t2")
        );

        // Remove dir2 externally -> load_temp_history returns empty and removes file.
        crate::context::cleanup_temp_chat_dir(&dir2_path).expect("remove dir2");
        let loaded_after_two = state.load_temp_history().expect("load after removing dir2");
        assert!(loaded_after_two.is_empty());
        assert!(!temp_history_file.exists());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn save_history_filters_out_temporary_sessions() {
        let base = std::env::temp_dir().join(format!(
            "roomie-drawer-history-test-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&base).expect("mkdir test base");
        let history_file = base.join("history.json");
        let state = AppState {
            history_file: Some(history_file.clone()),
            ..AppState::default()
        };

        let items = vec![
            serde_json::json!({
                "id": "persist-1",
                "title": "Saved chat",
                "temporary": false,
                "messages": [{ "id": "m1", "role": "user", "content": "hi" }]
            }),
            serde_json::json!({
                "id": "temp-1",
                "title": "Temp chat",
                "temporary": true,
                "messages": [{ "id": "m2", "role": "user", "content": "secret" }]
            }),
        ];
        state.save_history(&items).expect("save history");
        let loaded = state.load_history().expect("load history");
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].get("id").and_then(|v| v.as_str()), Some("persist-1"));

        let _ = std::fs::remove_dir_all(&base);
    }
}
