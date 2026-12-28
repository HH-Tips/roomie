//! Bridge MCP locale built-in (`roomie-skills`) per esporre e gestire le Agent Skills (`SKILL.md`)
//! agli agenti ACP v1 e a OpenCode (`list_skills`, `read_skill`, `create_skill`, `update_skill`, `delete_skill`).
//!
//! Supporta sia:
//! - **MCP Streamable HTTP** (`POST http://127.0.0.1:<port>/mcp`, `Authorization: Bearer <token>`)
//!   per gli harness che annunciano `mcpCapabilities.http: true` e per `OPENCODE_CONFIG_CONTENT`.
//! - **MCP stdio** tramite lo shim `roomie --mcp-skills-server`.
//!
//! Invarianti di sicurezza:
//! - Bind esclusivo su `127.0.0.1:0` con token effimero generato a runtime.
//! - Le skill built-in di `roomie` (`source == "builtin"`) sono in sola lettura e non modificabili.
//! - Nessun accesso fuori dalle cartelle skill autorizzate (controllo `canonicalize` + `starts_with`).
//! - Nessuna modifica silenziosa alle cartelle globali degli altri harness.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::acp::mcp_http::{
    constant_time_eq, extract_bearer_token, serve_bridge_connection, spawn_loopback_listener,
};
use crate::acp::types::{McpServerConfig, McpServerTransport, BUILTIN_SCREEN_MCP_ID};
use crate::error::AppResult;
use crate::mascot::{
    apply_mascot_patch, validate_mascot_id, MascotDeleteRequestPayload, MascotDefinition,
    MascotsOverview, BIT_MASCOT_ID, CORE_3D_CLIP_KEYS, DEFAULT_GRID_SIZE, DEFAULT_MASCOT_ID,
    MASCOT_KIND_2D, MASCOT_KIND_3D, MASCOT_SOURCE_BUILTIN, MASCOT_SOURCE_CUSTOM,
    REQUIRED_MASCOT_ANIMATION_KEYS,
};

pub const MCP_SKILLS_SERVER_FLAG: &str = "--mcp-skills-server";
pub const BUILTIN_SKILLS_MCP_ID: &str = "roomie-skills";
pub const ENV_SKILLS_MCP_ADDR: &str = "ROOMIE_SKILLS_MCP_ADDR";
pub const ENV_SKILLS_MCP_TOKEN: &str = "ROOMIE_SKILLS_MCP_TOKEN";
pub const SKILL_DELETE_REQUEST_EVENT: &str = "roomie://skill-delete-request";
pub const MCP_SAVE_REQUEST_EVENT: &str = "roomie://mcp-save-request";
pub const MCP_DELETE_REQUEST_EVENT: &str = "roomie://mcp-delete-request";
pub const ASK_USER_QUESTION_EVENT: &str = "roomie://ask-user-question";
pub const SKILLS_UPDATED_EVENT: &str = "roomie://skills-updated";
pub const MCP_SERVERS_UPDATED_EVENT: &str = "roomie://mcp-servers-updated";

pub const SKILL_SOURCE_BUILTIN: &str = "builtin";
pub const SKILL_SOURCE_ROOMIE: &str = "roomie";
pub const SKILL_SOURCE_EXTRA: &str = "extra";

pub const BUILTIN_SKILL_CREATOR_ID: &str = "skill-creator";
pub const BUILTIN_SKILL_MCP_MANAGER_ID: &str = "mcp-manager";
pub const BUILTIN_SKILL_MASCOT_DESIGNER_ID: &str = "mascot-designer";

const BUILTIN_SKILL_CREATOR_MD: &str = r#"---
name: skill-creator
description: Creates, updates, or deletes user roomie Agent Skills (cannot modify or delete built-in roomie skills).
---

# Skill Creator (Roomie)

Use this skill whenever the user asks you to create a new skill, edit/update an existing skill, or delete a user skill in **roomie**.

## Rules

1. **Never modify or delete built-in skills:** Skills with `source: "builtin"` (or `readOnly: true`, including `skill-creator` and `mcp-manager`) are managed by roomie and are strictly read-only. If the user asks to modify or delete one, politely explain it cannot be edited or removed and offer to create a new custom skill instead.
2. **Inspect first:** Call `list_skills` (and `read_skill` when editing) before creating, updating, or deleting a skill so you avoid ID collisions, preserve existing structure, and target the right skill.
3. **Valid slug ID:** For new skills, use a lowercase kebab-case `id` containing only ASCII letters, digits, `-`, or `_` (e.g. `git-commit-helper`, `api-debugger`).
4. **Standard `SKILL.md` format:** Always start `content` with YAML frontmatter containing `name` and a concise, action-oriented `description` explaining *when* the agent should use the skill:

```markdown
---
name: my-skill-name
description: Concise description of what this skill does and when to use it.
---

# My Skill Name

Clear, step-by-step instructions for the agent.
```

5. **Manage skills through MCP tools:**
   - Use **`create_skill`** (`{ "id": "<slug>", "content": "<full SKILL.md>" }`) to create a new skill in roomie's skills directory.
   - Use **`update_skill`** (`{ "id": "<id-or-name>", "content": "<updated content>", "file": "<optional relative file>" }`) to update an existing user skill (`SKILL.md` or a companion relative file inside that skill's folder).
   - Use **`delete_skill`** (`{ "id": "<id-or-name>" }`) to delete an existing user skill directory (`SKILL.md` and any companion files inside it). roomie will always show the user a confirmation modal with the skill's name and description before removing it. Only call `delete_skill` when the user asks to remove a skill.
   - Keep instructions focused, practical, and free of hardcoded secrets or API keys.
"#;

const BUILTIN_SKILL_MCP_MANAGER_MD: &str = r#"---
name: mcp-manager
description: Adds, updates, enables/disables, or deletes user MCP servers in roomie without restarting (never built-in roomie MCP servers).
---

# MCP Server Manager (Roomie)

Use this skill whenever the user asks you to add, edit, enable/disable, or remove an MCP server in **roomie**.

## Rules

1. **Never modify, disable, or delete built-in MCP servers:** Built-in roomie MCP servers are strictly reserved and managed by roomie (`readOnly: true`, `source: "builtin"`):
   - `roomie-screen` (`capture_screen`)
   - `roomie-skills` (`list_skills`, `read_skill`, `create_skill`, `update_skill`, `delete_skill`, `list_mcp_servers`, `save_mcp_server`, `set_mcp_server_enabled`, `delete_mcp_server`)
   If the user asks to modify, disable, or remove a built-in MCP server, politely explain it cannot be changed or deleted.
2. **Use the MCP tools (do not edit `config.toml` manually):** Always manage user MCP servers through the `roomie-skills` MCP tools so changes are validated, persisted, and applied immediately to new sessions without restarting roomie.
3. **Inspect first:** Call `list_mcp_servers` before adding, updating, toggling, or deleting a server so you avoid ID collisions, preserve existing fields, and target the right server ID.
4. **Never store secrets in plaintext:** Do not pass raw API keys, bearer tokens, or passwords in `env` or `headers`. Use `{env:VAR_NAME}` placeholders and remind the user to export the variable in their environment.
5. **User confirmation required for changes:** Both `save_mcp_server` (which can register `stdio` commands or `http` endpoints) and `delete_mcp_server` show an explicit confirmation modal to the user before applying changes. If the target server ID is ambiguous, clarify with the user first.

## Available Tools

- **`list_mcp_servers`** (`{}`)
  Lists built-in and user MCP servers with `id`, `transport`, `enabled`, `source`, `readOnly`, and connection fields.
- **`save_mcp_server`**
  Creates or updates a user MCP server (`id` must contain only ASCII letters, digits, `-`, or `_`, and must not be `roomie-screen` or `roomie-skills`).
  - For **`stdio`**:
    ```json
    {
      "id": "filesystem",
      "transport": "stdio",
      "enabled": true,
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/path/to/dir"],
      "env": { "API_KEY": "{env:MY_API_KEY}" }
    }
    ```
  - For **`http`**:
    ```json
    {
      "id": "remote-docs",
      "transport": "http",
      "enabled": true,
      "url": "https://mcp.example.com/mcp",
      "headers": { "Authorization": "Bearer {env:MY_MCP_TOKEN}" }
    }
    ```
- **`set_mcp_server_enabled`** (`{ "id": "<server-id>", "enabled": true | false }`)
  Enables or disables an existing user MCP server without deleting it.
- **`delete_mcp_server`** (`{ "id": "<server-id>" }`)
  Removes an existing user MCP server.

## After Editing

1. Inform the user that **no restart is needed**: changes are immediately saved and will apply automatically to **new sessions** (existing open sessions keep the MCP servers they started with).
2. Note that `http` MCP servers are forwarded over ACP only to harnesses that advertise `mcpCapabilities.http: true` (and to OpenCode as `type: "remote"`).
"#;

const BUILTIN_SKILL_MASCOT_DESIGNER_MD: &str = r##"---
name: mascot-designer
description: Designs and manages roomie 2D and 3D mascot bundles (appearance + animations for every roomie emotion and state).
---

# Mascot Designer (Roomie)

Use this skill whenever the user asks you to view, switch, customize, create a variant of, design from scratch, update, or delete **roomie**'s mascot.

## Core Rule: Every Mascot Is a Complete Bundle (Appearance + Animations)

**Never create a static mascot.** Every mascot created in roomie — **both 2D and 3D** — MUST be authored as a complete bundle containing:

1. **Appearance** (2D pixel-art layers or 3D glTF 2.0 `.glb` model), **AND**
2. **Animations for every emotion and state in roomie (all 15 canonical keys)**.

### Canonical 15 Emotion & State Keys

**6 Chat Emotions** (triggered by `:emotion:` tokens in replies):
- `happy` — joyful bounce, bright smile / upbeat arcs
- `sad` — slumped droop, downcast eyes
- `cry` — trembling shake, falling tears
- `surprised` — crisp pop/jump, wide eyes / `O` mouth
- `confused` — curious head tilt, asymmetric eyes
- `love` — gentle buoyant float, heart eyes / warm glow

**9 Operational & Expression States:**
- `idle` — calm continuous breathing loop
- `blink` — quick non-looping eye blink overlay
- `thinking` — subtle thoughtful float / upward glance
- `tool_call` — focused rhythmic nod / working gesture
- `listening` — attentive pulse while recording voice input
- `permission` — clear alert pop when awaiting approval
- `full_auto` — energetic high-visibility vibrate/pulse (autonomous mode)
- `done` — crisp celebratory non-looping hop on completion
- `error` — sharp horizontal shake on failure

### Allowed Motion Presets (2D `motion` & 3D `fallbackMotion`)

`none`, `breathe`, `hop`, `wobble`, `shake`, `float`, `pulse`, `droop`, `tilt`, `nod`, `pop`, `vibrate`

## Mascot Categories: 2D vs 3D

Every mascot returned by `list_mascots` has a `kind` field:

- **3D Mascots (`kind: "3d"`):**
  - Built-in **`default` / Roomie** is **read-only** (cannot be cloned with `baseId`, edited, or deleted).
  - Custom 3D bundles are stored in `<mascots_dir>/<id>/` containing `manifest.json` and `model.glb` (max 16 MB).
  - You can create, update (manifest and/or `.glb`), activate, and delete (with user confirmation modal) custom 3D bundles.
- **2D Mascots (`kind: "2d"`):**
  - Built-in **`bit` / Bit** is **read-only**, but **can** be cloned as a variant using `"baseId": "bit"` (inheriting its 15-key animation bundle).
  - Custom 2D bundles are stored in `<mascots_dir>/<id>.json` and can be created from scratch or from a 2D `baseId`, updated, activated, and deleted (with user confirmation modal).

## Rules

1. **Never modify or delete built-in mascots (`default` / Roomie 3D and `bit` / Bit 2D):** Both are `source: "builtin"`, `readOnly: true`. Never pass `"baseId": "default"`.
2. **Inspect first:** Call `list_mascots` (and `get_mascot` when cloning or editing) to avoid ID collisions and check existing `kind`, geometry, and animation clips.
3. **Valid slug ID:** Lowercase ASCII letters, digits, `-`, or `_`, starting with a letter or digit (e.g. `cat-bit`, `astro-bot`). Cannot be `default` or `bit`.
4. **Always supply all 15 animation keys** on every newly created 2D or 3D mascot. `create_mascot` enforces this strictly and rejects incomplete bundles.
5. **Confirmations:** `delete_mascot` always shows a confirmation modal before removal. If the deleted mascot was active, roomie falls back to `default` (Roomie 3D).

## Authoring a 2D Bundle (`kind: "2d"`)

Provide safe declarative JSON rectangles (`PixelRect[]`) on a square grid (`gridSize`: 16–32, default `20`):
- Each rect: `{ "x": number, "y": number, "w": number, "h": number, "fill": string, "opacity"?: number }`
- Allowed `fill` values: hex (`#RGB`, `#RRGGBB`, `#RRGGBBAA`) or dynamic harness tokens **`$accent`** / **`$accentDark`**.
- Layers:
  - `body`: base silhouette, face, accessories behind eyes (required, non-empty).
  - `eyes`: optional map of expression keys (`idle`, `blink`, `happy`, `poke`, `surprised`, `sad`, `cry`, `confused`, `love`, `thinking`, `toolCall`, `listening`, `permission`, `fullAuto`, `done`, `error`) to `PixelRect[]`.
  - `front`: optional accessories drawn in front of eyes.
  - `useDefaultOverlays` (default `true`): keeps status icons (thinking dots, permission `!`, listening waves, hearts, tears).
- **`animations` (all 15 keys required when creating from scratch):**
  Each entry:
  ```json
  {
    "motion": "hop",
    "durationMs": 900,
    "intensity": 1.1,
    "loop": true,
    "frames": [ [ { "x": 6, "y": 8, "w": 2, "h": 2, "fill": "#6ee7b7" } ] ],
    "frameDurationMs": 220,
    "replaceEyes": false
  }
  ```
  - `durationMs`: `120–6000`, `intensity`: `0.2–2.5`, `loop`: boolean.
  - Optional `frames`: `1–8` pixel-art frames (each up to 64 rects) to animate expressions/props, with `frameDurationMs` (`80–2000`). Set `replaceEyes: true` if frames draw custom animated eyes.

## Authoring a 3D Bundle (`kind: "3d"`)

1. **Build a glTF 2.0 `.glb` file** (e.g., via Blender Python `bpy` using Actions / NLA tracks exported with `export_animation_mode='ACTIONS'`, or a programmatic glTF 2.0 builder):
   - Upright (`Y >= 0`), centered around `X = 0, Z = 0`, facing `+Z`.
   - Clean PBR materials, reasonable polycount, file size `<= 16 MB`.
   - Embed named **`AnimationClip`** tracks for **all 15 canonical emotions and states** (`idle`, `blink`, `happy`, `sad`, `cry`, `surprised`, `confused`, `love`, `thinking`, `tool_call`, `listening`, `permission`, `full_auto`, `done`, `error`).
   - At minimum, roomie **strictly rejects** any 3D bundle missing real GLB clips for `idle` and all 6 chat emotions (`happy`, `sad`, `cry`, `surprised`, `confused`, `love`). Operational keys without a clip fall back to `fallbackMotion`, so author clips for them too for full fidelity.
2. **Register the bundle via `create_mascot`:**
   - Pass `"kind": "3d"`, `"glbPath": "/abs/path/to/model.glb"`, `"model3d"` (optional `scale`, `yOffset`, `portraitCamera`, `fullCamera`, `headBone`, `rootBone`), and `"animations3d"` containing **all 15 keys**:
   ```json
   {
     "clip": "happy",
     "loop": true,
     "speed": 1.0,
     "crossfadeSec": 0.25,
     "fallbackMotion": "hop",
     "accentColor": "#6ee7b7"
   }
   ```
   - Roomie copies the `.glb` into `<mascots_dir>/<id>/model.glb`, validates its header and clip names, and writes `<mascots_dir>/<id>/manifest.json`.
   - At runtime, roomie renders the bundle with `THREE.AnimationMixer` (smooth crossfades between clips, periodic `blink` overlay if present, optional `headBone` cursor tracking, and `accentColor` rim tint).
3. **Update a 3D bundle via `update_mascot`:** pass updated `animations3d` / `model3d` and optionally a new `glbPath` to replace the model file atomically.

## Available Tools

- **`list_mascots`** (`{}`) — lists all 2D & 3D mascots with `id`, `name`, `description`, `source`, `kind`, `readOnly`, `active`, `gridSize`, `animationCount`, and (for 3D) `embeddedClipsCount`.
- **`get_mascot`** (`{ "id" }`) — returns the full JSON definition (including `animations` for 2D, or `model3d` + `animations3d` for 3D).
- **`create_mascot`** (`{ "id", "name", "description?", "kind?", "baseId?", "gridSize?", "body?", "front?", "eyes?", "animations?", "glbPath?", "model3d?", "animations3d?", "useDefaultOverlays?", "activate?" }`) — creates a complete **2D** or **3D** mascot bundle.
- **`update_mascot`** (`{ "id", "name?", "description?", "gridSize?", "body?", "front?", "eyes?", "animations?", "glbPath?", "model3d?", "animations3d?", "useDefaultOverlays?", "activate?" }`) — updates a custom 2D or 3D mascot bundle live without restarting.
- **`set_active_mascot`** (`{ "id" }`) — activates any existing 2D or 3D mascot immediately.
- **`delete_mascot`** (`{ "id" }`) — requests deletion of a custom 2D or 3D mascot (user confirmation modal).

## Tips

- For 2D pixel art (`20×20`), leave 1–2 px margin around the body, keep crisp dark outlines (`#1e293b` / `#334155`), and use `$accent` / `$accentDark` on at least one detail.
- Give each emotion a distinct silhouette/motion feel (e.g. `happy: hop`, `sad: droop`, `cry: shake`, `surprised: pop`, `confused: tilt`, `love: float`, `idle: breathe`).
- After creating or updating a mascot, remind the user they can preview every emotion animation, edit, select, or delete mascots in **Settings → Mascot** (grouped into **3D** and **2D** sections) or click the mascot in chat to open the interactive preview modal.
"##;

const BUILTIN_SKILLS: &[(&str, &str)] = &[
    (BUILTIN_SKILL_CREATOR_ID, BUILTIN_SKILL_CREATOR_MD),
    (BUILTIN_SKILL_MCP_MANAGER_ID, BUILTIN_SKILL_MCP_MANAGER_MD),
    (
        BUILTIN_SKILL_MASCOT_DESIGNER_ID,
        BUILTIN_SKILL_MASCOT_DESIGNER_MD,
    ),
];

const TOOL_LIST_SKILLS: &str = "list_skills";
const TOOL_READ_SKILL: &str = "read_skill";
const TOOL_CREATE_SKILL: &str = "create_skill";
const TOOL_UPDATE_SKILL: &str = "update_skill";
const TOOL_DELETE_SKILL: &str = "delete_skill";
const TOOL_LIST_MCP_SERVERS: &str = "list_mcp_servers";
const TOOL_SAVE_MCP_SERVER: &str = "save_mcp_server";
const TOOL_SET_MCP_SERVER_ENABLED: &str = "set_mcp_server_enabled";
const TOOL_DELETE_MCP_SERVER: &str = "delete_mcp_server";
const TOOL_LIST_MASCOTS: &str = "list_mascots";
const TOOL_GET_MASCOT: &str = "get_mascot";
const TOOL_CREATE_MASCOT: &str = "create_mascot";
const TOOL_UPDATE_MASCOT: &str = "update_mascot";
const TOOL_DELETE_MASCOT: &str = "delete_mascot";
const TOOL_SET_ACTIVE_MASCOT: &str = "set_active_mascot";
const TOOL_ASK_USER_QUESTION: &str = "ask_user_question";
const DEFAULT_MCP_PROTOCOL_VERSION: &str = "2024-11-05";
const MAX_SKILL_FILE_BYTES: u64 = 512 * 1024;
const USER_QUESTION_TIMEOUT: Duration = Duration::from_secs(300);
const MAX_USER_QUESTIONS: usize = 6;
const MAX_QUESTION_OPTIONS: usize = 10;

/// Metadati di una skill scoperta (`SKILL.md` o built-in).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillEntry {
    pub id: String,
    pub name: String,
    pub description: String,
    pub path: String,
    pub dir: String,
    pub source: String,
    pub enabled: bool,
}

/// Snapshot completo esposto al frontend per la gestione delle skill.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillsOverview {
    pub skills_dir: String,
    pub extra_dirs: Vec<String>,
    pub skills: Vec<SkillEntry>,
}

/// Payload inviato al frontend per chiedere conferma prima dell'eliminazione di una skill da parte di un agente.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillDeleteRequestPayload {
    pub request_id: String,
    pub id: String,
    pub name: String,
    pub description: String,
    pub path: String,
    pub source: String,
}

/// Opzione selezionabile per una domanda interattiva inline nella chat.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UserQuestionOption {
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

/// Singola domanda a scelta multipla inviata dall'agente nella chat.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UserQuestionItem {
    pub id: String,
    pub question: String,
    pub options: Vec<UserQuestionOption>,
    #[serde(default)]
    pub multi_select: bool,
    #[serde(default = "default_true")]
    pub allow_custom: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom_placeholder: Option<String>,
}

fn default_true() -> bool {
    true
}

/// Payload inviato al frontend per mostrare una o più domande interattive inline nella chat.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserQuestionRequestPayload {
    pub request_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chat_id: Option<String>,
    pub questions: Vec<UserQuestionItem>,
}

/// Risposta dell'utente a una singola domanda.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UserQuestionAnswer {
    pub question_id: String,
    #[serde(default)]
    pub selected_options: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom_text: Option<String>,
}

/// Risposta aggregata dell'utente alla chiamata `ask_user_question`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UserQuestionResponse {
    #[serde(default)]
    pub cancelled: bool,
    #[serde(default)]
    pub answers: Vec<UserQuestionAnswer>,
}

/// Callback invocata da `ask_user_question` per inviare le domande alla chat e attendere la risposta.
pub type AskUserQuestionFn =
    Arc<dyn Fn(&UserQuestionRequestPayload) -> Result<UserQuestionResponse, String> + Send + Sync>;

/// Callback usata dal bridge MCP per leggere lo stato aggiornato delle skill da `AppState`.
pub type SkillsProviderFn = Arc<dyn Fn() -> SkillsOverview + Send + Sync>;

/// Callback invocata prima di eliminare una skill via MCP per chiedere conferma esplicita all'utente.
pub type DeleteConfirmFn = Arc<dyn Fn(&SkillDeleteRequestPayload) -> Result<bool, String> + Send + Sync>;

/// Callback invocata dopo che una skill è stata eliminata via MCP (es. pulizia `disabled_skills` e refresh UI).
pub type SkillDeletedFn = Arc<dyn Fn(&SkillEntry) + Send + Sync>;

/// Payload inviato al frontend per chiedere conferma prima dell'eliminazione di un server MCP da parte di un agente.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpDeleteRequestPayload {
    pub request_id: String,
    pub id: String,
    pub transport: String,
    pub enabled: bool,
    pub detail: String,
}

/// Payload inviato al frontend per chiedere conferma prima di salvare/aggiornare un server MCP da parte di un agente.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpSaveRequestPayload {
    pub request_id: String,
    pub id: String,
    pub transport: String,
    pub enabled: bool,
    pub is_update: bool,
    pub command: Option<String>,
    pub args: Vec<String>,
    pub env: BTreeMap<String, String>,
    pub url: Option<String>,
    pub headers: BTreeMap<String, String>,
}

/// Callback invocata prima di salvare/aggiornare un server MCP via MCP per chiedere conferma esplicita all'utente.
pub type McpSaveConfirmFn =
    Arc<dyn Fn(&McpSaveRequestPayload) -> Result<bool, String> + Send + Sync>;

/// Callback invocata prima di eliminare un server MCP via MCP per chiedere conferma esplicita all'utente.
pub type McpDeleteConfirmFn =
    Arc<dyn Fn(&McpDeleteRequestPayload) -> Result<bool, String> + Send + Sync>;

/// Callback invocata prima di eliminare una mascotte via MCP per chiedere conferma esplicita all'utente.
pub type MascotDeleteConfirmFn =
    Arc<dyn Fn(&MascotDeleteRequestPayload) -> Result<bool, String> + Send + Sync>;

type MascotListFn = Arc<dyn Fn() -> Result<MascotsOverview, String> + Send + Sync>;
type MascotGetFn = Arc<dyn Fn(&str) -> Result<MascotDefinition, String> + Send + Sync>;
type MascotSaveFn =
    Arc<dyn Fn(MascotDefinition, bool, bool) -> Result<MascotsOverview, String> + Send + Sync>;
type MascotSave3DBundleFn =
    Arc<dyn Fn(MascotDefinition, &Path, bool) -> Result<MascotsOverview, String> + Send + Sync>;
type MascotByIdFn = Arc<dyn Fn(&str) -> Result<MascotsOverview, String> + Send + Sync>;

/// Hook per leggere e modificare i bundle mascotte (2D e 3D) live senza riavviare `roomie`.
#[derive(Clone)]
pub struct MascotHooks {
    pub list: MascotListFn,
    pub get: MascotGetFn,
    pub save: MascotSaveFn,
    pub save_3d_bundle: MascotSave3DBundleFn,
    pub set_active: MascotByIdFn,
    pub delete: MascotByIdFn,
    pub confirm_delete: MascotDeleteConfirmFn,
}

type McpListFn = Arc<dyn Fn() -> Result<Vec<McpServerConfig>, String> + Send + Sync>;
type McpSaveFn = Arc<dyn Fn(McpServerConfig) -> Result<Vec<McpServerConfig>, String> + Send + Sync>;
type McpToggleFn = Arc<dyn Fn(&str, bool) -> Result<Vec<McpServerConfig>, String> + Send + Sync>;
type McpDeleteFn = Arc<dyn Fn(&str) -> Result<Vec<McpServerConfig>, String> + Send + Sync>;

/// Hook per leggere e modificare i server MCP utente live senza riavviare `roomie`.
#[derive(Clone)]
pub struct McpServerHooks {
    pub list: McpListFn,
    pub save: McpSaveFn,
    pub set_enabled: McpToggleFn,
    pub delete: McpDeleteFn,
    pub confirm_save: Option<McpSaveConfirmFn>,
    pub confirm_delete: Option<McpDeleteConfirmFn>,
}

const DELETE_CONFIRM_TIMEOUT: Duration = Duration::from_secs(120);

fn builtin_skills(disabled: &HashSet<String>) -> Vec<(SkillEntry, &'static str)> {
    BUILTIN_SKILLS
        .iter()
        .map(|(id, content)| {
            let (name, description) = parse_skill_frontmatter(content, id);
            let id_key = id.to_ascii_lowercase();
            let name_key = name.to_ascii_lowercase();
            let enabled = !disabled.contains(&id_key) && !disabled.contains(&name_key);
            (
                SkillEntry {
                    id: (*id).to_string(),
                    name,
                    description,
                    path: format!("builtin://{id}/SKILL.md"),
                    dir: format!("builtin://{id}"),
                    source: SKILL_SOURCE_BUILTIN.to_string(),
                    enabled,
                },
                *content,
            )
        })
        .collect()
}

fn find_builtin_content(id: &str) -> Option<&'static str> {
    BUILTIN_SKILLS
        .iter()
        .find(|(builtin_id, _)| id.eq_ignore_ascii_case(builtin_id))
        .map(|(_, content)| *content)
}

/// Estrae `name` e `description` dal frontmatter YAML (`--- ... ---`) di un `SKILL.md`.
/// Se il frontmatter manca, usa il nome della cartella e la prima riga non vuota.
pub fn parse_skill_frontmatter(content: &str, fallback_name: &str) -> (String, String) {
    let mut name: Option<String> = None;
    let mut description: Option<String> = None;
    let mut body_start = content;

    let trimmed_start = content.trim_start_matches('\u{feff}');
    if let Some(after_open) = trimmed_start
        .strip_prefix("---\n")
        .or_else(|| trimmed_start.strip_prefix("---\r\n"))
    {
        if let Some(close_idx) = find_frontmatter_end(after_open) {
            let fm = &after_open[..close_idx];
            let rest = &after_open[close_idx..];
            body_start = rest.strip_prefix("---").unwrap_or(rest);
            if let Some(nl) = body_start.find('\n') {
                body_start = &body_start[nl + 1..];
            } else {
                body_start = "";
            }

            let lines: Vec<&str> = fm.lines().collect();
            let mut i = 0;
            while i < lines.len() {
                let line = lines[i];
                if line.starts_with(' ') || line.starts_with('\t') {
                    i += 1;
                    continue;
                }
                if let Some((key, raw_val)) = line.split_once(':') {
                    let key = key.trim();
                    let val = raw_val.trim();
                    if key == "name" && !val.is_empty() {
                        name = Some(unquote_yaml_value(val));
                    } else if key == "description" {
                        if val == ">" || val == "|" || val == ">-" || val == "|-" {
                            let mut folded = Vec::new();
                            let mut j = i + 1;
                            while j < lines.len()
                                && (lines[j].starts_with(' ') || lines[j].starts_with('\t'))
                            {
                                let part = lines[j].trim();
                                if !part.is_empty() {
                                    folded.push(part);
                                }
                                j += 1;
                            }
                            if !folded.is_empty() {
                                description = Some(folded.join(" "));
                            }
                            i = j;
                            continue;
                        } else if !val.is_empty() {
                            description = Some(unquote_yaml_value(val));
                        }
                    }
                }
                i += 1;
            }
        }
    }

    let resolved_name = name.unwrap_or_else(|| fallback_name.to_string());
    let resolved_desc = description.unwrap_or_else(|| {
        body_start
            .lines()
            .map(str::trim)
            .find(|l| !l.is_empty() && !l.starts_with('#'))
            .unwrap_or("")
            .chars()
            .take(200)
            .collect()
    });

    (resolved_name, resolved_desc)
}

fn find_frontmatter_end(after_open: &str) -> Option<usize> {
    let mut offset = 0usize;
    for line in after_open.split_inclusive('\n') {
        let bare = line.trim_end_matches(['\r', '\n']);
        if bare == "---" {
            return Some(offset);
        }
        offset += line.len();
    }
    None
}

fn unquote_yaml_value(val: &str) -> String {
    let v = val.trim();
    if v.len() >= 2
        && ((v.starts_with('"') && v.ends_with('"')) || (v.starts_with('\'') && v.ends_with('\'')))
    {
        v[1..v.len() - 1].trim().to_string()
    } else {
        v.to_string()
    }
}

/// Scopre le skill built-in di `roomie`, quelle in `default_dir` e quelle in `extra_dirs`.
/// Supporta `<dir>/<skill-name>/SKILL.md` (e `<dir>/SKILL.md` per le cartelle extra).
pub fn discover_skills(
    default_dir: &Path,
    extra_dirs: &[String],
    disabled_ids: &[String],
) -> Vec<SkillEntry> {
    let disabled: HashSet<String> = disabled_ids
        .iter()
        .map(|s| s.trim().to_ascii_lowercase())
        .collect();
    let mut seen_ids: HashSet<String> = HashSet::new();
    let mut results = Vec::new();

    for (entry, _) in builtin_skills(&disabled) {
        seen_ids.insert(entry.id.to_ascii_lowercase());
        results.push(entry);
    }

    let mut scan_root = |root: &Path, source: &str, allow_direct_skill: bool| {
        if root.as_os_str().is_empty() || !root.exists() || !root.is_dir() {
            return;
        }
        if allow_direct_skill {
            let direct = root.join("SKILL.md");
            if direct.is_file() {
                if let Some(entry) =
                    build_skill_entry(root, &direct, source, &disabled, &mut seen_ids)
                {
                    results.push(entry);
                }
            }
        }
        let Ok(canonical_root) = root.canonicalize() else {
            return;
        };
        let Ok(read_dir) = fs::read_dir(root) else {
            return;
        };
        let mut children: Vec<PathBuf> = read_dir
            .filter_map(Result::ok)
            .map(|e| e.path())
            .filter(|p| {
                p.is_dir()
                    && p.canonicalize()
                        .is_ok_and(|c| c.starts_with(&canonical_root))
            })
            .collect();
        children.sort();

        for child in children {
            let skill_file = child.join("SKILL.md");
            if skill_file.is_file() {
                if let Some(entry) =
                    build_skill_entry(&child, &skill_file, source, &disabled, &mut seen_ids)
                {
                    results.push(entry);
                }
            }
        }
    };

    scan_root(default_dir, SKILL_SOURCE_ROOMIE, false);
    for raw_extra in extra_dirs {
        let trimmed = raw_extra.trim();
        if trimmed.is_empty() {
            continue;
        }
        scan_root(Path::new(trimmed), SKILL_SOURCE_EXTRA, true);
    }

    results.sort_by(|a, b| {
        let a_rank = if a.source == SKILL_SOURCE_BUILTIN { 0 } else { 1 };
        let b_rank = if b.source == SKILL_SOURCE_BUILTIN { 0 } else { 1 };
        a_rank
            .cmp(&b_rank)
            .then_with(|| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
    });
    results
}

fn build_skill_entry(
    skill_dir: &Path,
    skill_file: &Path,
    source: &str,
    disabled: &HashSet<String>,
    seen_ids: &mut HashSet<String>,
) -> Option<SkillEntry> {
    let fallback_name = skill_dir
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .filter(|s| !s.trim().is_empty())?;
    let meta = fs::metadata(skill_file).ok()?;
    if !meta.is_file() || meta.len() > MAX_SKILL_FILE_BYTES {
        return None;
    }
    let content = fs::read_to_string(skill_file).ok()?;
    let (name, description) = parse_skill_frontmatter(&content, &fallback_name);

    let id = fallback_name.clone();
    let id_key = id.to_ascii_lowercase();
    if !seen_ids.insert(id_key.clone()) {
        return None;
    }

    let name_key = name.to_ascii_lowercase();
    let enabled = !disabled.contains(&id_key) && !disabled.contains(&name_key);

    Some(SkillEntry {
        id,
        name,
        description,
        path: skill_file.to_string_lossy().into_owned(),
        dir: skill_dir.to_string_lossy().into_owned(),
        source: source.to_string(),
        enabled,
    })
}

/// Legge `SKILL.md` o un file relativo sicuro all'interno della cartella di una skill abilitata.
pub fn read_skill_content(
    skills: &[SkillEntry],
    requested_name: &str,
    relative_file: Option<&str>,
) -> Result<(SkillEntry, String), String> {
    let needle = requested_name.trim().to_ascii_lowercase();
    if needle.is_empty() {
        return Err("Nome skill mancante.".into());
    }

    let entry = skills
        .iter()
        .find(|s| {
            s.enabled
                && (s.id.to_ascii_lowercase() == needle || s.name.to_ascii_lowercase() == needle)
        })
        .ok_or_else(|| format!("Skill '{requested_name}' non trovata o disabilitata."))?;

    if entry.source == SKILL_SOURCE_BUILTIN {
        if relative_file.map(str::trim).is_some_and(|s| !s.is_empty()) {
            return Err("Le skill di default di roomie non contengono file extra leggibili.".into());
        }
        let text = find_builtin_content(&entry.id)
            .ok_or_else(|| format!("Contenuto built-in mancante per '{requested_name}'."))?;
        return Ok((entry.clone(), text.to_string()));
    }

    let base_dir = Path::new(&entry.dir);
    let canonical_base = base_dir
        .canonicalize()
        .map_err(|e| format!("Cartella skill non accessibile: {e}"))?;

    let target_path = resolve_safe_relative_path(base_dir, relative_file)?;

    let canonical_target = target_path
        .canonicalize()
        .map_err(|e| format!("File skill non trovato: {e}"))?;
    if !canonical_target.starts_with(&canonical_base) {
        return Err("Accesso negato: il file esce dalla cartella della skill.".into());
    }

    let meta = fs::metadata(&canonical_target)
        .map_err(|e| format!("Impossibile leggere metadati file skill: {e}"))?;
    if !meta.is_file() {
        return Err("Il percorso indicato non è un file regolare.".into());
    }
    if meta.len() > MAX_SKILL_FILE_BYTES {
        return Err("Il file skill supera il limite di 512 KB.".into());
    }

    let text = fs::read_to_string(&canonical_target)
        .map_err(|e| format!("Impossibile leggere il file skill come UTF-8: {e}"))?;
    Ok((entry.clone(), text))
}

fn validate_skill_id(raw_id: &str) -> Result<String, String> {
    let id = raw_id.trim();
    if id.is_empty()
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("ID skill non valido: usa solo lettere ASCII, numeri, '-' o '_'.".into());
    }
    if BUILTIN_SKILLS
        .iter()
        .any(|(builtin_id, _)| id.eq_ignore_ascii_case(builtin_id))
    {
        return Err(format!(
            "L'ID '{id}' è riservato a una skill di default di roomie."
        ));
    }
    Ok(id.to_string())
}

fn validate_skill_content(content: &str) -> Result<(), String> {
    if content.trim().is_empty() {
        return Err("Il contenuto della skill non può essere vuoto.".into());
    }
    if (content.len() as u64) > MAX_SKILL_FILE_BYTES {
        return Err("Il contenuto della skill supera il limite di 512 KB.".into());
    }
    Ok(())
}

fn resolve_safe_relative_path(base_dir: &Path, relative_file: Option<&str>) -> Result<PathBuf, String> {
    match relative_file.map(str::trim).filter(|s| !s.is_empty()) {
        None => Ok(base_dir.join("SKILL.md")),
        Some(rel) => {
            let rel_path = Path::new(rel);
            if rel_path.is_absolute()
                || rel_path.components().any(|c| {
                    matches!(
                        c,
                        Component::ParentDir | Component::Prefix(_) | Component::RootDir
                    )
                })
            {
                return Err(
                    "Percorso file non consentito (deve essere relativo alla skill).".into(),
                );
            }
            Ok(base_dir.join(rel_path))
        }
    }
}

fn atomic_write_file(target: &Path, content: &str) -> Result<(), String> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Impossibile creare cartella: {e}"))?;
    }
    let tmp_name = format!(
        ".{}.roomie-tmp-{}",
        target
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("skill"),
        uuid::Uuid::new_v4()
    );
    let tmp_path = target.with_file_name(tmp_name);
    fs::write(&tmp_path, content).map_err(|e| format!("Scrittura file skill fallita: {e}"))?;
    if let Err(err) = fs::rename(&tmp_path, target) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Salvataggio atomico skill fallito: {err}"));
    }
    Ok(())
}

/// Crea una nuova skill `<default_dir>/<id>/SKILL.md` rifiutando ID built-in o già esistenti.
pub fn create_user_skill(
    default_dir: &Path,
    existing_skills: &[SkillEntry],
    raw_id: &str,
    content: &str,
) -> Result<SkillEntry, String> {
    if default_dir.as_os_str().is_empty() {
        return Err("Cartella predefinita skills non configurata.".into());
    }
    let id = validate_skill_id(raw_id)?;
    validate_skill_content(content)?;

    if existing_skills
        .iter()
        .any(|s| s.id.eq_ignore_ascii_case(&id))
    {
        return Err(format!(
            "Esiste già una skill con id '{id}'. Usa `update_skill` per modificarla."
        ));
    }

    fs::create_dir_all(default_dir)
        .map_err(|e| format!("Impossibile creare la cartella skills: {e}"))?;
    let canonical_root = default_dir
        .canonicalize()
        .map_err(|e| format!("Cartella skills non accessibile: {e}"))?;

    let skill_dir = canonical_root.join(&id);
    if let Err(e) = fs::create_dir(&skill_dir) {
        if e.kind() == std::io::ErrorKind::AlreadyExists {
            return Err(format!(
                "La cartella della skill '{id}' esiste già. Usa `update_skill` per modificarla."
            ));
        }
        return Err(format!("Impossibile creare la cartella per la skill '{id}': {e}"));
    }

    let canonical_skill_dir = skill_dir
        .canonicalize()
        .map_err(|e| format!("Cartella skill non accessibile: {e}"))?;
    if !canonical_skill_dir.starts_with(&canonical_root) {
        return Err("Accesso negato: percorso skill fuori dalla cartella di roomie.".into());
    }

    let skill_file = canonical_skill_dir.join("SKILL.md");
    if let Err(err) = atomic_write_file(&skill_file, content) {
        let _ = fs::remove_dir_all(&canonical_skill_dir);
        return Err(err);
    }

    let (name, description) = parse_skill_frontmatter(content, &id);
    Ok(SkillEntry {
        id,
        name,
        description,
        path: skill_file.to_string_lossy().into_owned(),
        dir: canonical_skill_dir.to_string_lossy().into_owned(),
        source: SKILL_SOURCE_ROOMIE.to_string(),
        enabled: true,
    })
}

/// Aggiorna una skill utente esistente (impedendo modifiche alle skill built-in o esterne).
pub fn update_user_skill(
    existing_skills: &[SkillEntry],
    requested_id_or_name: &str,
    content: &str,
    relative_file: Option<&str>,
) -> Result<(SkillEntry, PathBuf), String> {
    let needle = requested_id_or_name.trim().to_ascii_lowercase();
    if needle.is_empty() {
        return Err("ID o nome skill mancante.".into());
    }
    validate_skill_content(content)?;

    let entry = existing_skills
        .iter()
        .find(|s| s.id.to_ascii_lowercase() == needle || s.name.to_ascii_lowercase() == needle)
        .ok_or_else(|| format!("Skill '{requested_id_or_name}' non trovata."))?;

    if entry.source == SKILL_SOURCE_BUILTIN {
        return Err(
            "Le skill di default di roomie sono in sola lettura e non possono essere modificate."
                .into(),
        );
    }
    if entry.source == SKILL_SOURCE_EXTRA {
        return Err(
            "Le skill provenienti da cartelle esterne non possono essere modificate silenziosamente."
                .into(),
        );
    }

    let base_dir = Path::new(&entry.dir);
    let canonical_base = base_dir
        .canonicalize()
        .map_err(|e| format!("Cartella skill non accessibile: {e}"))?;

    let target_path = resolve_safe_relative_path(&canonical_base, relative_file)?;
    // Verifica assenza di symlink lungo i segmenti relativi prima di create_dir_all.
    if let Ok(rel_tail) = target_path.strip_prefix(&canonical_base) {
        let mut cursor = canonical_base.clone();
        for comp in rel_tail.components() {
            cursor.push(comp);
            if let Ok(sym_meta) = fs::symlink_metadata(&cursor) {
                if sym_meta.file_type().is_symlink() {
                    return Err("Accesso negato: symlink non consentito nella cartella della skill.".into());
                }
            }
        }
    }

    if let Some(parent) = target_path.parent() {
        let mut ancestor = parent;
        while !ancestor.exists() {
            let Some(next) = ancestor.parent() else {
                return Err("Accesso negato: percorso fuori dalla cartella della skill.".into());
            };
            ancestor = next;
        }
        let canonical_ancestor = ancestor
            .canonicalize()
            .map_err(|e| format!("Cartella skill non accessibile: {e}"))?;
        if !canonical_ancestor.starts_with(&canonical_base) {
            return Err("Accesso negato: percorso fuori dalla cartella della skill.".into());
        }
        fs::create_dir_all(parent)
            .map_err(|e| format!("Impossibile creare sottocartella skill: {e}"))?;
        let canonical_parent = parent
            .canonicalize()
            .map_err(|e| format!("Sottocartella skill non accessibile: {e}"))?;
        if !canonical_parent.starts_with(&canonical_base) {
            return Err("Accesso negato: percorso fuori dalla cartella della skill.".into());
        }
    }

    if target_path.exists() {
        let canonical_target = target_path
            .canonicalize()
            .map_err(|e| format!("File skill non accessibile: {e}"))?;
        if !canonical_target.starts_with(&canonical_base) {
            return Err("Accesso negato: il file esce dalla cartella della skill.".into());
        }
    }

    atomic_write_file(&target_path, content)?;

    let updated_entry = if relative_file.map(str::trim).map_or(true, str::is_empty) {
        let (name, description) = parse_skill_frontmatter(content, &entry.id);
        SkillEntry {
            name,
            description,
            ..entry.clone()
        }
    } else {
        entry.clone()
    };

    Ok((updated_entry, target_path))
}

/// Valida che una skill esista, non sia built-in e che la sua cartella sia rigorosamente
/// contenuta in una delle root autorizzate (`default_dir` o `extra_dirs`).
pub fn validate_delete_user_skill(
    existing_skills: &[SkillEntry],
    default_dir: &Path,
    extra_dirs: &[String],
    requested_id_or_name: &str,
) -> Result<(SkillEntry, PathBuf), String> {
    let needle = requested_id_or_name.trim().to_ascii_lowercase();
    if needle.is_empty() {
        return Err("ID o nome skill mancante.".into());
    }

    let entry = existing_skills
        .iter()
        .find(|s| s.id.to_ascii_lowercase() == needle || s.name.to_ascii_lowercase() == needle)
        .ok_or_else(|| format!("Skill '{requested_id_or_name}' non trovata."))?;

    if entry.source == SKILL_SOURCE_BUILTIN {
        return Err(
            "Le skill di default di roomie sono in sola lettura e non possono essere eliminate."
                .into(),
        );
    }

    let skill_dir = Path::new(&entry.dir);
    let canonical_skill_dir = skill_dir
        .canonicalize()
        .map_err(|e| format!("Cartella skill non accessibile: {e}"))?;

    let meta = fs::metadata(&canonical_skill_dir)
        .map_err(|e| format!("Impossibile leggere metadati cartella skill: {e}"))?;
    if !meta.is_dir() {
        return Err("Il percorso della skill non è una cartella valida.".into());
    }

    let allowed_roots: Vec<PathBuf> = if entry.source == SKILL_SOURCE_ROOMIE {
        if default_dir.as_os_str().is_empty() {
            Vec::new()
        } else {
            vec![default_dir.to_path_buf()]
        }
    } else {
        extra_dirs
            .iter()
            .map(|d| d.trim())
            .filter(|d| !d.is_empty())
            .map(PathBuf::from)
            .collect()
    };

    let mut is_strict_child = false;
    let mut matches_root = false;
    for root in allowed_roots {
        let Ok(canonical_root) = root.canonicalize() else {
            continue;
        };
        if canonical_skill_dir == canonical_root {
            matches_root = true;
            continue;
        }
        if canonical_skill_dir.starts_with(&canonical_root) {
            is_strict_child = true;
            break;
        }
    }

    if !is_strict_child {
        if matches_root && entry.source == SKILL_SOURCE_EXTRA {
            return Err(
                "Questa skill coincide con la cartella extra configurata: rimuovi la cartella dalla sezione 'Cartelle skills' invece di eliminarla."
                    .into(),
            );
        }
        return Err("Accesso negato: percorso skill fuori dalle cartelle autorizzate.".into());
    }

    Ok((entry.clone(), canonical_skill_dir))
}

/// Elimina la cartella di una skill utente esistente (impedendo l'eliminazione delle skill built-in
/// o delle root configurate come cartelle skills).
pub fn delete_user_skill(
    existing_skills: &[SkillEntry],
    default_dir: &Path,
    extra_dirs: &[String],
    requested_id_or_name: &str,
) -> Result<SkillEntry, String> {
    let (entry, canonical_skill_dir) =
        validate_delete_user_skill(existing_skills, default_dir, extra_dirs, requested_id_or_name)?;

    fs::remove_dir_all(&canonical_skill_dir)
        .map_err(|e| format!("Impossibile eliminare la cartella della skill '{}': {e}", entry.id))?;

    Ok(entry)
}

fn is_builtin_mcp_id(id: &str) -> bool {
    id.eq_ignore_ascii_case(BUILTIN_SCREEN_MCP_ID)
        || id.eq_ignore_ascii_case(BUILTIN_SKILLS_MCP_ID)
        || id.eq_ignore_ascii_case(crate::acp::orchestrator_mcp::BUILTIN_ORCHESTRATOR_MCP_ID)
}

fn parse_string_map(args: Option<&Value>, key: &str) -> Result<BTreeMap<String, String>, String> {
    let Some(raw) = args.and_then(|a| a.get(key)) else {
        return Ok(BTreeMap::new());
    };
    let Some(obj) = raw.as_object() else {
        return Err(format!("Il campo '{key}' deve essere un oggetto chiave-valore di stringhe."));
    };
    let mut map = BTreeMap::new();
    for (k, v) in obj {
        let Some(val) = v.as_str() else {
            return Err(format!("Il valore di '{key}.{k}' deve essere una stringa."));
        };
        map.insert(k.clone(), val.to_string());
    }
    Ok(map)
}

fn parse_mcp_server_config_from_args(args: Option<&Value>) -> Result<McpServerConfig, String> {
    let a = args.ok_or_else(|| "Argomenti mancanti per save_mcp_server.".to_string())?;
    let id = a
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let transport = match a
        .get("transport")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "stdio" => McpServerTransport::Stdio,
        "http" => McpServerTransport::Http,
        _ => return Err("Campo 'transport' non valido: usa 'stdio' o 'http'.".into()),
    };
    let enabled = a.get("enabled").and_then(Value::as_bool).unwrap_or(true);
    let command = a
        .get("command")
        .and_then(Value::as_str)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let args_vec = match a.get("args") {
        None => Vec::new(),
        Some(raw) => {
            let Some(arr) = raw.as_array() else {
                return Err("Il campo 'args' deve essere un array di stringhe.".into());
            };
            let mut parsed = Vec::with_capacity(arr.len());
            for item in arr {
                let Some(s) = item.as_str() else {
                    return Err("Ogni elemento di 'args' deve essere una stringa.".into());
                };
                parsed.push(s.to_string());
            }
            parsed
        }
    };
    let env = parse_string_map(args, "env")?;
    let url = a
        .get("url")
        .and_then(Value::as_str)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let headers = parse_string_map(args, "headers")?;

    let server = McpServerConfig {
        id,
        transport,
        enabled,
        command,
        args: args_vec,
        env,
        url,
        headers,
    };
    server.validate().map_err(|e| e.to_string())?;
    Ok(server)
}

pub type SkillsChangedFn = Arc<dyn Fn() + Send + Sync>;

#[derive(Clone)]
struct BridgeState {
    token: String,
    default_skills_dir: PathBuf,
    skills_provider: SkillsProviderFn,
    on_skills_changed: Arc<Mutex<Option<SkillsChangedFn>>>,
    confirm_delete: Arc<Mutex<Option<DeleteConfirmFn>>>,
    on_skill_deleted: Arc<Mutex<Option<SkillDeletedFn>>>,
    mcp_hooks: Arc<Mutex<Option<McpServerHooks>>>,
    mascot_hooks: Arc<Mutex<Option<MascotHooks>>>,
    ask_user_question: Arc<Mutex<Option<AskUserQuestionFn>>>,
    active_chat_id: Arc<Mutex<Option<String>>>,
}

impl BridgeState {
    fn is_authorized(&self, provided_token: &str) -> bool {
        constant_time_eq(provided_token.as_bytes(), self.token.as_bytes())
    }

    fn load_skills_snapshot(&self) -> SkillsOverview {
        (self.skills_provider)()
    }

    fn effective_default_dir<'a>(&'a self, overview: &'a SkillsOverview) -> &'a Path {
        if overview.skills_dir.trim().is_empty() {
            self.default_skills_dir.as_path()
        } else {
            Path::new(&overview.skills_dir)
        }
    }

    fn notify_skills_changed(&self) {
        if let Some(cb) = self.on_skills_changed.lock().ok().and_then(|g| g.clone()) {
            cb();
        }
    }

    fn call_tool(&self, name: &str, args: Option<&Value>) -> Result<Value, String> {
        match name {
            TOOL_LIST_SKILLS => {
                let overview = self.load_skills_snapshot();
                let items: Vec<Value> = overview
                    .skills
                    .into_iter()
                    .filter(|s| s.enabled)
                    .map(|s| {
                        let read_only = s.source == SKILL_SOURCE_BUILTIN;
                        json!({
                            "name": s.name,
                            "id": s.id,
                            "description": s.description,
                            "path": s.path,
                            "source": s.source,
                            "readOnly": read_only
                        })
                    })
                    .collect();
                let encoded = serde_json::to_string_pretty(&items).unwrap_or_else(|_| "[]".into());
                Ok(json!({
                    "content": [{ "type": "text", "text": encoded }]
                }))
            }
            TOOL_READ_SKILL => {
                let overview = self.load_skills_snapshot();
                let skill_name = args
                    .and_then(|a| a.get("name"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let file = args.and_then(|a| a.get("file")).and_then(Value::as_str);
                let (entry, text) = read_skill_content(&overview.skills, skill_name, file)?;
                let header = match file.map(str::trim).filter(|s| !s.is_empty()) {
                    Some(rel) => format!("# Skill: {} (file: {})\n\n", entry.name, rel),
                    None => format!("# Skill: {} ({})\n\n", entry.name, entry.path),
                };
                Ok(json!({
                    "content": [{ "type": "text", "text": format!("{header}{text}") }]
                }))
            }
            TOOL_CREATE_SKILL => {
                let overview = self.load_skills_snapshot();
                let default_dir = self.effective_default_dir(&overview);
                let id = args
                    .and_then(|a| a.get("id"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let content = args
                    .and_then(|a| a.get("content"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let created = create_user_skill(default_dir, &overview.skills, id, content)?;
                self.notify_skills_changed();
                Ok(json!({
                    "content": [{
                        "type": "text",
                        "text": format!(
                            "Skill '{}' ({}) creata in {}",
                            created.name, created.id, created.path
                        )
                    }]
                }))
            }
            TOOL_UPDATE_SKILL => {
                let overview = self.load_skills_snapshot();
                let id = args
                    .and_then(|a| a.get("id"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let content = args
                    .and_then(|a| a.get("content"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let file = args.and_then(|a| a.get("file")).and_then(Value::as_str);
                let (updated, path) = update_user_skill(&overview.skills, id, content, file)?;
                self.notify_skills_changed();
                Ok(json!({
                    "content": [{
                        "type": "text",
                        "text": format!(
                            "Skill '{}' ({}) aggiornata in {}",
                            updated.name,
                            updated.id,
                            path.to_string_lossy()
                        )
                    }]
                }))
            }
            TOOL_DELETE_SKILL => {
                let overview = self.load_skills_snapshot();
                let default_dir = self.effective_default_dir(&overview);
                let id = args
                    .and_then(|a| a.get("id"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let (entry, _) = validate_delete_user_skill(
                    &overview.skills,
                    default_dir,
                    &overview.extra_dirs,
                    id,
                )?;

                let confirm_handler = self.confirm_delete.lock().ok().and_then(|g| g.clone());
                if let Some(confirm) = confirm_handler {
                    let payload = SkillDeleteRequestPayload {
                        request_id: uuid::Uuid::new_v4().to_string(),
                        id: entry.id.clone(),
                        name: entry.name.clone(),
                        description: entry.description.clone(),
                        path: entry.path.clone(),
                        source: entry.source.clone(),
                    };
                    if !confirm(&payload)? {
                        return Err(format!(
                            "Eliminazione della skill '{}' ({}) annullata dall'utente.",
                            entry.name, entry.id
                        ));
                    }
                }

                let fresh_overview = (self.skills_provider)();
                let fresh_default_dir = self.effective_default_dir(&fresh_overview);
                let deleted = delete_user_skill(
                    &fresh_overview.skills,
                    fresh_default_dir,
                    &fresh_overview.extra_dirs,
                    &entry.id,
                )?;
                if let Some(on_deleted) =
                    self.on_skill_deleted.lock().ok().and_then(|g| g.clone())
                {
                    on_deleted(&deleted);
                }
                Ok(json!({
                    "content": [{
                        "type": "text",
                        "text": format!(
                            "Skill '{}' ({}) eliminata.",
                            deleted.name, deleted.id
                        )
                    }]
                }))
            }
            TOOL_LIST_MCP_SERVERS => {
                let hooks = self
                    .mcp_hooks
                    .lock()
                    .ok()
                    .and_then(|g| g.clone())
                    .ok_or_else(|| "Gestione server MCP non disponibile.".to_string())?;
                let user_servers = (hooks.list)()?;
                let mut items: Vec<Value> = vec![
                    json!({
                        "id": BUILTIN_SCREEN_MCP_ID,
                        "transport": "builtin",
                        "enabled": true,
                        "source": "builtin",
                        "readOnly": true,
                        "description": "Opt-in screen capture tool (capture_screen)."
                    }),
                    json!({
                        "id": BUILTIN_SKILLS_MCP_ID,
                        "transport": "builtin",
                        "enabled": true,
                        "source": "builtin",
                        "readOnly": true,
                        "description": "Roomie skills and user MCP server management tools."
                    }),
                ];
                for srv in user_servers {
                    let mut val = serde_json::to_value(&srv).unwrap_or_else(|_| json!({}));
                    if let Some(obj) = val.as_object_mut() {
                        obj.insert("source".into(), json!("user"));
                        obj.insert("readOnly".into(), json!(false));
                    }
                    items.push(val);
                }
                let encoded = serde_json::to_string_pretty(&items).unwrap_or_else(|_| "[]".into());
                Ok(json!({
                    "content": [{ "type": "text", "text": encoded }]
                }))
            }
            TOOL_SAVE_MCP_SERVER => {
                let hooks = self
                    .mcp_hooks
                    .lock()
                    .ok()
                    .and_then(|g| g.clone())
                    .ok_or_else(|| "Gestione server MCP non disponibile.".to_string())?;
                let server = parse_mcp_server_config_from_args(args)?;
                let id = server.id.clone();
                let transport = match server.transport {
                    McpServerTransport::Stdio => "stdio",
                    McpServerTransport::Http => "http",
                };
                if let Some(ref confirm) = hooks.confirm_save {
                    let existing = (hooks.list)()?;
                    let is_update = existing.iter().any(|s| s.id == id);
                    let payload = McpSaveRequestPayload {
                        request_id: uuid::Uuid::new_v4().to_string(),
                        id: server.id.clone(),
                        transport: transport.to_string(),
                        enabled: server.enabled,
                        is_update,
                        command: server.command.clone(),
                        args: server.args.clone(),
                        env: server.env.clone(),
                        url: server.url.clone(),
                        headers: server.headers.clone(),
                    };
                    if !confirm(&payload)? {
                        return Err(format!(
                            "Salvataggio del server MCP '{id}' annullato dall'utente."
                        ));
                    }
                }
                (hooks.save)(server)?;
                Ok(json!({
                    "content": [{
                        "type": "text",
                        "text": format!(
                            "Server MCP '{id}' ({transport}) salvato. Nessun riavvio richiesto: sarà attivo nelle nuove sessioni."
                        )
                    }]
                }))
            }
            TOOL_SET_MCP_SERVER_ENABLED => {
                let hooks = self
                    .mcp_hooks
                    .lock()
                    .ok()
                    .and_then(|g| g.clone())
                    .ok_or_else(|| "Gestione server MCP non disponibile.".to_string())?;
                let id = args
                    .and_then(|a| a.get("id"))
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim();
                if id.is_empty() {
                    return Err("Campo 'id' mancante.".into());
                }
                if is_builtin_mcp_id(id) {
                    return Err(format!(
                        "Il server MCP '{id}' è built-in e non può essere modificato o disabilitato."
                    ));
                }
                let enabled = args
                    .and_then(|a| a.get("enabled"))
                    .and_then(Value::as_bool)
                    .ok_or_else(|| "Campo booleano 'enabled' mancante.".to_string())?;
                if enabled {
                    let existing = (hooks.list)()?.into_iter().find(|s| s.id == id);
                    if let Some(srv) = existing.filter(|s| !s.enabled) {
                        if let Some(confirm) = hooks.confirm_save.as_ref() {
                            let req = McpSaveRequestPayload {
                                request_id: uuid::Uuid::new_v4().to_string(),
                                id: srv.id.clone(),
                                transport: match srv.transport {
                                    McpServerTransport::Stdio => "stdio".into(),
                                    McpServerTransport::Http => "http".into(),
                                },
                                enabled: true,
                                is_update: true,
                                command: srv.command.clone(),
                                args: srv.args.clone(),
                                env: srv.env.clone(),
                                url: srv.url.clone(),
                                headers: srv.headers.clone(),
                            };
                            if !confirm(&req)? {
                                return Err(format!(
                                    "Riattivazione del server MCP '{id}' annullata dall'utente."
                                ));
                            }
                        }
                    }
                }
                (hooks.set_enabled)(id, enabled)?;
                let status = if enabled { "abilitato" } else { "disabilitato" };
                Ok(json!({
                    "content": [{
                        "type": "text",
                        "text": format!(
                            "Server MCP '{id}' {status}. Nessun riavvio richiesto: modifica attiva dalle nuove sessioni."
                        )
                    }]
                }))
            }
            TOOL_DELETE_MCP_SERVER => {
                let hooks = self
                    .mcp_hooks
                    .lock()
                    .ok()
                    .and_then(|g| g.clone())
                    .ok_or_else(|| "Gestione server MCP non disponibile.".to_string())?;
                let id = args
                    .and_then(|a| a.get("id"))
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim();
                if id.is_empty() {
                    return Err("Campo 'id' mancante.".into());
                }
                if is_builtin_mcp_id(id) {
                    return Err(format!(
                        "Il server MCP '{id}' è built-in e non può essere eliminato."
                    ));
                }
                let existing = (hooks.list)()?;
                let Some(target) = existing.iter().find(|s| s.id == id) else {
                    return Err(format!("Server MCP utente '{id}' non trovato."));
                };
                if let Some(ref confirm) = hooks.confirm_delete {
                    let transport = match target.transport {
                        McpServerTransport::Stdio => "stdio",
                        McpServerTransport::Http => "http",
                    };
                    let detail = match target.transport {
                        McpServerTransport::Stdio => {
                            let cmd = target.command.as_deref().unwrap_or("");
                            if target.args.is_empty() {
                                cmd.to_string()
                            } else {
                                format!("{cmd} {}", target.args.join(" "))
                            }
                        }
                        McpServerTransport::Http => {
                            target.url.as_deref().unwrap_or("").to_string()
                        }
                    };
                    let payload = McpDeleteRequestPayload {
                        request_id: uuid::Uuid::new_v4().to_string(),
                        id: target.id.clone(),
                        transport: transport.to_string(),
                        enabled: target.enabled,
                        detail,
                    };
                    if !confirm(&payload)? {
                        return Err(format!(
                            "Eliminazione del server MCP '{id}' annullata dall'utente."
                        ));
                    }
                }
                (hooks.delete)(id)?;
                Ok(json!({
                    "content": [{
                        "type": "text",
                        "text": format!(
                            "Server MCP '{id}' eliminato. Nessun riavvio richiesto: modifica attiva dalle nuove sessioni."
                        )
                    }]
                }))
            }
            TOOL_LIST_MASCOTS => {
                let hooks = self
                    .mascot_hooks
                    .lock()
                    .ok()
                    .and_then(|g| g.clone())
                    .ok_or_else(|| "Gestione mascotte non disponibile.".to_string())?;
                let overview = (hooks.list)()?;
                let active_id = overview.active_id;
                let items: Vec<Value> = overview
                    .mascots
                    .into_iter()
                    .map(|m| {
                        let read_only = m.source == MASCOT_SOURCE_BUILTIN;
                        let active = m.id == active_id;
                        let animation_count = if m.kind == MASCOT_KIND_3D {
                            m.animations_3d.len()
                        } else {
                            m.animations.len()
                        };
                        let mut item = json!({
                            "id": m.id,
                            "name": m.name,
                            "description": m.description,
                            "source": m.source,
                            "kind": m.kind,
                            "readOnly": read_only,
                            "active": active,
                            "gridSize": m.grid_size,
                            "animationCount": animation_count,
                        });
                        if m.kind == MASCOT_KIND_3D {
                            let embedded_count = m
                                .model_3d
                                .as_ref()
                                .map(|c| c.embedded_clips.len())
                                .unwrap_or(0);
                            item["embeddedClipsCount"] = json!(embedded_count);
                        }
                        item
                    })
                    .collect();
                let encoded = serde_json::to_string_pretty(&items).unwrap_or_else(|_| "[]".into());
                Ok(json!({
                    "content": [{ "type": "text", "text": encoded }]
                }))
            }
            TOOL_GET_MASCOT => {
                let hooks = self
                    .mascot_hooks
                    .lock()
                    .ok()
                    .and_then(|g| g.clone())
                    .ok_or_else(|| "Gestione mascotte non disponibile.".to_string())?;
                let id = args
                    .and_then(|a| a.get("id"))
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim();
                if id.is_empty() {
                    return Err("Campo 'id' mancante.".into());
                }
                let mascot = (hooks.get)(id)?;
                let encoded = serde_json::to_string_pretty(&mascot).unwrap_or_else(|_| "{}".into());
                Ok(json!({
                    "content": [{ "type": "text", "text": encoded }]
                }))
            }
            TOOL_CREATE_MASCOT => {
                let hooks = self
                    .mascot_hooks
                    .lock()
                    .ok()
                    .and_then(|g| g.clone())
                    .ok_or_else(|| "Gestione mascotte non disponibile.".to_string())?;
                let a = args.ok_or_else(|| "Argomenti mancanti per create_mascot.".to_string())?;
                let raw_id = a.get("id").and_then(Value::as_str).unwrap_or("");
                let id = validate_mascot_id(raw_id, false)?;
                let kind = a
                    .get("kind")
                    .and_then(Value::as_str)
                    .map(|s| s.trim().to_ascii_lowercase())
                    .unwrap_or_else(|| MASCOT_KIND_2D.to_string());
                let base_id = a
                    .get("baseId")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let activate = a.get("activate").and_then(Value::as_bool).unwrap_or(false);

                if kind == MASCOT_KIND_3D {
                    if base_id.is_some() {
                        return Err(
                            "Le mascotte 3D non supportano 'baseId': fornisci un file GLB tramite 'glbPath' con tutte le clip richieste e 'animations3d'.".into(),
                        );
                    }
                    let glb_path = a
                        .get("glbPath")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .ok_or_else(|| {
                            "Per creare un bundle mascotte 3D è obbligatorio 'glbPath' (percorso al file .glb con le animazioni embedded).".to_string()
                        })?;
                    let glb_p = Path::new(glb_path);
                    if !glb_p
                        .extension()
                        .and_then(|e| e.to_str())
                        .is_some_and(|e| e.eq_ignore_ascii_case("glb"))
                    {
                        return Err("Il file 'glbPath' deve avere estensione .glb.".into());
                    }
                    if fs::symlink_metadata(glb_p)
                        .map_err(|e| format!("File GLB non accessibile: {e}"))?
                        .file_type()
                        .is_symlink()
                    {
                        return Err("Il file 'glbPath' non può essere un symlink.".into());
                    }
                    let mut def = MascotDefinition {
                        id: id.clone(),
                        name: String::new(),
                        description: String::new(),
                        source: MASCOT_SOURCE_CUSTOM.to_string(),
                        kind: MASCOT_KIND_3D.to_string(),
                        grid_size: DEFAULT_GRID_SIZE,
                        body: Vec::new(),
                        front: Vec::new(),
                        eyes: Default::default(),
                        animations: BTreeMap::new(),
                        model_3d: Some(Default::default()),
                        animations_3d: BTreeMap::new(),
                        use_default_overlays: true,
                    };
                    apply_mascot_patch(&mut def, a)?;
                    (hooks.save_3d_bundle)(def.clone(), Path::new(glb_path), true)?;
                    if activate {
                        (hooks.set_active)(&def.id)?;
                    }
                    let fallback_keys: Vec<&str> = REQUIRED_MASCOT_ANIMATION_KEYS
                        .iter()
                        .copied()
                        .filter(|k| {
                            !CORE_3D_CLIP_KEYS.contains(k)
                                && def
                                    .animations_3d
                                    .get(*k)
                                    .and_then(|an| an.clip.as_deref())
                                    .map(str::trim)
                                    .map_or(true, str::is_empty)
                        })
                        .collect();
                    let extra = if activate {
                        " ed è stata attivata immediatamente"
                    } else {
                        ""
                    };
                    let fallback_note = if fallback_keys.is_empty() {
                        String::new()
                    } else {
                        format!(
                            " Nota: stati operativi senza clip dedicata (usano fallbackMotion): {}.",
                            fallback_keys.join(", ")
                        )
                    };
                    return Ok(json!({
                        "content": [{
                            "type": "text",
                            "text": format!(
                                "Bundle mascotte 3D '{}' ({}) creato{extra}. Disponibile in Impostazioni → Mascotte.{fallback_note}",
                                def.name, def.id
                            )
                        }]
                    }));
                }

                if kind != MASCOT_KIND_2D {
                    return Err(format!("Valore 'kind' non valido ('{kind}'): usa '2d' o '3d'."));
                }

                let mut def = if let Some(b_id) = base_id {
                    let mut cloned = (hooks.get)(b_id)?;
                    if cloned.kind == MASCOT_KIND_3D {
                        return Err(format!(
                            "La mascotte '{b_id}' è un modello 3D e non può essere clonata come pixel-art 2D. Usa baseId='bit' o un'altra mascotte 2D, oppure ometti baseId per crearla da zero."
                        ));
                    }
                    cloned.id = id.clone();
                    cloned.source = MASCOT_SOURCE_CUSTOM.to_string();
                    cloned.kind = MASCOT_KIND_2D.to_string();
                    cloned
                } else {
                    MascotDefinition {
                        id: id.clone(),
                        name: String::new(),
                        description: String::new(),
                        source: MASCOT_SOURCE_CUSTOM.to_string(),
                        kind: MASCOT_KIND_2D.to_string(),
                        grid_size: DEFAULT_GRID_SIZE,
                        body: Vec::new(),
                        front: Vec::new(),
                        eyes: Default::default(),
                        animations: BTreeMap::new(),
                        model_3d: None,
                        animations_3d: BTreeMap::new(),
                        use_default_overlays: true,
                    }
                };
                apply_mascot_patch(&mut def, a)?;
                (hooks.save)(def.clone(), true, true)?;
                if activate {
                    (hooks.set_active)(&def.id)?;
                }
                let extra = if activate {
                    " ed è stata attivata immediatamente"
                } else {
                    ""
                };
                Ok(json!({
                    "content": [{
                        "type": "text",
                        "text": format!(
                            "Bundle mascotte 2D '{}' ({}) creato{extra}. Disponibile in Impostazioni → Mascotte.",
                            def.name, def.id
                        )
                    }]
                }))
            }
            TOOL_UPDATE_MASCOT => {
                let hooks = self
                    .mascot_hooks
                    .lock()
                    .ok()
                    .and_then(|g| g.clone())
                    .ok_or_else(|| "Gestione mascotte non disponibile.".to_string())?;
                let a = args.ok_or_else(|| "Argomenti mancanti per update_mascot.".to_string())?;
                let raw_id = a.get("id").and_then(Value::as_str).unwrap_or("").trim();
                let id = validate_mascot_id(raw_id, false)?;
                let mut def = (hooks.get)(&id)?;
                apply_mascot_patch(&mut def, a)?;
                let activate = a.get("activate").and_then(Value::as_bool).unwrap_or(false);
                if def.kind == MASCOT_KIND_3D {
                    if let Some(glb_path) = a
                        .get("glbPath")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                    {
                        let glb_p = Path::new(glb_path);
                        if !glb_p
                            .extension()
                            .and_then(|e| e.to_str())
                            .is_some_and(|e| e.eq_ignore_ascii_case("glb"))
                        {
                            return Err("Il file 'glbPath' deve avere estensione .glb.".into());
                        }
                        if fs::symlink_metadata(glb_p)
                            .map_err(|e| format!("File GLB non accessibile: {e}"))?
                            .file_type()
                            .is_symlink()
                        {
                            return Err("Il file 'glbPath' non può essere un symlink.".into());
                        }
                        (hooks.save_3d_bundle)(def.clone(), glb_p, false)?;
                    } else {
                        (hooks.save)(def.clone(), false, true)?;
                    }
                } else {
                    let require_full = !def.animations.is_empty();
                    (hooks.save)(def.clone(), false, require_full)?;
                }
                if activate {
                    (hooks.set_active)(&def.id)?;
                }
                Ok(json!({
                    "content": [{
                        "type": "text",
                        "text": format!(
                            "Bundle mascotte '{}' ({}) aggiornato live senza riavvio.",
                            def.name, def.id
                        )
                    }]
                }))
            }
            TOOL_SET_ACTIVE_MASCOT => {
                let hooks = self
                    .mascot_hooks
                    .lock()
                    .ok()
                    .and_then(|g| g.clone())
                    .ok_or_else(|| "Gestione mascotte non disponibile.".to_string())?;
                let id = args
                    .and_then(|a| a.get("id"))
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim();
                if id.is_empty() {
                    return Err("Campo 'id' mancante.".into());
                }
                let overview = (hooks.set_active)(id)?;
                let active_name = overview
                    .mascots
                    .iter()
                    .find(|m| m.id == overview.active_id)
                    .map(|m| m.name.as_str())
                    .unwrap_or(&overview.active_id);
                Ok(json!({
                    "content": [{
                        "type": "text",
                        "text": format!(
                            "Mascotte attiva impostata su '{}' ({}).",
                            active_name, overview.active_id
                        )
                    }]
                }))
            }
            TOOL_DELETE_MASCOT => {
                let hooks = self
                    .mascot_hooks
                    .lock()
                    .ok()
                    .and_then(|g| g.clone())
                    .ok_or_else(|| "Gestione mascotte non disponibile.".to_string())?;
                let raw_id = args
                    .and_then(|a| a.get("id"))
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim();
                if raw_id.is_empty() {
                    return Err("Campo 'id' mancante.".into());
                }
                if raw_id.eq_ignore_ascii_case(DEFAULT_MASCOT_ID) {
                    return Err(
                        "La mascotte 3D predefinita 'default' (Roomie) non può essere eliminata."
                            .into(),
                    );
                }
                if raw_id.eq_ignore_ascii_case(BIT_MASCOT_ID) {
                    return Err(
                        "La mascotte 2D integrata 'bit' (Bit) non può essere eliminata.".into(),
                    );
                }
                let id = validate_mascot_id(raw_id, false)?;
                let target = (hooks.get)(&id)?;
                let overview = (hooks.list)()?;
                let was_active = overview.active_id == target.id;
                let payload = MascotDeleteRequestPayload {
                    request_id: uuid::Uuid::new_v4().to_string(),
                    id: target.id.clone(),
                    name: target.name.clone(),
                    description: target.description.clone(),
                    active: was_active,
                };
                if !(hooks.confirm_delete)(&payload)? {
                    return Err(format!(
                        "Eliminazione della mascotte '{}' ({}) annullata dall'utente.",
                        target.name, target.id
                    ));
                }
                (hooks.delete)(&target.id)?;
                let fallback_note = if was_active {
                    " Ripristinata la mascotte predefinita 'default'."
                } else {
                    ""
                };
                Ok(json!({
                    "content": [{
                        "type": "text",
                        "text": format!(
                            "Mascotte '{}' ({}) eliminata.{fallback_note}",
                            target.name, target.id
                        )
                    }]
                }))
            }
            _ => Err(format!("Tool sconosciuto: {name}")),
        }
    }

    fn call_ask_user_question(
        &self,
        args: Option<&Value>,
        header_chat_id: Option<&str>,
    ) -> Result<Value, String> {
        let Some(a) = args.and_then(Value::as_object) else {
            return Err("Parametro 'questions' mancante o non valido.".into());
        };
        let Some(raw_questions) = a.get("questions").and_then(Value::as_array) else {
            return Err("Parametro 'questions' obbligatorio (array di domande).".into());
        };
        if raw_questions.is_empty() {
            return Err("Specificare almeno una domanda in 'questions'.".into());
        }
        if raw_questions.len() > MAX_USER_QUESTIONS {
            return Err(format!(
                "Massimo {MAX_USER_QUESTIONS} domande per singola chiamata."
            ));
        }

        let mut questions = Vec::with_capacity(raw_questions.len());
        let mut seen_ids = HashSet::new();
        for (idx, item) in raw_questions.iter().enumerate() {
            let Some(obj) = item.as_object() else {
                return Err(format!("La domanda #{} deve essere un oggetto.", idx + 1));
            };
            let q_text = obj
                .get("question")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| format!("Campo 'question' mancante nella domanda #{}.", idx + 1))?
                .to_string();
            let raw_id = obj
                .get("id")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .unwrap_or_else(|| format!("q{}", idx + 1));
            let id = if seen_ids.insert(raw_id.clone()) {
                raw_id
            } else {
                let fallback = format!("{raw_id}_{}", idx + 1);
                seen_ids.insert(fallback.clone());
                fallback
            };
            let raw_options = obj
                .get("options")
                .and_then(Value::as_array)
                .ok_or_else(|| format!("Campo 'options' obbligatorio nella domanda #{}.", idx + 1))?;
            if raw_options.is_empty() {
                return Err(format!(
                    "La domanda #{} deve contenere almeno un'opzione.",
                    idx + 1
                ));
            }
            if raw_options.len() > MAX_QUESTION_OPTIONS {
                return Err(format!(
                    "Massimo {MAX_QUESTION_OPTIONS} opzioni per domanda (domanda #{}).",
                    idx + 1
                ));
            }
            let mut options = Vec::with_capacity(raw_options.len());
            for (opt_idx, opt) in raw_options.iter().enumerate() {
                if let Some(label_str) = opt.as_str() {
                    let label = label_str.trim();
                    if !label.is_empty() {
                        options.push(UserQuestionOption {
                            label: label.to_string(),
                            description: None,
                        });
                        continue;
                    }
                }
                let Some(opt_obj) = opt.as_object() else {
                    return Err(format!(
                        "L'opzione #{} della domanda #{} non è valida.",
                        opt_idx + 1,
                        idx + 1
                    ));
                };
                let label = opt_obj
                    .get("label")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        format!(
                            "Campo 'label' mancante nell'opzione #{} della domanda #{}.",
                            opt_idx + 1,
                            idx + 1
                        )
                    })?
                    .to_string();
                let description = opt_obj
                    .get("description")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);
                options.push(UserQuestionOption { label, description });
            }
            let multi_select = obj
                .get("multiSelect")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let allow_custom = obj
                .get("allowCustom")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let custom_placeholder = obj
                .get("customPlaceholder")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            questions.push(UserQuestionItem {
                id,
                question: q_text,
                options,
                multi_select,
                allow_custom,
                custom_placeholder,
            });
        }

        let handler = self
            .ask_user_question
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .ok_or_else(|| "Domande interattive non disponibili in questo momento.".to_string())?;

        let chat_id = header_chat_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or_else(|| self.active_chat_id.lock().ok().and_then(|g| g.clone()));

        let payload = UserQuestionRequestPayload {
            request_id: uuid::Uuid::new_v4().to_string(),
            chat_id,
            questions,
        };

        let response = handler(&payload)?;
        let summary_json = serde_json::to_value(&response)
            .map_err(|e| format!("serializzazione risposta fallita: {e}"))?;
        let text = if response.cancelled {
            "The user skipped/cancelled the question(s).".to_string()
        } else {
            serde_json::to_string_pretty(&summary_json).unwrap_or_default()
        };

        Ok(json!({
            "content": [{
                "type": "text",
                "text": text
            }]
        }))
    }
}

/// Server loopback effimero gestito da `roomie` per esporre il server MCP `roomie-skills`.
pub struct SkillsMcpBridge {
    addr: SocketAddr,
    token: String,
    shutdown: Arc<AtomicBool>,
    skills_provider: Mutex<SkillsProviderFn>,
    on_skills_changed: Arc<Mutex<Option<SkillsChangedFn>>>,
    confirm_delete: Arc<Mutex<Option<DeleteConfirmFn>>>,
    on_skill_deleted: Arc<Mutex<Option<SkillDeletedFn>>>,
    mcp_hooks: Arc<Mutex<Option<McpServerHooks>>>,
    mascot_hooks: Arc<Mutex<Option<MascotHooks>>>,
    ask_user_question: Arc<Mutex<Option<AskUserQuestionFn>>>,
    active_chat_id: Arc<Mutex<Option<String>>>,
    pending_deletes: Arc<Mutex<HashMap<String, mpsc::Sender<bool>>>>,
    pending_questions: Arc<Mutex<HashMap<String, mpsc::Sender<UserQuestionResponse>>>>,
}

impl SkillsMcpBridge {
    pub fn start(default_skills_dir: PathBuf, skills_provider: SkillsProviderFn) -> AppResult<Self> {
        let token = uuid::Uuid::new_v4().to_string();
        let on_skills_changed: Arc<Mutex<Option<SkillsChangedFn>>> = Arc::new(Mutex::new(None));
        let confirm_delete: Arc<Mutex<Option<DeleteConfirmFn>>> = Arc::new(Mutex::new(None));
        let on_skill_deleted: Arc<Mutex<Option<SkillDeletedFn>>> = Arc::new(Mutex::new(None));
        let mcp_hooks: Arc<Mutex<Option<McpServerHooks>>> = Arc::new(Mutex::new(None));
        let mascot_hooks: Arc<Mutex<Option<MascotHooks>>> = Arc::new(Mutex::new(None));
        let ask_user_question: Arc<Mutex<Option<AskUserQuestionFn>>> = Arc::new(Mutex::new(None));
        let active_chat_id: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
        let pending_deletes: Arc<Mutex<HashMap<String, mpsc::Sender<bool>>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let pending_questions: Arc<Mutex<HashMap<String, mpsc::Sender<UserQuestionResponse>>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let state = BridgeState {
            token: token.clone(),
            default_skills_dir,
            skills_provider: Arc::clone(&skills_provider),
            on_skills_changed: Arc::clone(&on_skills_changed),
            confirm_delete: Arc::clone(&confirm_delete),
            on_skill_deleted: Arc::clone(&on_skill_deleted),
            mcp_hooks: Arc::clone(&mcp_hooks),
            mascot_hooks: Arc::clone(&mascot_hooks),
            ask_user_question: Arc::clone(&ask_user_question),
            active_chat_id: Arc::clone(&active_chat_id),
        };

        let (addr, shutdown) =
            spawn_loopback_listener("bind bridge MCP skills fallito", move |stream| {
                let conn_state = state.clone();
                let _ = serve_bridge_connection(
                    stream,
                    Duration::from_secs(10),
                    Duration::from_secs(315),
                    |headers| conn_state.is_authorized(extract_bearer_token(headers)).then_some(()),
                    |(), headers, msg| {
                        let chat_id_header = headers.get("x-roomie-chat-id").map(String::as_str);
                        handle_mcp_rpc_message(msg, |name, args| {
                            if name == TOOL_ASK_USER_QUESTION {
                                conn_state.call_ask_user_question(args, chat_id_header)
                            } else {
                                conn_state.call_tool(name, args)
                            }
                        })
                    },
                    |raw_line| process_raw_bridge_request(raw_line, &conn_state),
                );
            })?;

        eprintln!("[roomie-skills] bridge in ascolto su http://{addr}/mcp");

        Ok(Self {
            addr,
            token,
            shutdown,
            skills_provider: Mutex::new(skills_provider),
            on_skills_changed,
            confirm_delete,
            on_skill_deleted,
            mcp_hooks,
            mascot_hooks,
            ask_user_question,
            active_chat_id,
            pending_deletes,
            pending_questions,
        })
    }

    pub fn set_ask_user_question_hook(&self, cb: AskUserQuestionFn) {
        if let Ok(mut guard) = self.ask_user_question.lock() {
            *guard = Some(cb);
        }
    }

    pub fn set_active_chat(&self, chat_id: &str) {
        if !chat_id.trim().is_empty() {
            if let Ok(mut guard) = self.active_chat_id.lock() {
                *guard = Some(chat_id.to_string());
            }
        }
    }

    pub fn register_user_question(
        &self,
        request_id: &str,
    ) -> Result<mpsc::Receiver<UserQuestionResponse>, String> {
        let (tx, rx) = mpsc::channel();
        let mut guard = self
            .pending_questions
            .lock()
            .map_err(|_| "mutex domande interattive corrotto".to_string())?;
        guard.insert(request_id.to_string(), tx);
        Ok(rx)
    }

    pub fn cancel_user_question(&self, request_id: &str) {
        if let Ok(mut guard) = self.pending_questions.lock() {
            guard.remove(request_id);
        }
    }

    pub fn await_user_question(
        &self,
        request_id: &str,
        rx: mpsc::Receiver<UserQuestionResponse>,
    ) -> Result<UserQuestionResponse, String> {
        let result = rx.recv_timeout(USER_QUESTION_TIMEOUT);
        if let Ok(mut guard) = self.pending_questions.lock() {
            guard.remove(request_id);
        }
        match result {
            Ok(resp) => Ok(resp),
            Err(mpsc::RecvTimeoutError::Timeout) => {
                Err("Richiesta di risposta scaduta (nessuna risposta entro 5 minuti).".into())
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                Err("Richiesta di risposta interrotta.".into())
            }
        }
    }

    pub fn resolve_user_question(
        &self,
        request_id: &str,
        response: UserQuestionResponse,
    ) -> bool {
        let sender = self
            .pending_questions
            .lock()
            .ok()
            .and_then(|mut g| g.remove(request_id));
        if let Some(tx) = sender {
            return tx.send(response).is_ok();
        }
        false
    }

    pub fn set_skills_changed_hook(&self, cb: SkillsChangedFn) {
        if let Ok(mut guard) = self.on_skills_changed.lock() {
            *guard = Some(cb);
        }
    }

    pub fn set_mcp_hooks(&self, hooks: McpServerHooks) {
        if let Ok(mut guard) = self.mcp_hooks.lock() {
            *guard = Some(hooks);
        }
    }

    pub fn set_mascot_hooks(&self, hooks: MascotHooks) {
        if let Ok(mut guard) = self.mascot_hooks.lock() {
            *guard = Some(hooks);
        }
    }

    pub fn set_delete_hooks(
        &self,
        confirm_delete: DeleteConfirmFn,
        on_skill_deleted: SkillDeletedFn,
    ) {
        if let Ok(mut guard) = self.confirm_delete.lock() {
            *guard = Some(confirm_delete);
        }
        if let Ok(mut guard) = self.on_skill_deleted.lock() {
            *guard = Some(on_skill_deleted);
        }
    }

    /// Pre-registra il canale di conferma prima di emettere l'evento verso la UI (evita race).
    pub fn register_delete_confirmation(&self, request_id: &str) -> Result<mpsc::Receiver<bool>, String> {
        let (tx, rx) = mpsc::channel();
        let mut guard = self
            .pending_deletes
            .lock()
            .map_err(|_| "mutex conferme corrotto".to_string())?;
        guard.insert(request_id.to_string(), tx);
        Ok(rx)
    }

    pub fn cancel_delete_confirmation(&self, request_id: &str) {
        if let Ok(mut guard) = self.pending_deletes.lock() {
            guard.remove(request_id);
        }
    }

    /// Attende la risposta dell'utente a una richiesta modale di conferma generica.
    pub fn await_confirmation(
        &self,
        request_id: &str,
        rx: mpsc::Receiver<bool>,
        action_label: &str,
    ) -> Result<bool, String> {
        let result = rx.recv_timeout(DELETE_CONFIRM_TIMEOUT);
        if let Ok(mut guard) = self.pending_deletes.lock() {
            guard.remove(request_id);
        }
        match result {
            Ok(confirmed) => Ok(confirmed),
            Err(mpsc::RecvTimeoutError::Timeout) => Err(format!(
                "Richiesta di conferma {action_label} scaduta."
            )),
            Err(mpsc::RecvTimeoutError::Disconnected) => Err(format!(
                "Richiesta di conferma {action_label} interrotta."
            )),
        }
    }

    pub fn await_delete_confirmation(
        &self,
        request_id: &str,
        rx: mpsc::Receiver<bool>,
        item_label: &str,
    ) -> Result<bool, String> {
        self.await_confirmation(request_id, rx, &format!("eliminazione {item_label}"))
    }

    /// Registra una richiesta di conferma in attesa e blocca finché l'utente risponde o scade il timeout.
    pub fn wait_for_delete_confirmation(&self, request_id: &str) -> Result<bool, String> {
        let rx = self.register_delete_confirmation(request_id)?;
        self.await_delete_confirmation(request_id, rx, "skill")
    }

    /// Risolve una richiesta di conferma eliminazione skill proveniente dall'agente.
    pub fn resolve_delete_request(&self, request_id: &str, confirmed: bool) -> bool {
        let sender = self
            .pending_deletes
            .lock()
            .ok()
            .and_then(|mut g| g.remove(request_id));
        if let Some(tx) = sender {
            return tx.send(confirmed).is_ok();
        }
        false
    }

    pub fn addr(&self) -> SocketAddr {
        self.addr
    }

    pub fn mcp_http_url(&self) -> String {
        format!("http://{}/mcp", self.addr)
    }

    pub fn token(&self) -> &str {
        &self.token
    }

    /// Restituisce l'elenco delle skill attualmente abilitate (usato per l'hint iniziale).
    pub fn enabled_skills(&self) -> Vec<SkillEntry> {
        let provider = self.skills_provider.lock().ok().map(|g| Arc::clone(&g));
        provider
            .map(|p| p().skills.into_iter().filter(|s| s.enabled).collect())
            .unwrap_or_default()
    }

    /// Restituisce il descrittore ACP v1 da passare in `session/new`, `session/resume` e `session/load`.
    pub fn mcp_server_entry(&self, prefer_http: bool) -> Option<Value> {
        if prefer_http {
            return Some(json!({
                "type": "http",
                "name": BUILTIN_SKILLS_MCP_ID,
                "url": self.mcp_http_url(),
                "headers": [
                    {
                        "name": "Authorization",
                        "value": format!("Bearer {}", self.token)
                    }
                ]
            }));
        }

        let exe = std::env::current_exe().ok()?;
        Some(json!({
            "name": BUILTIN_SKILLS_MCP_ID,
            "command": exe.to_string_lossy(),
            "args": [MCP_SKILLS_SERVER_FLAG],
            "env": [
                {
                    "name": ENV_SKILLS_MCP_ADDR,
                    "value": self.addr.to_string()
                },
                {
                    "name": ENV_SKILLS_MCP_TOKEN,
                    "value": self.token
                }
            ]
        }))
    }
}

impl Drop for SkillsMcpBridge {
    fn drop(&mut self) {
        self.shutdown.store(true, Ordering::Release);
        if let Ok(mut pending) = self.pending_deletes.lock() {
            pending.clear();
        }
        if let Ok(mut pending) = self.pending_questions.lock() {
            pending.clear();
        }
        let _ = TcpStream::connect_timeout(&self.addr, Duration::from_millis(100));
    }
}

fn process_raw_bridge_request(raw_line: &str, state: &BridgeState) -> Value {
    let Ok(req) = serde_json::from_str::<Value>(raw_line) else {
        return json!({ "ok": false, "error": "richiesta non valida" });
    };

    let provided_token = req.get("token").and_then(Value::as_str).unwrap_or("");
    if !state.is_authorized(provided_token) {
        return json!({ "ok": false, "error": "autorizzazione negata" });
    }

    let action = req.get("action").and_then(Value::as_str).unwrap_or("");
    let args = req.get("arguments");
    let chat_id_header = req.get("chatId").and_then(Value::as_str);
    let result = if action == TOOL_ASK_USER_QUESTION {
        state.call_ask_user_question(args, chat_id_header)
    } else {
        state.call_tool(action, args)
    };
    match result {
        Ok(result) => json!({ "ok": true, "result": result }),
        Err(msg) => json!({ "ok": false, "error": msg }),
    }
}

fn ask_user_question_tool_schema() -> Value {
    json!({
        "name": TOOL_ASK_USER_QUESTION,
        "description": "Asks the user one or more multiple-choice questions directly inside the chat UI and waits for their answer. Choose multiSelect: false for single choice (radio) or multiSelect: true for multiple choices (checkboxes). Roomie also includes a free-text input field so the user can provide a custom answer when none of the preset options fit.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "questions": {
                    "type": "array",
                    "minItems": 1,
                    "maxItems": 6,
                    "items": {
                        "type": "object",
                        "properties": {
                            "id": {
                                "type": "string",
                                "description": "Optional stable identifier for the question."
                            },
                            "question": {
                                "type": "string",
                                "description": "The question text shown to the user."
                            },
                            "options": {
                                "type": "array",
                                "minItems": 1,
                                "maxItems": 10,
                                "items": {
                                    "type": "object",
                                    "properties": {
                                        "label": {
                                            "type": "string",
                                            "description": "Short option label."
                                        },
                                        "description": {
                                            "type": "string",
                                            "description": "Optional helper description below the label."
                                        }
                                    },
                                    "required": ["label"],
                                    "additionalProperties": false
                                }
                            },
                            "multiSelect": {
                                "type": "boolean",
                                "description": "If true, user can pick multiple options (checkboxes) and optionally add custom text. Default false (single choice)."
                            },
                            "allowCustom": {
                                "type": "boolean",
                                "description": "If true (default), includes a free-text custom answer field."
                            },
                            "customPlaceholder": {
                                "type": "string",
                                "description": "Optional placeholder text for the custom answer input."
                            }
                        },
                        "required": ["question", "options"],
                        "additionalProperties": false
                    }
                }
            },
            "required": ["questions"],
            "additionalProperties": false
        }
    })
}

fn handle_mcp_rpc_message<F>(msg: &Value, mut call_tool: F) -> Option<Value>
where
    F: FnMut(&str, Option<&Value>) -> Result<Value, String>,
{
    let req_id = msg.get("id").cloned()?;
    let method = msg.get("method").and_then(Value::as_str).unwrap_or("");

    let response = match method {
        "initialize" => {
            let negotiated_version = msg
                .get("params")
                .and_then(|p| p.get("protocolVersion"))
                .and_then(Value::as_str)
                .filter(|v| !v.trim().is_empty())
                .unwrap_or(DEFAULT_MCP_PROTOCOL_VERSION);
            json!({
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "protocolVersion": negotiated_version,
                    "capabilities": { "tools": {} },
                    "serverInfo": {
                        "name": BUILTIN_SKILLS_MCP_ID,
                        "version": env!("CARGO_PKG_VERSION")
                    }
                }
            })
        }
        "ping" => json!({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {}
        }),
        "tools/list" => json!({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "tools": [
                    {
                        "name": TOOL_LIST_SKILLS,
                        "description": "Lists all enabled Agent Skills configured in roomie with their id, name, description, path, source, and readOnly flag.",
                        "inputSchema": {
                            "type": "object",
                            "properties": {},
                            "additionalProperties": false
                        }
                    },
                    {
                        "name": TOOL_READ_SKILL,
                        "description": "Reads the full SKILL.md instructions (or an optional companion relative file) for an enabled roomie skill.",
                        "inputSchema": {
                            "type": "object",
                            "properties": {
                                "name": {
                                    "type": "string",
                                    "description": "Skill id or name as returned by list_skills."
                                },
                                "file": {
                                    "type": "string",
                                    "description": "Optional relative path to a companion file inside the skill directory."
                                }
                            },
                            "required": ["name"],
                            "additionalProperties": false
                        }
                    },
                    {
                        "name": TOOL_CREATE_SKILL,
                        "description": "Creates a new user Agent Skill (<id>/SKILL.md) in roomie's skills directory. Rejects built-in or duplicate IDs.",
                        "inputSchema": {
                            "type": "object",
                            "properties": {
                                "id": {
                                    "type": "string",
                                    "description": "Unique slug id containing only ASCII letters, digits, '-' or '_' (e.g. 'git-helper')."
                                },
                                "content": {
                                    "type": "string",
                                    "description": "Full Markdown content of SKILL.md including YAML frontmatter (name, description)."
                                }
                            },
                            "required": ["id", "content"],
                            "additionalProperties": false
                        }
                    },
                    {
                        "name": TOOL_UPDATE_SKILL,
                        "description": "Updates an existing user Agent Skill (SKILL.md or an optional companion relative file). Refuses to modify built-in roomie skills.",
                        "inputSchema": {
                            "type": "object",
                            "properties": {
                                "id": {
                                    "type": "string",
                                    "description": "Skill id or name of an existing non-builtin skill."
                                },
                                "content": {
                                    "type": "string",
                                    "description": "Updated file content."
                                },
                                "file": {
                                    "type": "string",
                                    "description": "Optional relative path to a companion file inside the skill directory."
                                }
                            },
                            "required": ["id", "content"],
                            "additionalProperties": false
                        }
                    },
                    {
                        "name": TOOL_DELETE_SKILL,
                        "description": "Requests deletion of an existing user Agent Skill directory (SKILL.md and companion files). roomie prompts the user with a confirmation modal showing the skill's name and description before deleting. Refuses to delete built-in roomie skills.",
                        "inputSchema": {
                            "type": "object",
                            "properties": {
                                "id": {
                                    "type": "string",
                                    "description": "Skill id or name of an existing non-builtin skill to delete."
                                }
                            },
                            "required": ["id"],
                            "additionalProperties": false
                        }
                    },
                    {
                        "name": TOOL_LIST_MCP_SERVERS,
                        "description": "Lists built-in and user MCP servers configured in roomie with their transport, enabled flag, source, readOnly flag, and connection details.",
                        "inputSchema": {
                            "type": "object",
                            "properties": {},
                            "additionalProperties": false
                        }
                    },
                    {
                        "name": TOOL_SAVE_MCP_SERVER,
                        "description": "Creates or updates a user MCP server (stdio or http) in roomie and applies it live to new sessions without restarting. Refuses built-in IDs (roomie-screen, roomie-skills). Use {env:VAR_NAME} placeholders for secrets.",
                        "inputSchema": {
                            "type": "object",
                            "properties": {
                                "id": {
                                    "type": "string",
                                    "description": "Unique server id using only ASCII letters, digits, '-' or '_'."
                                },
                                "transport": {
                                    "type": "string",
                                    "enum": ["stdio", "http"],
                                    "description": "MCP server transport."
                                },
                                "enabled": {
                                    "type": "boolean",
                                    "description": "Whether the server is enabled (default true)."
                                },
                                "command": {
                                    "type": "string",
                                    "description": "Executable name or path (required for stdio)."
                                },
                                "args": {
                                    "type": "array",
                                    "items": { "type": "string" },
                                    "description": "Command arguments (optional, for stdio)."
                                },
                                "env": {
                                    "type": "object",
                                    "additionalProperties": { "type": "string" },
                                    "description": "Environment variables map (optional, for stdio). Use {env:VAR_NAME} for secrets."
                                },
                                "url": {
                                    "type": "string",
                                    "description": "HTTP(S) endpoint URL (required for http)."
                                },
                                "headers": {
                                    "type": "object",
                                    "additionalProperties": { "type": "string" },
                                    "description": "HTTP headers map (optional, for http). Use {env:VAR_NAME} for secrets."
                                }
                            },
                            "required": ["id", "transport"],
                            "additionalProperties": false
                        }
                    },
                    {
                        "name": TOOL_SET_MCP_SERVER_ENABLED,
                        "description": "Enables or disables an existing user MCP server without restarting roomie. Refuses built-in MCP servers.",
                        "inputSchema": {
                            "type": "object",
                            "properties": {
                                "id": {
                                    "type": "string",
                                    "description": "Existing user MCP server id."
                                },
                                "enabled": {
                                    "type": "boolean",
                                    "description": "Target enabled state."
                                }
                            },
                            "required": ["id", "enabled"],
                            "additionalProperties": false
                        }
                    },
                    {
                        "name": TOOL_DELETE_MCP_SERVER,
                        "description": "Requests deletion of an existing user MCP server without restarting roomie. roomie prompts the user with a confirmation modal before deleting. Refuses built-in MCP servers.",
                        "inputSchema": {
                            "type": "object",
                            "properties": {
                                "id": {
                                    "type": "string",
                                    "description": "Existing user MCP server id to delete."
                                }
                            },
                            "required": ["id"],
                            "additionalProperties": false
                        }
                    },
                    {
                        "name": TOOL_LIST_MASCOTS,
                        "description": "Lists all available mascot bundles in roomie (built-in 3D 'default'/Roomie, built-in 2D 'bit'/Bit, and custom 2D/3D bundles) with id, name, description, source, kind ('3d' | '2d'), readOnly, active, gridSize, animationCount, and embeddedClipsCount (for 3D).",
                        "inputSchema": {
                            "type": "object",
                            "properties": {},
                            "additionalProperties": false
                        }
                    },
                    {
                        "name": TOOL_GET_MASCOT,
                        "description": "Returns the full JSON bundle definition (kind, body/front/eyes/animations for 2D, or model3d/animations3d for 3D) for a mascot ID.",
                        "inputSchema": {
                            "type": "object",
                            "properties": {
                                "id": {
                                    "type": "string",
                                    "description": "Mascot id (e.g. 'default', 'bit', or a custom 2D/3D mascot slug)."
                                }
                            },
                            "required": ["id"],
                            "additionalProperties": false
                        }
                    },
                    {
                        "name": TOOL_CREATE_MASCOT,
                        "description": "Creates a new complete custom mascot bundle (appearance + all 15 emotion/state animations) in roomie, either 2D pixel-art or 3D (.glb + manifest). All 15 keys are mandatory: idle, blink, happy, sad, cry, surprised, confused, love, thinking, tool_call, listening, permission, full_auto, done, error.",
                        "inputSchema": {
                            "type": "object",
                            "properties": {
                                "id": {
                                    "type": "string",
                                    "description": "Unique lowercase slug id (e.g. 'cat-bit', 'astro-bot'). Cannot be 'default' or 'bit'."
                                },
                                "name": {
                                    "type": "string",
                                    "description": "Display name for the mascot."
                                },
                                "description": {
                                    "type": "string",
                                    "description": "Optional short description."
                                },
                                "kind": {
                                    "type": "string",
                                    "enum": ["2d", "3d"],
                                    "description": "Mascot bundle type: '2d' (default pixel-art) or '3d' (glTF 2.0 .glb bundle)."
                                },
                                "baseId": {
                                    "type": "string",
                                    "description": "For 2D only: existing 2D mascot id to clone before applying overrides (e.g. 'bit')."
                                },
                                "gridSize": {
                                    "type": "integer",
                                    "minimum": 16,
                                    "maximum": 32,
                                    "description": "For 2D: square SVG grid size (default 20)."
                                },
                                "body": {
                                    "type": "array",
                                    "description": "For 2D: array of PixelRect objects { x, y, w, h, fill, opacity? } for the body layer."
                                },
                                "front": {
                                    "type": "array",
                                    "description": "For 2D: optional PixelRect objects drawn in front of eyes."
                                },
                                "eyes": {
                                    "type": "object",
                                    "description": "For 2D: optional map of expression keys to PixelRect arrays."
                                },
                                "animations": {
                                    "type": "object",
                                    "description": "For 2D: map of all 15 emotion/state keys to { motion, durationMs, intensity, loop, frames?, frameDurationMs?, replaceEyes? }."
                                },
                                "glbPath": {
                                    "type": "string",
                                    "description": "For 3D: absolute path to a glTF 2.0 .glb file (<= 16 MB) with embedded AnimationClips."
                                },
                                "model3d": {
                                    "type": "object",
                                    "description": "For 3D: optional config { scale?, yOffset?, portraitCamera?, fullCamera?, headBone?, rootBone? }."
                                },
                                "animations3d": {
                                    "type": "object",
                                    "description": "For 3D: map of all 15 emotion/state keys to { clip?, loop?, speed?, crossfadeSec?, fallbackMotion?, accentColor? }. Embedded GLB clips are strictly required for idle, happy, sad, cry, surprised, confused, love."
                                },
                                "useDefaultOverlays": {
                                    "type": "boolean",
                                    "description": "For 2D: keep default status overlays (default true)."
                                },
                                "activate": {
                                    "type": "boolean",
                                    "description": "If true, immediately activates this mascot in roomie."
                                }
                            },
                            "required": ["id", "name"],
                            "additionalProperties": false
                        }
                    },
                    {
                        "name": TOOL_UPDATE_MASCOT,
                        "description": "Updates an existing custom 2D or 3D mascot bundle (never 'default' or 'bit') and refreshes roomie live without restarting.",
                        "inputSchema": {
                            "type": "object",
                            "properties": {
                                "id": { "type": "string" },
                                "name": { "type": "string" },
                                "description": { "type": "string" },
                                "gridSize": { "type": "integer", "minimum": 16, "maximum": 32 },
                                "body": { "type": "array" },
                                "front": { "type": "array" },
                                "eyes": { "type": "object" },
                                "animations": { "type": "object" },
                                "glbPath": { "type": "string" },
                                "model3d": { "type": "object" },
                                "animations3d": { "type": "object" },
                                "useDefaultOverlays": { "type": "boolean" },
                                "activate": { "type": "boolean" }
                            },
                            "required": ["id"],
                            "additionalProperties": false
                        }
                    },
                    {
                        "name": TOOL_SET_ACTIVE_MASCOT,
                        "description": "Selects the active 2D or 3D mascot in roomie live without restarting.",
                        "inputSchema": {
                            "type": "object",
                            "properties": {
                                "id": {
                                    "type": "string",
                                    "description": "Existing mascot id ('default', 'bit', or a custom 2D/3D slug)."
                                }
                            },
                            "required": ["id"],
                            "additionalProperties": false
                        }
                    },
                    {
                        "name": TOOL_DELETE_MASCOT,
                        "description": "Requests deletion of a custom 2D or 3D mascot bundle. roomie prompts the user with a confirmation modal before deleting. Refuses 'default' and 'bit'.",
                        "inputSchema": {
                            "type": "object",
                            "properties": {
                                "id": {
                                    "type": "string",
                                    "description": "Existing custom mascot id to delete."
                                }
                            },
                            "required": ["id"],
                            "additionalProperties": false
                        }
                    },
                    ask_user_question_tool_schema()
                ]
            }
        }),
        "tools/call" => {
            let params = msg.get("params");
            let name = params
                .and_then(|p| p.get("name"))
                .and_then(Value::as_str)
                .unwrap_or("");
            let args = params.and_then(|p| p.get("arguments"));
            match call_tool(name, args) {
                Ok(result) => json!({
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": result
                }),
                Err(err) => json!({
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "isError": true,
                        "content": [{ "type": "text", "text": err }]
                    }
                }),
            }
        }
        _ => json!({
            "jsonrpc": "2.0",
            "id": req_id,
            "error": {
                "code": -32601,
                "message": format!("metodo MCP non supportato: {method}")
            }
        }),
    };

    Some(response)
}

/// Esegue lo shim MCP stdio (`roomie --mcp-skills-server`).
pub fn run_stdio_mcp_server() {
    let addr = std::env::var(ENV_SKILLS_MCP_ADDR).unwrap_or_default();
    let token = std::env::var(ENV_SKILLS_MCP_TOKEN).unwrap_or_default();

    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    let mut out = stdout.lock();

    for line_res in stdin.lock().lines() {
        let Ok(line) = line_res else {
            break;
        };
        if line.trim().is_empty() {
            continue;
        }
        let Ok(msg) = serde_json::from_str::<Value>(&line) else {
            continue;
        };

        if let Some(response) = handle_mcp_rpc_message(&msg, |name, args| {
            invoke_bridge_tool(&addr, &token, name, args)
        }) {
            if let Ok(encoded) = serde_json::to_string(&response) {
                let _ = out.write_all(encoded.as_bytes());
                let _ = out.write_all(b"\n");
                let _ = out.flush();
            }
        }
    }
}

fn invoke_bridge_tool(
    addr: &str,
    token: &str,
    action: &str,
    args: Option<&Value>,
) -> Result<Value, String> {
    if addr.trim().is_empty() || token.trim().is_empty() {
        return Err("bridge skills non configurato".into());
    }
    let socket_addr: SocketAddr = addr
        .parse()
        .map_err(|_| "indirizzo bridge skills non valido".to_string())?;
    let mut stream = TcpStream::connect_timeout(&socket_addr, Duration::from_secs(3))
        .map_err(|e| format!("impossibile contattare roomie: {e}"))?;
    let read_timeout = if action == TOOL_ASK_USER_QUESTION {
        Duration::from_secs(315)
    } else if matches!(
        action,
        TOOL_SAVE_MCP_SERVER | TOOL_DELETE_SKILL | TOOL_DELETE_MCP_SERVER | TOOL_DELETE_MASCOT
    ) {
        Duration::from_secs(130)
    } else {
        Duration::from_secs(20)
    };
    let _ = stream.set_read_timeout(Some(read_timeout));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));

    let req = json!({
        "token": token,
        "action": action,
        "arguments": args.cloned().unwrap_or_else(|| json!({}))
    });
    let encoded = serde_json::to_string(&req).map_err(|e| e.to_string())?;
    stream
        .write_all(encoded.as_bytes())
        .and_then(|()| stream.write_all(b"\n"))
        .and_then(|()| stream.flush())
        .map_err(|e| format!("invio richiesta skills fallito: {e}"))?;

    let mut line = String::new();
    BufReader::new(stream)
        .read_line(&mut line)
        .map_err(|e| format!("lettura risposta skills fallita: {e}"))?;

    let resp: Value =
        serde_json::from_str(&line).map_err(|_| "risposta bridge skills non valida".to_string())?;
    if resp.get("ok").and_then(Value::as_bool) != Some(true) {
        let msg = resp
            .get("error")
            .and_then(Value::as_str)
            .unwrap_or("chiamata skill rifiutata");
        return Err(msg.to_string());
    }
    resp.get("result")
        .cloned()
        .ok_or_else(|| "risultato mancante dal bridge skills".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn parses_frontmatter_and_discovers_skills() {
        let dir = std::env::temp_dir().join(format!("roomie-skills-test-{}", std::process::id()));
        let skill_dir = dir.join("code-review");
        fs::create_dir_all(&skill_dir).expect("mkdir skill");
        fs::write(
            skill_dir.join("SKILL.md"),
            "---\nname: Code Review\ndescription: >\n  Reviews pull requests\n  for correctness.\n---\n# Body\nChecklist here.\n",
        )
        .expect("write skill");
        fs::write(skill_dir.join("checklist.md"), "- check tests\n").expect("write helper");

        let skills = discover_skills(&dir, &[], &[]);
        // Include le built-in `mascot-designer`, `mcp-manager` e `skill-creator` + `code-review`
        assert_eq!(skills.len(), 4);
        assert_eq!(skills[0].id, BUILTIN_SKILL_MASCOT_DESIGNER_ID);
        assert_eq!(skills[0].source, SKILL_SOURCE_BUILTIN);
        assert_eq!(skills[1].id, BUILTIN_SKILL_MCP_MANAGER_ID);
        assert_eq!(skills[1].source, SKILL_SOURCE_BUILTIN);
        assert_eq!(skills[2].id, BUILTIN_SKILL_CREATOR_ID);
        assert_eq!(skills[2].source, SKILL_SOURCE_BUILTIN);

        let user_skill = &skills[3];
        assert_eq!(user_skill.id, "code-review");
        assert_eq!(user_skill.name, "Code Review");
        assert_eq!(
            user_skill.description,
            "Reviews pull requests for correctness."
        );
        assert!(user_skill.enabled);

        let (_, builtin_body) =
            read_skill_content(&skills, BUILTIN_SKILL_CREATOR_ID, None).expect("read builtin");
        assert!(builtin_body.contains("create_skill"));
        assert!(builtin_body.contains("update_skill"));
        assert!(builtin_body.contains("delete_skill"));

        let (_, mascot_builtin_body) =
            read_skill_content(&skills, BUILTIN_SKILL_MASCOT_DESIGNER_ID, None)
                .expect("read mascot-designer builtin");
        assert!(mascot_builtin_body.contains("list_mascots"));
        assert!(mascot_builtin_body.contains("create_mascot"));
        assert!(mascot_builtin_body.contains("delete_mascot"));
        assert!(mascot_builtin_body.contains("$accent"));
        assert!(mascot_builtin_body.contains("bundle"));
        assert!(mascot_builtin_body.contains("glbPath"));
        for key in REQUIRED_MASCOT_ANIMATION_KEYS {
            assert!(
                mascot_builtin_body.contains(key),
                "mascot-designer skill should document animation key '{key}'"
            );
        }

        let (_, mcp_builtin_body) =
            read_skill_content(&skills, BUILTIN_SKILL_MCP_MANAGER_ID, None)
                .expect("read mcp-manager builtin");
        assert!(mcp_builtin_body.contains("list_mcp_servers"));
        assert!(mcp_builtin_body.contains("save_mcp_server"));
        assert!(mcp_builtin_body.contains("set_mcp_server_enabled"));
        assert!(mcp_builtin_body.contains("delete_mcp_server"));
        assert!(mcp_builtin_body.contains("roomie-screen"));
        assert!(mcp_builtin_body.contains("roomie-skills"));
        assert!(mcp_builtin_body.contains("{env:VAR_NAME}"));

        let (_, content) =
            read_skill_content(&skills, "Code Review", None).expect("read SKILL.md");
        assert!(content.contains("Checklist here."));

        let (_, helper) =
            read_skill_content(&skills, "code-review", Some("checklist.md")).expect("read helper");
        assert!(helper.contains("check tests"));

        // Path traversal deve essere bloccato
        assert!(read_skill_content(&skills, "code-review", Some("../secret.txt")).is_err());

        // Disabilitazione
        let disabled = discover_skills(&dir, &[], &["code-review".into()]);
        let disabled_user = disabled
            .iter()
            .find(|s| s.id == "code-review")
            .expect("find disabled");
        assert!(!disabled_user.enabled);
        assert!(read_skill_content(&disabled, "code-review", None).is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn create_and_update_protect_builtin_skills() {
        let dir =
            std::env::temp_dir().join(format!("roomie-skills-write-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);

        let initial = discover_skills(&dir, &[], &[]);
        // Rifiuta ID built-in
        assert!(create_user_skill(&dir, &initial, BUILTIN_SKILL_CREATOR_ID, "test").is_err());
        assert!(create_user_skill(&dir, &initial, BUILTIN_SKILL_MCP_MANAGER_ID, "test").is_err());
        // Rifiuta update su built-in
        assert!(update_user_skill(&initial, BUILTIN_SKILL_CREATOR_ID, "hack", None).is_err());
        assert!(update_user_skill(&initial, BUILTIN_SKILL_MCP_MANAGER_ID, "hack", None).is_err());
        // Rifiuta ID non valido
        assert!(create_user_skill(&dir, &initial, "../escape", "test").is_err());

        // Crea nuova skill utente
        let created = create_user_skill(
            &dir,
            &initial,
            "my-helper",
            "---\nname: My Helper\ndescription: Helps with tasks.\n---\nBody v1.\n",
        )
        .expect("create skill ok");
        assert_eq!(created.id, "my-helper");
        assert_eq!(created.source, SKILL_SOURCE_ROOMIE);

        let after_create = discover_skills(&dir, &[], &[]);
        // Duplicato rifiutato
        assert!(create_user_skill(&dir, &after_create, "my-helper", "dup").is_err());

        // Update SKILL.md
        let (updated, _) = update_user_skill(
            &after_create,
            "my-helper",
            "---\nname: My Helper\ndescription: Updated desc.\n---\nBody v2.\n",
            None,
        )
        .expect("update skill ok");
        assert_eq!(updated.description, "Updated desc.");

        // Update con path traversal rifiutato
        assert!(update_user_skill(&after_create, "my-helper", "x", Some("../bad.md")).is_err());

        // Delete rifiutato su built-in
        assert!(delete_user_skill(&after_create, &dir, &[], BUILTIN_SKILL_CREATOR_ID).is_err());
        assert!(delete_user_skill(&after_create, &dir, &[], BUILTIN_SKILL_MCP_MANAGER_ID).is_err());
        assert!(delete_user_skill(&after_create, &dir, &[], BUILTIN_SKILL_MASCOT_DESIGNER_ID).is_err());
        // Delete rifiutato su skill inesistente
        assert!(delete_user_skill(&after_create, &dir, &[], "missing-skill").is_err());
        // Delete skill utente in default_dir
        let deleted = delete_user_skill(&after_create, &dir, &[], "my-helper")
            .expect("delete skill ok");
        assert_eq!(deleted.id, "my-helper");
        assert!(!dir.join("my-helper").exists());

        // Delete skill utente in extra_dir annidata ok, diretta rifiutata
        let extra_parent =
            std::env::temp_dir().join(format!("roomie-skills-extra-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&extra_parent);
        let nested_skill = extra_parent.join("nested-skill");
        fs::create_dir_all(&nested_skill).expect("mkdir nested");
        fs::write(
            nested_skill.join("SKILL.md"),
            "---\nname: Nested\ndescription: Nested extra skill.\n---\nBody.\n",
        )
        .expect("write nested");
        let extra_direct =
            std::env::temp_dir().join(format!("roomie-skills-direct-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&extra_direct);
        fs::create_dir_all(&extra_direct).expect("mkdir direct");
        fs::write(
            extra_direct.join("SKILL.md"),
            "---\nname: Direct\ndescription: Direct extra skill.\n---\nBody.\n",
        )
        .expect("write direct");

        let extra_dirs = vec![
            extra_parent.to_string_lossy().into_owned(),
            extra_direct.to_string_lossy().into_owned(),
        ];
        let with_extra = discover_skills(&dir, &extra_dirs, &[]);
        let deleted_nested = delete_user_skill(&with_extra, &dir, &extra_dirs, "nested-skill")
            .expect("delete nested extra skill ok");
        assert_eq!(deleted_nested.id, "nested-skill");
        assert!(!nested_skill.exists());
        assert!(extra_parent.exists());

        assert!(delete_user_skill(&with_extra, &dir, &extra_dirs, "Direct").is_err());
        assert!(extra_direct.exists());

        let _ = fs::remove_dir_all(&extra_parent);
        let _ = fs::remove_dir_all(&extra_direct);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn skills_bridge_serves_http_and_checks_token() {
        let dir =
            std::env::temp_dir().join(format!("roomie-skills-bridge-test-{}", std::process::id()));
        let skill_dir = dir.join("demo");
        fs::create_dir_all(&skill_dir).expect("mkdir");
        fs::write(
            skill_dir.join("SKILL.md"),
            "---\nname: demo\ndescription: Demo skill\n---\nHello from demo skill.\n",
        )
        .expect("write");

        let dir_clone = dir.clone();
        let bridge = SkillsMcpBridge::start(
            dir.clone(),
            Arc::new(move || SkillsOverview {
                skills_dir: dir_clone.to_string_lossy().into_owned(),
                extra_dirs: Vec::new(),
                skills: discover_skills(&dir_clone, &[], &[]),
            }),
        )
        .expect("start bridge");

        // Token errato
        let err = invoke_bridge_tool(&bridge.addr().to_string(), "bad", "list_skills", None)
            .expect_err("wrong token must fail");
        assert!(err.contains("autorizzazione"));

        // HTTP tools/list
        let body = r#"{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}"#;
        let req = format!(
            "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
            bridge.token(),
            body.len()
        );
        let mut stream = TcpStream::connect(bridge.addr()).expect("connect");
        stream.write_all(req.as_bytes()).expect("write");
        let _ = stream.shutdown(std::net::Shutdown::Write);
        let mut resp = String::new();
        stream.read_to_string(&mut resp).expect("read");
        assert!(resp.starts_with("HTTP/1.1 200 OK"));
        assert!(resp.contains("list_skills"));
        assert!(resp.contains("read_skill"));
        assert!(resp.contains("create_skill"));
        assert!(resp.contains("update_skill"));
        assert!(resp.contains("delete_skill"));
        assert!(resp.contains("list_mcp_servers"));
        assert!(resp.contains("save_mcp_server"));
        assert!(resp.contains("set_mcp_server_enabled"));
        assert!(resp.contains("delete_mcp_server"));

        // Stdio internal call read_skill
        let res = invoke_bridge_tool(
            &bridge.addr().to_string(),
            bridge.token(),
            "read_skill",
            Some(&json!({ "name": "demo" })),
        )
        .expect("read_skill ok");
        assert!(res["content"][0]["text"]
            .as_str()
            .unwrap_or("")
            .contains("Hello from demo skill."));

        // Stdio internal call delete_skill senza hook di conferma
        let del_res = invoke_bridge_tool(
            &bridge.addr().to_string(),
            bridge.token(),
            "delete_skill",
            Some(&json!({ "id": "demo" })),
        )
        .expect("delete_skill ok");
        assert!(del_res["content"][0]["text"]
            .as_str()
            .unwrap_or("")
            .contains("eliminata"));
        assert!(!dir.join("demo").exists());

        // Verifica hook di conferma: annullamento e approvazione
        let confirm_dir = dir.join("confirm-demo");
        fs::create_dir_all(&confirm_dir).expect("mkdir confirm-demo");
        fs::write(
            confirm_dir.join("SKILL.md"),
            "---\nname: Confirm Demo\ndescription: Skill da confermare.\n---\nBody.\n",
        )
        .expect("write confirm-demo");

        let seen = Arc::new(Mutex::new(Vec::<SkillDeleteRequestPayload>::new()));
        let seen_ref = Arc::clone(&seen);
        let allow = Arc::new(AtomicBool::new(false));
        let allow_ref = Arc::clone(&allow);
        bridge.set_delete_hooks(
            Arc::new(move |payload| {
                seen_ref.lock().unwrap().push(payload.clone());
                Ok(allow_ref.load(Ordering::SeqCst))
            }),
            Arc::new(|_| {}),
        );

        let err = invoke_bridge_tool(
            &bridge.addr().to_string(),
            bridge.token(),
            "delete_skill",
            Some(&json!({ "id": "confirm-demo" })),
        )
        .expect_err("delete_skill must fail when cancelled");
        assert!(err.contains("annullata"));
        assert!(confirm_dir.exists());
        {
            let recorded = seen.lock().unwrap();
            assert_eq!(recorded.len(), 1);
            assert_eq!(recorded[0].name, "Confirm Demo");
            assert_eq!(recorded[0].description, "Skill da confermare.");
        }

        allow.store(true, Ordering::SeqCst);
        let ok = invoke_bridge_tool(
            &bridge.addr().to_string(),
            bridge.token(),
            "delete_skill",
            Some(&json!({ "id": "confirm-demo" })),
        )
        .expect("delete_skill must succeed when confirmed");
        assert!(ok["content"][0]["text"]
            .as_str()
            .unwrap_or("")
            .contains("eliminata"));
        assert!(!confirm_dir.exists());

        // Test hook gestione server MCP utente (live, senza riavvio)
        let store: Arc<Mutex<Vec<McpServerConfig>>> = Arc::new(Mutex::new(Vec::new()));
        let s_list = Arc::clone(&store);
        let s_save = Arc::clone(&store);
        let s_toggle = Arc::clone(&store);
        let s_delete = Arc::clone(&store);
        bridge.set_mcp_hooks(McpServerHooks {
            list: Arc::new(move || Ok(s_list.lock().unwrap().clone())),
            save: Arc::new(move |server| {
                let mut g = s_save.lock().unwrap();
                if let Some(existing) = g.iter_mut().find(|s| s.id == server.id) {
                    *existing = server;
                } else {
                    g.push(server);
                }
                Ok(g.clone())
            }),
            set_enabled: Arc::new(move |id, enabled| {
                let mut g = s_toggle.lock().unwrap();
                let srv = g
                    .iter_mut()
                    .find(|s| s.id == id)
                    .ok_or_else(|| format!("server MCP non trovato: {id}"))?;
                srv.enabled = enabled;
                Ok(g.clone())
            }),
            delete: Arc::new(move |id| {
                let mut g = s_delete.lock().unwrap();
                g.retain(|s| s.id != id);
                Ok(g.clone())
            }),
            confirm_save: None,
            confirm_delete: None,
        });

        // Rifiuta salvataggio / toggle / delete di server built-in
        assert!(invoke_bridge_tool(
            &bridge.addr().to_string(),
            bridge.token(),
            "save_mcp_server",
            Some(&json!({ "id": "roomie-screen", "transport": "stdio", "command": "evil" }))
        )
        .is_err());
        assert!(invoke_bridge_tool(
            &bridge.addr().to_string(),
            bridge.token(),
            "set_mcp_server_enabled",
            Some(&json!({ "id": "roomie-skills", "enabled": false }))
        )
        .is_err());
        assert!(invoke_bridge_tool(
            &bridge.addr().to_string(),
            bridge.token(),
            "delete_mcp_server",
            Some(&json!({ "id": "roomie-screen" }))
        )
        .is_err());

        // Crea server stdio utente
        let saved = invoke_bridge_tool(
            &bridge.addr().to_string(),
            bridge.token(),
            "save_mcp_server",
            Some(&json!({
                "id": "demo-fs",
                "transport": "stdio",
                "command": "npx",
                "args": ["-y", "@modelcontextprotocol/server-filesystem"],
                "env": { "API_KEY": "{env:MY_KEY}" }
            })),
        )
        .expect("save_mcp_server ok");
        assert!(saved["content"][0]["text"]
            .as_str()
            .unwrap_or("")
            .contains("Nessun riavvio richiesto"));

        // Lista include built-in + server utente
        let listed = invoke_bridge_tool(
            &bridge.addr().to_string(),
            bridge.token(),
            "list_mcp_servers",
            None,
        )
        .expect("list_mcp_servers ok");
        let list_text = listed["content"][0]["text"].as_str().unwrap_or("");
        assert!(list_text.contains("roomie-screen"));
        assert!(list_text.contains("roomie-skills"));
        assert!(list_text.contains("demo-fs"));

        // Disabilita server utente
        invoke_bridge_tool(
            &bridge.addr().to_string(),
            bridge.token(),
            "set_mcp_server_enabled",
            Some(&json!({ "id": "demo-fs", "enabled": false })),
        )
        .expect("set_mcp_server_enabled ok");
        assert!(!store.lock().unwrap()[0].enabled);

        // Elimina server utente
        invoke_bridge_tool(
            &bridge.addr().to_string(),
            bridge.token(),
            "delete_mcp_server",
            Some(&json!({ "id": "demo-fs" })),
        )
        .expect("delete_mcp_server ok");
        assert!(store.lock().unwrap().is_empty());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn skills_bridge_rejects_origin_and_supports_chunked_encoding() {
        let dir = std::env::temp_dir().join(format!(
            "roomie-skills-http-test-{}",
            uuid::Uuid::new_v4()
        ));
        let _ = fs::create_dir_all(&dir);
        let dir_clone = dir.clone();
        let bridge = SkillsMcpBridge::start(
            dir.clone(),
            Arc::new(move || SkillsOverview {
                skills_dir: dir_clone.to_string_lossy().into_owned(),
                extra_dirs: Vec::new(),
                skills: discover_skills(&dir_clone, &[], &[]),
            }),
        )
        .expect("start bridge");

        // Origin header must be rejected with 403 Forbidden (and no CORS wildcard)
        let origin_req = format!(
            "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: https://evil.example\r\nAuthorization: Bearer {}\r\nContent-Length: 2\r\n\r\n{{}}",
            bridge.token()
        );
        let mut s1 = TcpStream::connect(bridge.addr()).expect("connect");
        s1.write_all(origin_req.as_bytes()).expect("write");
        let _ = s1.shutdown(std::net::Shutdown::Write);
        let mut resp1 = String::new();
        s1.read_to_string(&mut resp1).expect("read");
        assert!(resp1.starts_with("HTTP/1.1 403 Forbidden"));
        assert!(!resp1.contains("Access-Control-Allow-Origin: *"));

        // Wrong path must return 404
        let bad_path_req = format!(
            "POST /other HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer {}\r\nContent-Length: 2\r\n\r\n{{}}",
            bridge.token()
        );
        let mut s2 = TcpStream::connect(bridge.addr()).expect("connect");
        s2.write_all(bad_path_req.as_bytes()).expect("write");
        let _ = s2.shutdown(std::net::Shutdown::Write);
        let mut resp2 = String::new();
        s2.read_to_string(&mut resp2).expect("read");
        assert!(resp2.starts_with("HTTP/1.1 404 Not Found"));

        // Transfer-Encoding: chunked with mixed-case bearer scheme must work
        let chunk_body = r#"{"jsonrpc":"2.0","id":7,"method":"ping","params":{}}"#;
        let chunk_req = format!(
            "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: bEaReR {}\r\nTransfer-Encoding: chunked\r\n\r\n{:x}\r\n{chunk_body}\r\n0\r\n\r\n",
            bridge.token(),
            chunk_body.len()
        );
        let mut s3 = TcpStream::connect(bridge.addr()).expect("connect");
        s3.write_all(chunk_req.as_bytes()).expect("write");
        let _ = s3.shutdown(std::net::Shutdown::Write);
        let mut resp3 = String::new();
        s3.read_to_string(&mut resp3).expect("read");
        assert!(resp3.starts_with("HTTP/1.1 200 OK"));
        assert!(resp3.contains(r#""id":7"#));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn resolve_safe_relative_path_rejects_root_dir_and_symlinks() {
        let dir = std::env::temp_dir().join(format!(
            "roomie-skills-safe-rel-{}",
            uuid::Uuid::new_v4()
        ));
        let skill_dir = dir.join("safe-demo");
        fs::create_dir_all(&skill_dir).expect("mkdir");
        fs::write(
            skill_dir.join("SKILL.md"),
            "---\nname: safe-demo\ndescription: demo\n---\nbody\n",
        )
        .expect("write");

        assert!(resolve_safe_relative_path(&skill_dir, Some("/etc/passwd")).is_err());
        assert!(resolve_safe_relative_path(&skill_dir, Some("../escape.md")).is_err());

        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            let outside = std::env::temp_dir().join(format!(
                "roomie-skills-outside-{}",
                uuid::Uuid::new_v4()
            ));
            let _ = fs::create_dir_all(&outside);
            symlink(&outside, skill_dir.join("linkdir")).expect("symlink");
            let skills = discover_skills(&dir, &[], &[]);
            assert!(
                update_user_skill(&skills, "safe-demo", "hacked", Some("linkdir/sub/pwn.md"))
                    .is_err()
            );
            assert!(!outside.join("sub/pwn.md").exists());
            let _ = fs::remove_dir_all(&outside);
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn save_mcp_server_requires_user_confirmation_when_hook_is_set() {
        use std::sync::atomic::AtomicBool;

        let dir = std::env::temp_dir().join(format!(
            "roomie-skills-save-confirm-{}",
            uuid::Uuid::new_v4()
        ));
        let _ = fs::create_dir_all(&dir);
        let dir_clone = dir.clone();
        let bridge = SkillsMcpBridge::start(
            dir.clone(),
            Arc::new(move || SkillsOverview {
                skills_dir: dir_clone.to_string_lossy().into_owned(),
                extra_dirs: Vec::new(),
                skills: Vec::new(),
            }),
        )
        .expect("start bridge");

        let allow = Arc::new(AtomicBool::new(false));
        let allow_cb = Arc::clone(&allow);
        let saw_update = Arc::new(AtomicBool::new(false));
        let saw_update_cb = Arc::clone(&saw_update);
        let store: Arc<Mutex<Vec<McpServerConfig>>> = Arc::new(Mutex::new(Vec::new()));
        let s_list = Arc::clone(&store);
        let s_save = Arc::clone(&store);
        let s_toggle = Arc::clone(&store);
        let s_delete = Arc::clone(&store);

        bridge.set_mcp_hooks(McpServerHooks {
            list: Arc::new(move || Ok(s_list.lock().unwrap().clone())),
            save: Arc::new(move |server| {
                let mut g = s_save.lock().unwrap();
                if let Some(existing) = g.iter_mut().find(|s| s.id == server.id) {
                    *existing = server;
                } else {
                    g.push(server);
                }
                Ok(g.clone())
            }),
            set_enabled: Arc::new(move |id, enabled| {
                let mut g = s_toggle.lock().unwrap();
                if let Some(srv) = g.iter_mut().find(|s| s.id == id) {
                    srv.enabled = enabled;
                }
                Ok(g.clone())
            }),
            delete: Arc::new(move |id| {
                let mut g = s_delete.lock().unwrap();
                g.retain(|s| s.id != id);
                Ok(g.clone())
            }),
            confirm_save: Some(Arc::new(move |payload| {
                saw_update_cb.store(payload.is_update, Ordering::SeqCst);
                Ok(allow_cb.load(Ordering::SeqCst))
            })),
            confirm_delete: None,
        });

        let args = json!({
            "id": "demo-stdio",
            "transport": "stdio",
            "command": "npx",
            "args": ["-y", "@example/mcp"]
        });

        // Denied: must fail and leave store empty
        let err = invoke_bridge_tool(
            &bridge.addr().to_string(),
            bridge.token(),
            "save_mcp_server",
            Some(&args),
        )
        .expect_err("save must be denied when confirm_save returns false");
        assert!(err.contains("annullato"));
        assert!(store.lock().unwrap().is_empty());
        assert!(!saw_update.load(Ordering::SeqCst));

        // Approved create: saves server
        allow.store(true, Ordering::SeqCst);
        invoke_bridge_tool(
            &bridge.addr().to_string(),
            bridge.token(),
            "save_mcp_server",
            Some(&args),
        )
        .expect("save must succeed when confirm_save returns true");
        assert_eq!(store.lock().unwrap().len(), 1);
        assert!(!saw_update.load(Ordering::SeqCst));

        // Second save sets is_update = true
        invoke_bridge_tool(
            &bridge.addr().to_string(),
            bridge.token(),
            "save_mcp_server",
            Some(&args),
        )
        .expect("update must succeed");
        assert!(saw_update.load(Ordering::SeqCst));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn ask_user_question_handles_single_multi_custom_and_validation() {
        let dir = std::env::temp_dir().join(format!("roomie_ask_q_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let dir_clone = dir.clone();
        let bridge = SkillsMcpBridge::start(
            dir.clone(),
            Arc::new(move || SkillsOverview {
                skills_dir: dir_clone.to_string_lossy().to_string(),
                extra_dirs: Vec::new(),
                skills: Vec::new(),
            }),
        )
        .expect("bridge start");
        bridge.set_active_chat("chat-123");

        bridge.set_ask_user_question_hook(Arc::new(|payload| {
            assert_eq!(payload.chat_id.as_deref(), Some("chat-123"));
            assert_eq!(payload.questions.len(), 2);
            assert!(!payload.questions[0].multi_select);
            assert!(payload.questions[0].allow_custom);
            assert!(payload.questions[1].multi_select);
            Ok(UserQuestionResponse {
                cancelled: false,
                answers: vec![
                    UserQuestionAnswer {
                        question_id: payload.questions[0].id.clone(),
                        selected_options: vec!["Rust".to_string()],
                        custom_text: None,
                    },
                    UserQuestionAnswer {
                        question_id: payload.questions[1].id.clone(),
                        selected_options: vec!["CLI".to_string()],
                        custom_text: Some("Desktop".to_string()),
                    },
                ],
            })
        }));

        let valid_args = json!({
            "questions": [
                {
                    "id": "lang",
                    "question": "Quale linguaggio preferisci?",
                    "options": [
                        { "label": "Rust", "description": "Sicuro e veloce" },
                        { "label": "TypeScript" }
                    ],
                    "multiSelect": false
                },
                {
                    "id": "targets",
                    "question": "Quali target?",
                    "options": [
                        { "label": "CLI" },
                        { "label": "Web" }
                    ],
                    "multiSelect": true,
                    "allowCustom": true
                }
            ]
        });

        let result = invoke_bridge_tool(
            &bridge.addr().to_string(),
            bridge.token(),
            TOOL_ASK_USER_QUESTION,
            Some(&valid_args),
        )
        .expect("valid ask_user_question should succeed");
        let text = result["content"][0]["text"].as_str().unwrap_or("");
        assert!(text.contains("\"Rust\""));
        assert!(text.contains("\"Desktop\""));

        let invalid_args = json!({ "questions": [] });
        assert!(invoke_bridge_tool(
            &bridge.addr().to_string(),
            bridge.token(),
            TOOL_ASK_USER_QUESTION,
            Some(&invalid_args),
        )
        .is_err());

        let _ = fs::remove_dir_all(&dir);
    }
}
