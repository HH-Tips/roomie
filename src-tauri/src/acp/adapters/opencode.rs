use std::collections::BTreeMap;
use std::path::Path;

use serde_json::{json, Value};

use crate::acp::adapters::{AdapterContext, HarnessAdapter, SpawnSpec};
use crate::acp::types::{
    AdapterConnectionState, AgentCapabilities, AuthMethod, HarnessDescriptor, SessionCapabilities,
};
use crate::error::{AppError, AppResult};

/// Regole `permission` iniettate in `OPENCODE_CONFIG_CONTENT` per delegare a `roomie`
/// le richieste di conferma su azioni mutanti/esterne via `session/request_permission`.
///
/// Il profilo utente (`Ask` / `Auto-Edit` / `Full-Auto`) resta così dinamico lato client
/// (`evaluate_permission_policy`) senza dover riavviare `opencode acp`.
pub fn ensure_opencode_permission_delegation(raw_json: Option<&str>) -> String {
    let mut root = raw_json
        .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| {
            json!({
                "$schema": "https://opencode.ai/config.json"
            })
        });

    if let Some(obj) = root.as_object_mut() {
        let perm_entry = obj.entry("permission").or_insert_with(|| json!({}));
        if !perm_entry.is_object() {
            *perm_entry = json!({});
        }
        if let Some(perm_map) = perm_entry.as_object_mut() {
            for key in [
                "edit",
                "bash",
                "webfetch",
                "external_directory",
                "doom_loop",
            ] {
                perm_map.entry(key).or_insert_with(|| json!("ask"));
            }
        }
    }

    serde_json::to_string(&root).unwrap_or_else(|_| {
        r#"{"$schema":"https://opencode.ai/config.json","permission":{"edit":"ask","bash":"ask","webfetch":"ask","external_directory":"ask","doom_loop":"ask"}}"#
            .to_string()
    })
}

/// Harness primario #1 e runtime sottostante automatico per tutti i modelli API custom o locali.
///
/// Invarianti:
/// - `OPENCODE_DB` è sempre puntato al percorso assoluto dedicato `opencode-roomie.db`.
/// - La configurazione globale `~/.config/opencode/` e `auth.json` restano condivisi.
/// - I modelli custom vengono iniettati via `OPENCODE_CONFIG_CONTENT` con placeholder `{env:VAR_NAME}`.
pub struct OpenCodeAdapter;

impl HarnessAdapter for OpenCodeAdapter {
    fn id(&self) -> &str {
        "opencode"
    }

    fn display_name(&self) -> &str {
        "OpenCode"
    }

    fn priority(&self) -> u8 {
        1
    }

    fn supports_custom_models(&self) -> bool {
        true
    }

    fn auth_hint(&self) -> Option<&str> {
        Some("opencode-login or custom API provider from the roomie keyring")
    }

    fn descriptor(&self) -> HarnessDescriptor {
        HarnessDescriptor {
            id: self.id().into(),
            display_name: self.display_name().into(),
            priority: self.priority(),
            command: "opencode".into(),
            args: vec!["acp".into()],
            supports_custom_models: true,
            state: AdapterConnectionState::Stopped,
            available: false,
            resolved_binary: None,
            auth_hint: self.auth_hint().map(str::to_string),
            capabilities: AgentCapabilities {
                protocol_version: 1,
                agent_name: Some("opencode".into()),
                agent_version: None,
                supports_images: true,
                supports_mcp_http: false,
                session: SessionCapabilities {
                    load_session: true,
                    resume: true,
                    list: true,
                    close: true,
                    delete: true,
                    title: true,
                    fork: true,
                },
                auth_methods: vec![AuthMethod {
                    id: "opencode-login".into(),
                    name: "OpenCode Login".into(),
                    kind: "terminal-auth".into(),
                    description: Some("Shared authentication with OpenCode CLI".into()),
                    command: Some("opencode auth login".into()),
                }],
            },
        }
    }

    fn spawn_spec(&self, ctx: &AdapterContext, cwd: &Path) -> AppResult<SpawnSpec> {
        if ctx.opencode_db_path.trim().is_empty() {
            return Err(AppError::Acp(
                "OPENCODE_DB obbligatorio mancante per isolamento SQLite di OpenCode".into(),
            ));
        }

        let db_path = Path::new(&ctx.opencode_db_path);
        if !db_path.is_absolute() {
            return Err(AppError::Validation(
                "OPENCODE_DB deve essere un percorso assoluto".into(),
            ));
        }
        if let Some(parent) = db_path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }

        let mut env = BTreeMap::new();
        // Variabili d'ambiente effimere del solo subprocess figlio con API key dal keyring OS.
        for (key, value) in &ctx.ephemeral_secret_env {
            env.insert(key.clone(), value.clone());
        }

        // Isolamento DB SQLite obbligatorio (inserito dopo le env effimere per evitare override).
        env.insert("OPENCODE_DB".into(), ctx.opencode_db_path.clone());

        // Iniezione modelli API custom + delega permessi a `roomie` via OPENCODE_CONFIG_CONTENT
        // (solo placeholder {env:...}, zero modifiche a ~/.config/opencode/).
        let config_json =
            ensure_opencode_permission_delegation(ctx.opencode_config_content.as_deref());
        env.insert("OPENCODE_CONFIG_CONTENT".into(), config_json);

        Ok(SpawnSpec {
            command: "opencode".into(),
            args: vec!["acp".into()],
            env,
            cwd: Some(cwd.to_string_lossy().into_owned()),
        })
    }

    fn resume_command(&self, ctx: &AdapterContext, session_id: &str) -> String {
        // Includere esplicitamente OPENCODE_DB="<percorso_assoluto>" come richiesto da SPECS.md.
        crate::platform::format_opencode_resume_command(&ctx.opencode_db_path, session_id)
    }
}
