//! Registry degli adapter ACP v1 in ordine di priorità v1:
//! 1. `opencode` (`opencode acp`)
//! 2. `agy` (`agy acp`)
//! 3. `codex` (`codex-acp` / configurabile)
//! 4. `claude_code` (`claude-agent-acp`)
//! 5. `custom` (adapter ACP v1 generico configurabile)

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use crate::acp::types::{CustomAdapterConfig, HarnessDescriptor};
use crate::error::AppResult;
use crate::platform;

pub mod agy;
pub mod claude_code;
pub mod codex;
pub mod custom;
pub mod opencode;

/// Specifica di spawn per un subprocess ACP v1 (JSON-RPC su stdio).
#[derive(Debug, Clone)]
pub struct SpawnSpec {
    pub command: String,
    pub args: Vec<String>,
    /// Variabili d'ambiente effimere del solo subprocess figlio (mai loggate in chiaro).
    pub env: BTreeMap<String, String>,
    pub cwd: Option<String>,
}

/// Contesto runtime passato agli adapter al momento dello spawn o dell'handoff.
#[derive(Debug, Clone)]
pub struct AdapterContext {
    pub opencode_db_path: String,
    pub opencode_config_content: Option<String>,
    /// Variabili d'ambiente effimere contenenti segreti risolti dal keyring OS.
    pub ephemeral_secret_env: BTreeMap<String, String>,
}

/// Contratto comune per ogni harness ACP v1 supportato da `roomie`.
pub trait HarnessAdapter: Send + Sync {
    fn id(&self) -> &str;
    fn display_name(&self) -> &str;
    fn priority(&self) -> u8;
    fn supports_custom_models(&self) -> bool {
        false
    }
    fn auth_hint(&self) -> Option<&str> {
        None
    }

    fn descriptor(&self) -> HarnessDescriptor;
    fn spawn_spec(&self, ctx: &AdapterContext, cwd: &Path) -> AppResult<SpawnSpec>;

    /// Comando CLI per riprendere la sessione in un terminale esterno (handoff).
    fn resume_command(&self, ctx: &AdapterContext, session_id: &str) -> String;
}

/// Costruisce il registry ordinato degli adapter v1 più eventuali adapter custom.
pub fn build_default_registry(custom_adapters: &[CustomAdapterConfig]) -> Vec<Box<dyn HarnessAdapter>> {
    let mut adapters: Vec<Box<dyn HarnessAdapter>> = vec![
        Box::new(opencode::OpenCodeAdapter),
        Box::new(agy::AgyAdapter),
        Box::new(codex::CodexAdapter),
        Box::new(claude_code::ClaudeCodeAdapter),
    ];

    for cfg in custom_adapters {
        adapters.push(Box::new(custom::CustomAcpAdapter::new(cfg.clone())));
    }

    adapters
}

/// Risolve il percorso reale di un eseguibile cercando prima in `PATH`
/// e poi nelle directory comuni degli harness (`~/.opencode/bin`, `~/.local/bin`, ecc.).
pub fn resolve_binary(command: &str) -> Option<PathBuf> {
    let trimmed = command.trim();
    if trimmed.is_empty() {
        return None;
    }

    let direct = Path::new(trimmed);
    if direct.is_absolute() || trimmed.contains('/') || trimmed.contains('\\') {
        return direct.is_file().then(|| direct.to_path_buf());
    }

    let names = platform::executable_candidates(trimmed);
    let mut search_dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|raw| std::env::split_paths(&raw).collect())
        .unwrap_or_default();

    for extra in platform::extra_binary_search_dirs() {
        if !search_dirs.contains(&extra) {
            search_dirs.push(extra);
        }
    }

    for dir in search_dirs {
        for name in &names {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    None
}
