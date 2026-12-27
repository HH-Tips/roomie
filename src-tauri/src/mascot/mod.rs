//! Gestione e validazione dei bundle mascotte (aspetto + animazioni per ogni emozione/stato)
//! di `roomie`, sia 2D pixel-art sia 3D (`.glb` + `manifest.json`).
//!
//! Le mascotte integrate (`default` **Roomie** 3D e `bit` **Bit** 2D) sono in sola lettura
//! e non possono essere modificate né eliminate. Le mascotte personalizzate vengono salvate in:
//! - `<config_dir>/mascots/<id>.json` per mascotte 2D pixel-art;
//! - `<config_dir>/mascots/<id>/manifest.json` + `<config_dir>/mascots/<id>/model.glb`
//!   per bundle 3D custom.

use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const DEFAULT_MASCOT_ID: &str = "default";
pub const BIT_MASCOT_ID: &str = "bit";
pub const MASCOT_SOURCE_BUILTIN: &str = "builtin";
pub const MASCOT_SOURCE_CUSTOM: &str = "custom";
pub const MASCOT_KIND_2D: &str = "2d";
pub const MASCOT_KIND_3D: &str = "3d";
pub const MASCOTS_UPDATED_EVENT: &str = "roomie://mascots-updated";
pub const MASCOT_DELETE_REQUEST_EVENT: &str = "roomie://mascot-delete-request";

pub const DEFAULT_GRID_SIZE: u8 = 20;
pub const MIN_GRID_SIZE: u8 = 16;
pub const MAX_GRID_SIZE: u8 = 32;
pub const MAX_MASCOT_FILE_BYTES: u64 = 64 * 1024;
pub const MAX_MASCOT_GLB_BYTES: u64 = 16 * 1024 * 1024;
pub const MAX_RECTS_PER_LAYER: usize = 256;
pub const MAX_ANIM_FRAMES: usize = 8;
pub const MAX_RECTS_PER_FRAME: usize = 64;
pub const MIN_ANIM_DURATION_MS: u32 = 120;
pub const MAX_ANIM_DURATION_MS: u32 = 6000;
pub const MIN_FRAME_DURATION_MS: u32 = 80;
pub const MAX_FRAME_DURATION_MS: u32 = 2000;
pub const MAX_MASCOT_ID_LEN: usize = 48;
pub const DEFAULT_MODEL_3D_FILE: &str = "model.glb";
pub const MANIFEST_3D_FILE: &str = "manifest.json";

/// Le 15 chiavi canoniche di emozioni e stati che compongono il bundle di animazioni di una mascotte.
pub const REQUIRED_MASCOT_ANIMATION_KEYS: &[&str] = &[
    "idle",
    "blink",
    "happy",
    "sad",
    "cry",
    "surprised",
    "confused",
    "love",
    "thinking",
    "tool_call",
    "listening",
    "permission",
    "full_auto",
    "done",
    "error",
];

/// Sottoinsieme minimo obbligatorio di clip `AnimationClip` embedded in un file `.glb` 3D custom.
pub const CORE_3D_CLIP_KEYS: &[&str] = &[
    "idle",
    "happy",
    "sad",
    "cry",
    "surprised",
    "confused",
    "love",
];

/// Preset di movimento sicuri consentiti sia per animazioni 2D sia come fallback procedurale 3D.
pub const VALID_MASCOT_MOTIONS: &[&str] = &[
    "none", "breathe", "hop", "wobble", "shake", "float", "pulse", "droop", "tilt", "nod", "pop",
    "vibrate",
];

const RESERVED_MASCOT_IDS: &[&str] = &[DEFAULT_MASCOT_ID, BIT_MASCOT_ID];

fn default_grid_size() -> u8 {
    DEFAULT_GRID_SIZE
}

fn default_true() -> bool {
    true
}

fn default_source_custom() -> String {
    MASCOT_SOURCE_CUSTOM.to_string()
}

fn default_kind_2d() -> String {
    MASCOT_KIND_2D.to_string()
}

fn default_anim_duration_ms() -> u32 {
    1400
}

fn default_unit_f32() -> f32 {
    1.0
}

fn default_crossfade_sec() -> f32 {
    0.25
}

fn default_fallback_motion() -> String {
    "breathe".to_string()
}

fn default_model_3d_file() -> String {
    DEFAULT_MODEL_3D_FILE.to_string()
}

/// Singolo rettangolo pixel-art reso in SVG come `<rect>` (zero SVG grezzo / XSS).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PixelRect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    /// Colore hex (`#RGB`, `#RRGGBB`, `#RRGGBBAA`) oppure token dinamico `$accent` / `$accentDark`.
    pub fill: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opacity: Option<f32>,
}

impl PixelRect {
    fn new(x: f32, y: f32, w: f32, h: f32, fill: &str) -> Self {
        Self {
            x,
            y,
            w,
            h,
            fill: fill.to_string(),
            opacity: None,
        }
    }

    fn with_opacity(x: f32, y: f32, w: f32, h: f32, fill: &str, opacity: f32) -> Self {
        Self {
            x,
            y,
            w,
            h,
            fill: fill.to_string(),
            opacity: Some(opacity),
        }
    }
}

/// Set di occhi per le diverse espressioni e stati della mascotte 2D.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MascotEyes {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub idle: Option<Vec<PixelRect>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blink: Option<Vec<PixelRect>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub happy: Option<Vec<PixelRect>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub poke: Option<Vec<PixelRect>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub surprised: Option<Vec<PixelRect>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sad: Option<Vec<PixelRect>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cry: Option<Vec<PixelRect>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confused: Option<Vec<PixelRect>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub love: Option<Vec<PixelRect>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thinking: Option<Vec<PixelRect>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_call: Option<Vec<PixelRect>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub listening: Option<Vec<PixelRect>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permission: Option<Vec<PixelRect>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub full_auto: Option<Vec<PixelRect>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub done: Option<Vec<PixelRect>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<Vec<PixelRect>>,
}

/// Animazione dichiarativa per un'emozione/stato di una mascotte 2D pixel-art.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Mascot2DAnimation {
    pub motion: String,
    #[serde(default = "default_anim_duration_ms")]
    pub duration_ms: u32,
    #[serde(default = "default_unit_f32")]
    pub intensity: f32,
    #[serde(rename = "loop", default = "default_true")]
    pub loop_anim: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frames: Option<Vec<Vec<PixelRect>>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frame_duration_ms: Option<u32>,
    #[serde(default)]
    pub replace_eyes: bool,
}

impl Mascot2DAnimation {
    fn preset(motion: &str, duration_ms: u32, intensity: f32, loop_anim: bool) -> Self {
        Self {
            motion: motion.to_string(),
            duration_ms,
            intensity,
            loop_anim,
            frames: None,
            frame_duration_ms: None,
            replace_eyes: false,
        }
    }
}

/// Configurazione camera per inquadratura `portrait` o `full` di una mascotte 3D.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Mascot3DCamera {
    pub y: f32,
    pub target_y: f32,
    pub distance: f32,
    pub fov: f32,
}

/// Metadati del modello `.glb` e rig di una mascotte 3D.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Mascot3DConfig {
    #[serde(default = "default_model_3d_file")]
    pub model_file: String,
    #[serde(default = "default_unit_f32")]
    pub scale: f32,
    #[serde(default)]
    pub y_offset: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub portrait_camera: Option<Mascot3DCamera>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub full_camera: Option<Mascot3DCamera>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub head_bone: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub root_bone: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub embedded_clips: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub glb_hash: Option<String>,
}

impl Default for Mascot3DConfig {
    fn default() -> Self {
        Self {
            model_file: DEFAULT_MODEL_3D_FILE.to_string(),
            scale: 1.0,
            y_offset: 0.0,
            portrait_camera: None,
            full_camera: None,
            head_bone: None,
            root_bone: None,
            embedded_clips: Vec::new(),
            glb_hash: None,
        }
    }
}

/// Configurazione di animazione per un'emozione/stato di una mascotte 3D.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Mascot3DAnimation {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clip: Option<String>,
    #[serde(rename = "loop", default = "default_true")]
    pub loop_anim: bool,
    #[serde(default = "default_unit_f32")]
    pub speed: f32,
    #[serde(default = "default_crossfade_sec")]
    pub crossfade_sec: f32,
    #[serde(default = "default_fallback_motion")]
    pub fallback_motion: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub accent_color: Option<String>,
}

impl Mascot3DAnimation {
    fn preset(
        clip: Option<&str>,
        loop_anim: bool,
        speed: f32,
        crossfade_sec: f32,
        fallback_motion: &str,
        accent_color: Option<&str>,
    ) -> Self {
        Self {
            clip: clip.map(str::to_string),
            loop_anim,
            speed,
            crossfade_sec,
            fallback_motion: fallback_motion.to_string(),
            accent_color: accent_color.map(str::to_string),
        }
    }
}

/// Risultato dell'ispezione pure-Rust dell'header e del chunk JSON di un file `.glb`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GlbInspection {
    pub embedded_clips: Vec<String>,
    pub glb_hash: String,
}

/// Definizione completa di un bundle mascotte (`3d` con `.glb` oppure `2d` pixel-art).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MascotDefinition {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_source_custom")]
    pub source: String,
    #[serde(default = "default_kind_2d")]
    pub kind: String,
    #[serde(default = "default_grid_size")]
    pub grid_size: u8,
    #[serde(default)]
    pub body: Vec<PixelRect>,
    #[serde(default)]
    pub front: Vec<PixelRect>,
    #[serde(default)]
    pub eyes: MascotEyes,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub animations: BTreeMap<String, Mascot2DAnimation>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_3d: Option<Mascot3DConfig>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub animations_3d: BTreeMap<String, Mascot3DAnimation>,
    /// Se true, mantiene le micro-icone di stato di default (thinking, permission, listening, ecc.).
    #[serde(default = "default_true")]
    pub use_default_overlays: bool,
}

/// Snapshot completo esposto al frontend per la tab Impostazioni `Mascotte`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MascotsOverview {
    pub mascots_dir: String,
    pub active_id: String,
    pub mascots: Vec<MascotDefinition>,
}

/// Payload inviato al frontend per confermare l'eliminazione di una mascotte da parte di un agente.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MascotDeleteRequestPayload {
    pub request_id: String,
    pub id: String,
    pub name: String,
    pub description: String,
    pub active: bool,
}

/// Animazioni predefinite complete (15 chiavi canoniche) per mascotte 2D pixel-art.
pub fn default_2d_animations() -> BTreeMap<String, Mascot2DAnimation> {
    let mut map = BTreeMap::new();
    map.insert("idle".into(), Mascot2DAnimation::preset("breathe", 2800, 1.0, true));
    map.insert("blink".into(), Mascot2DAnimation::preset("none", 160, 1.0, false));
    map.insert("happy".into(), Mascot2DAnimation::preset("hop", 900, 1.1, true));
    map.insert("sad".into(), Mascot2DAnimation::preset("droop", 2200, 1.0, true));
    map.insert("cry".into(), Mascot2DAnimation::preset("shake", 1000, 0.9, true));
    map.insert("surprised".into(), Mascot2DAnimation::preset("pop", 550, 1.2, false));
    map.insert("confused".into(), Mascot2DAnimation::preset("tilt", 1800, 1.0, true));
    map.insert("love".into(), Mascot2DAnimation::preset("float", 1600, 1.1, true));
    map.insert("thinking".into(), Mascot2DAnimation::preset("float", 2000, 0.9, true));
    map.insert("tool_call".into(), Mascot2DAnimation::preset("nod", 950, 1.0, true));
    map.insert("listening".into(), Mascot2DAnimation::preset("pulse", 1300, 1.0, true));
    map.insert("permission".into(), Mascot2DAnimation::preset("pop", 850, 1.05, true));
    map.insert("full_auto".into(), Mascot2DAnimation::preset("vibrate", 700, 0.85, true));
    map.insert("done".into(), Mascot2DAnimation::preset("hop", 750, 1.15, false));
    map.insert("error".into(), Mascot2DAnimation::preset("shake", 650, 1.2, true));
    map
}

/// Animazioni procedurali predefinite complete (15 chiavi canoniche) per la mascotte 3D **Roomie**.
pub fn default_3d_animations() -> BTreeMap<String, Mascot3DAnimation> {
    let mut map = BTreeMap::new();
    map.insert(
        "idle".into(),
        Mascot3DAnimation::preset(None, true, 1.0, 0.25, "breathe", Some("#ffbd4a")),
    );
    map.insert(
        "blink".into(),
        Mascot3DAnimation::preset(None, false, 1.0, 0.12, "none", None),
    );
    map.insert(
        "happy".into(),
        Mascot3DAnimation::preset(None, true, 1.0, 0.2, "hop", Some("#6ee7b7")),
    );
    map.insert(
        "sad".into(),
        Mascot3DAnimation::preset(None, true, 1.0, 0.3, "droop", Some("#93c5fd")),
    );
    map.insert(
        "cry".into(),
        Mascot3DAnimation::preset(None, true, 1.0, 0.25, "shake", Some("#60a5fa")),
    );
    map.insert(
        "surprised".into(),
        Mascot3DAnimation::preset(None, false, 1.0, 0.15, "pop", Some("#fde047")),
    );
    map.insert(
        "confused".into(),
        Mascot3DAnimation::preset(None, true, 1.0, 0.25, "tilt", Some("#fde68a")),
    );
    map.insert(
        "love".into(),
        Mascot3DAnimation::preset(None, true, 1.0, 0.25, "float", Some("#fb7185")),
    );
    map.insert(
        "thinking".into(),
        Mascot3DAnimation::preset(None, true, 1.0, 0.25, "float", Some("#a78bfa")),
    );
    map.insert(
        "tool_call".into(),
        Mascot3DAnimation::preset(None, true, 1.0, 0.2, "nod", Some("#ffbd4a")),
    );
    map.insert(
        "listening".into(),
        Mascot3DAnimation::preset(None, true, 1.0, 0.2, "pulse", Some("#38bdf8")),
    );
    map.insert(
        "permission".into(),
        Mascot3DAnimation::preset(None, true, 1.0, 0.2, "pop", Some("#fbbf24")),
    );
    map.insert(
        "full_auto".into(),
        Mascot3DAnimation::preset(None, true, 1.0, 0.2, "vibrate", Some("#ff7847")),
    );
    map.insert(
        "done".into(),
        Mascot3DAnimation::preset(None, false, 1.0, 0.2, "hop", Some("#6ee7b7")),
    );
    map.insert(
        "error".into(),
        Mascot3DAnimation::preset(None, true, 1.0, 0.15, "shake", Some("#f43f5e")),
    );
    map
}

/// Restituisce la definizione integrata della mascotte 3D predefinita **Roomie**.
pub fn default_mascot_definition() -> MascotDefinition {
    MascotDefinition {
        id: DEFAULT_MASCOT_ID.to_string(),
        name: "Roomie".to_string(),
        description: "Mascotte 3D interattiva predefinita di Roomie.".to_string(),
        source: MASCOT_SOURCE_BUILTIN.to_string(),
        kind: MASCOT_KIND_3D.to_string(),
        grid_size: DEFAULT_GRID_SIZE,
        body: Vec::new(),
        front: Vec::new(),
        eyes: MascotEyes::default(),
        animations: BTreeMap::new(),
        model_3d: Some(Mascot3DConfig {
            model_file: "/models/roomie.glb".to_string(),
            scale: 1.0,
            y_offset: 0.0,
            portrait_camera: Some(Mascot3DCamera {
                y: 1.38,
                target_y: 1.24,
                distance: 3.65,
                fov: 25.0,
            }),
            full_camera: Some(Mascot3DCamera {
                y: 0.94,
                target_y: 0.9,
                distance: 4.1,
                fov: 33.0,
            }),
            head_bone: Some("Head".to_string()),
            root_bone: Some("Root".to_string()),
            embedded_clips: Vec::new(),
            glb_hash: None,
        }),
        animations_3d: default_3d_animations(),
        use_default_overlays: true,
    }
}

/// Restituisce la definizione dichiarativa `20×20` della mascotte 2D integrata **Bit**.
pub fn bit_mascot_definition() -> MascotDefinition {
    let body = vec![
        // Antennine pixel
        PixelRect::new(6.0, 4.0, 1.0, 2.0, "#cbd5e1"),
        PixelRect::new(13.0, 4.0, 1.0, 2.0, "#cbd5e1"),
        PixelRect::new(6.0, 3.0, 1.0, 1.0, "$accent"),
        PixelRect::new(13.0, 3.0, 1.0, 1.0, "$accent"),
        // Contorno e corpo chibi pixel
        PixelRect::new(5.0, 5.0, 10.0, 1.0, "#334155"),
        PixelRect::new(4.0, 6.0, 12.0, 9.0, "#f8fafc"),
        PixelRect::new(3.0, 7.0, 1.0, 7.0, "#334155"),
        PixelRect::new(16.0, 7.0, 1.0, 7.0, "#334155"),
        PixelRect::new(4.0, 6.0, 1.0, 1.0, "#334155"),
        PixelRect::new(15.0, 6.0, 1.0, 1.0, "#334155"),
        PixelRect::new(4.0, 14.0, 1.0, 1.0, "#334155"),
        PixelRect::new(15.0, 14.0, 1.0, 1.0, "#334155"),
        PixelRect::new(5.0, 15.0, 10.0, 1.0, "#334155"),
        // Sciarpa / Banda colore harness
        PixelRect::new(4.0, 13.0, 12.0, 2.0, "$accent"),
        PixelRect::new(12.0, 15.0, 2.0, 2.0, "$accentDark"),
        // Schermo facciale scuro
        PixelRect::new(5.0, 7.0, 10.0, 5.0, "#1e293b"),
        // Guancette pixel
        PixelRect::with_opacity(5.0, 10.0, 1.0, 1.0, "#fb7185", 0.55),
        PixelRect::with_opacity(14.0, 10.0, 1.0, 1.0, "#fb7185", 0.55),
        // Piedini pixel
        PixelRect::new(6.0, 16.0, 2.0, 1.0, "#475569"),
        PixelRect::new(12.0, 16.0, 2.0, 1.0, "#475569"),
    ];

    let eyes = MascotEyes {
        idle: Some(vec![
            PixelRect::new(7.0, 8.0, 1.0, 2.0, "#fef3c7"),
            PixelRect::new(12.0, 8.0, 1.0, 2.0, "#fef3c7"),
        ]),
        blink: Some(vec![
            PixelRect::new(6.0, 9.0, 2.0, 1.0, "#fef3c7"),
            PixelRect::new(12.0, 9.0, 2.0, 1.0, "#fef3c7"),
        ]),
        happy: Some(vec![
            PixelRect::new(6.0, 9.0, 1.0, 1.0, "#6ee7b7"),
            PixelRect::new(7.0, 8.0, 1.0, 1.0, "#6ee7b7"),
            PixelRect::new(8.0, 9.0, 1.0, 1.0, "#6ee7b7"),
            PixelRect::new(11.0, 9.0, 1.0, 1.0, "#6ee7b7"),
            PixelRect::new(12.0, 8.0, 1.0, 1.0, "#6ee7b7"),
            PixelRect::new(13.0, 9.0, 1.0, 1.0, "#6ee7b7"),
        ]),
        poke: Some(vec![
            PixelRect::new(6.0, 8.0, 2.0, 2.0, "#fde047"),
            PixelRect::new(12.0, 8.0, 2.0, 2.0, "#fde047"),
        ]),
        surprised: Some(vec![
            PixelRect::new(6.0, 8.0, 2.0, 2.0, "#fde047"),
            PixelRect::new(12.0, 8.0, 2.0, 2.0, "#fde047"),
        ]),
        sad: Some(vec![
            PixelRect::new(6.0, 9.0, 2.0, 1.0, "#93c5fd"),
            PixelRect::new(12.0, 9.0, 2.0, 1.0, "#93c5fd"),
            PixelRect::new(9.0, 10.0, 2.0, 1.0, "#cbd5e1"),
            PixelRect::new(8.0, 11.0, 1.0, 1.0, "#cbd5e1"),
            PixelRect::new(11.0, 11.0, 1.0, 1.0, "#cbd5e1"),
        ]),
        cry: Some(vec![
            PixelRect::new(6.0, 9.0, 2.0, 1.0, "#bae6fd"),
            PixelRect::new(12.0, 9.0, 2.0, 1.0, "#bae6fd"),
            PixelRect::new(6.0, 10.0, 1.0, 2.0, "#38bdf8"),
            PixelRect::new(13.0, 10.0, 1.0, 2.0, "#38bdf8"),
            PixelRect::new(9.0, 11.0, 2.0, 1.0, "#fda4af"),
        ]),
        confused: Some(vec![
            PixelRect::new(6.0, 8.0, 2.0, 2.0, "#fde68a"),
            PixelRect::new(12.0, 9.0, 2.0, 1.0, "#fde68a"),
            PixelRect::new(9.0, 10.0, 2.0, 1.0, "#cbd5e1"),
        ]),
        love: Some(vec![
            PixelRect::new(6.0, 8.0, 1.0, 1.0, "#fb7185"),
            PixelRect::new(8.0, 8.0, 1.0, 1.0, "#fb7185"),
            PixelRect::new(6.0, 9.0, 3.0, 1.0, "#fb7185"),
            PixelRect::new(7.0, 10.0, 1.0, 1.0, "#fb7185"),
            PixelRect::new(11.0, 8.0, 1.0, 1.0, "#fb7185"),
            PixelRect::new(13.0, 8.0, 1.0, 1.0, "#fb7185"),
            PixelRect::new(11.0, 9.0, 3.0, 1.0, "#fb7185"),
            PixelRect::new(12.0, 10.0, 1.0, 1.0, "#fb7185"),
        ]),
        thinking: None,
        tool_call: None,
        listening: None,
        permission: None,
        full_auto: None,
        done: None,
        error: Some(vec![
            PixelRect::new(6.0, 9.0, 2.0, 1.0, "#fda4af"),
            PixelRect::new(12.0, 9.0, 2.0, 1.0, "#fda4af"),
            PixelRect::new(9.0, 10.0, 2.0, 1.0, "#fda4af"),
        ]),
    };

    MascotDefinition {
        id: BIT_MASCOT_ID.to_string(),
        name: "Bit".to_string(),
        description: "Mascotte 2D pixel-art integrata di Roomie.".to_string(),
        source: MASCOT_SOURCE_BUILTIN.to_string(),
        kind: MASCOT_KIND_2D.to_string(),
        grid_size: DEFAULT_GRID_SIZE,
        body,
        front: Vec::new(),
        eyes,
        animations: default_2d_animations(),
        model_3d: None,
        animations_3d: BTreeMap::new(),
        use_default_overlays: true,
    }
}

pub fn is_reserved_mascot_id(id: &str) -> bool {
    RESERVED_MASCOT_IDS
        .iter()
        .any(|reserved| id.eq_ignore_ascii_case(reserved))
}

pub fn validate_mascot_id(raw_id: &str, allow_default: bool) -> Result<String, String> {
    let id = raw_id.trim();
    if id.is_empty() || id.len() > MAX_MASCOT_ID_LEN {
        return Err(format!(
            "ID mascotte non valido: deve contenere da 1 a {MAX_MASCOT_ID_LEN} caratteri."
        ));
    }
    let mut chars = id.chars();
    let Some(first) = chars.next() else {
        return Err("ID mascotte mancante.".into());
    };
    if !first.is_ascii_lowercase() && !first.is_ascii_digit() {
        return Err(
            "ID mascotte non valido: deve iniziare con una lettera minuscola ASCII o una cifra."
                .into(),
        );
    }
    if !chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_') {
        return Err(
            "ID mascotte non valido: usa solo lettere minuscole ASCII, numeri, '-' o '_'.".into(),
        );
    }
    if !allow_default && is_reserved_mascot_id(id) {
        return Err(format!(
            "L'ID '{id}' è riservato alla mascotte predefinita di roomie e non può essere modificato o eliminato."
        ));
    }
    Ok(id.to_string())
}

pub fn is_valid_mascot_fill(fill: &str) -> bool {
    if fill == "$accent" || fill == "$accentDark" {
        return true;
    }
    let Some(hex) = fill.strip_prefix('#') else {
        return false;
    };
    matches!(hex.len(), 3 | 6 | 8) && hex.chars().all(|c| c.is_ascii_hexdigit())
}

fn is_valid_hex_color(color: &str) -> bool {
    let Some(hex) = color.strip_prefix('#') else {
        return false;
    };
    matches!(hex.len(), 3 | 6) && hex.chars().all(|c| c.is_ascii_hexdigit())
}

fn fnv1a_hex(bytes: &[u8]) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        hash ^= u64::from(b);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{hash:016x}")
}

/// Ispeziona i byte di un file `.glb` (glTF 2.0 binary) in pure Rust:
/// verifica magic/versione/lunghezza, parsa il chunk 0 (`JSON`) ed estrae i nomi deduplicati di `animations[]`.
pub fn inspect_glb_bytes(bytes: &[u8]) -> Result<GlbInspection, String> {
    if bytes.len() < 20 {
        return Err("File GLB non valido o troncato (< 20 byte).".into());
    }
    if &bytes[0..4] != b"glTF" {
        return Err("Header GLB non valido: magic 'glTF' mancante.".into());
    }
    let version = u32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]);
    if version != 2 {
        return Err(format!(
            "Versione GLB non supportata ({version}): è richiesto glTF 2.0."
        ));
    }
    let total_len = u32::from_le_bytes([bytes[8], bytes[9], bytes[10], bytes[11]]) as usize;
    if total_len < 20 || total_len > bytes.len() {
        return Err(format!(
            "Lunghezza dichiarata GLB non valida ({total_len} su {} byte reali).",
            bytes.len()
        ));
    }

    let chunk_len = u32::from_le_bytes([bytes[12], bytes[13], bytes[14], bytes[15]]) as usize;
    let chunk_type = &bytes[16..20];
    if chunk_type != b"JSON" {
        return Err("Il primo chunk del file GLB deve essere di tipo 'JSON'.".into());
    }
    let json_end = 20usize
        .checked_add(chunk_len)
        .ok_or_else(|| "Overflow nella lunghezza del chunk JSON GLB.".to_string())?;
    if json_end > total_len {
        return Err("Il chunk JSON del file GLB supera la lunghezza totale dichiarata.".into());
    }

    let doc: Value = serde_json::from_slice(&bytes[20..json_end])
        .map_err(|e| format!("Chunk JSON GLB non valido: {e}"))?;

    let mut embedded_clips = Vec::new();
    let mut seen = HashSet::new();
    if let Some(anims) = doc.get("animations").and_then(Value::as_array) {
        for anim in anims {
            if let Some(name) = anim.get("name").and_then(Value::as_str) {
                let trimmed = name.trim();
                if !trimmed.is_empty() && seen.insert(trimmed.to_string()) {
                    embedded_clips.push(trimmed.to_string());
                }
            }
        }
    }

    Ok(GlbInspection {
        embedded_clips,
        glb_hash: fnv1a_hex(bytes),
    })
}

fn validate_rect_layer_with_limit(
    label: &str,
    rects: &[PixelRect],
    grid_size: u8,
    max_rects: usize,
) -> Result<(), String> {
    if rects.len() > max_rects {
        return Err(format!(
            "Il layer '{label}' supera il limite di {max_rects} rettangoli."
        ));
    }
    let max_coord = f32::from(grid_size);
    for (idx, r) in rects.iter().enumerate() {
        if !r.x.is_finite() || !r.y.is_finite() || !r.w.is_finite() || !r.h.is_finite() {
            return Err(format!(
                "Coordinate non valide nel layer '{label}' all'elemento #{idx}."
            ));
        }
        if r.w <= 0.0 || r.h <= 0.0 {
            return Err(format!(
                "Dimensioni w/h devono essere > 0 nel layer '{label}' all'elemento #{idx}."
            ));
        }
        if r.x < -1.0 || r.y < -1.0 || r.x > max_coord || r.y > max_coord {
            return Err(format!(
                "Coordinate fuori griglia (0..={grid_size}) nel layer '{label}' all'elemento #{idx}."
            ));
        }
        if r.w > max_coord + 2.0 || r.h > max_coord + 2.0 {
            return Err(format!(
                "Dimensioni fuori griglia nel layer '{label}' all'elemento #{idx}."
            ));
        }
        if r.x + r.w > max_coord + 1.0 || r.y + r.h > max_coord + 1.0 {
            return Err(format!(
                "Il rettangolo esce dai bordi della griglia (0..={grid_size}) nel layer '{label}' all'elemento #{idx}."
            ));
        }
        if !is_valid_mascot_fill(&r.fill) {
            return Err(format!(
                "Colore '{}' non valido nel layer '{label}' (#{idx}): usa hex (#RGB, #RRGGBB, #RRGGBBAA) oppure $accent / $accentDark.",
                r.fill
            ));
        }
        if let Some(op) = r.opacity {
            if !op.is_finite() || !(0.0..=1.0).contains(&op) {
                return Err(format!(
                    "Opacità non valida nel layer '{label}' all'elemento #{idx}: deve essere tra 0.0 e 1.0."
                ));
            }
        }
    }
    Ok(())
}

fn validate_rect_layer(label: &str, rects: &[PixelRect], grid_size: u8) -> Result<(), String> {
    validate_rect_layer_with_limit(label, rects, grid_size, MAX_RECTS_PER_LAYER)
}

fn validate_2d_animations(
    animations: &BTreeMap<String, Mascot2DAnimation>,
    grid_size: u8,
    require_full: bool,
) -> Result<(), String> {
    for (key, anim) in animations {
        if !REQUIRED_MASCOT_ANIMATION_KEYS.contains(&key.as_str()) {
            return Err(format!(
                "Chiave animazione '{key}' non valida. Chiavi ammesse: {}.",
                REQUIRED_MASCOT_ANIMATION_KEYS.join(", ")
            ));
        }
        if !VALID_MASCOT_MOTIONS.contains(&anim.motion.as_str()) {
            return Err(format!(
                "Motion '{}' non valido per 'animations.{key}'. Valori ammessi: {}.",
                anim.motion,
                VALID_MASCOT_MOTIONS.join(", ")
            ));
        }
        if !(MIN_ANIM_DURATION_MS..=MAX_ANIM_DURATION_MS).contains(&anim.duration_ms) {
            return Err(format!(
                "durationMs non valido per 'animations.{key}' ({}): deve essere tra {MIN_ANIM_DURATION_MS} e {MAX_ANIM_DURATION_MS}.",
                anim.duration_ms
            ));
        }
        if !anim.intensity.is_finite() || !(0.2..=2.5).contains(&anim.intensity) {
            return Err(format!(
                "intensity non valido per 'animations.{key}': deve essere compreso tra 0.2 e 2.5."
            ));
        }
        if let Some(frame_ms) = anim.frame_duration_ms {
            if !(MIN_FRAME_DURATION_MS..=MAX_FRAME_DURATION_MS).contains(&frame_ms) {
                return Err(format!(
                    "frameDurationMs non valido per 'animations.{key}' ({frame_ms}): deve essere tra {MIN_FRAME_DURATION_MS} e {MAX_FRAME_DURATION_MS}."
                ));
            }
        }
        if let Some(ref frames) = anim.frames {
            if frames.is_empty() || frames.len() > MAX_ANIM_FRAMES {
                return Err(format!(
                    "'animations.{key}.frames' deve contenere tra 1 e {MAX_ANIM_FRAMES} frame."
                ));
            }
            for (f_idx, frame) in frames.iter().enumerate() {
                validate_rect_layer_with_limit(
                    &format!("animations.{key}.frames[{f_idx}]"),
                    frame,
                    grid_size,
                    MAX_RECTS_PER_FRAME,
                )?;
            }
        }
    }

    if require_full {
        let missing: Vec<&str> = REQUIRED_MASCOT_ANIMATION_KEYS
            .iter()
            .copied()
            .filter(|k| !animations.contains_key(*k))
            .collect();
        if !missing.is_empty() {
            return Err(format!(
                "Il bundle animazioni 2D è incompleto. Mancano le seguenti emozioni/stati obbligatori in 'animations': {}.",
                missing.join(", ")
            ));
        }
    }

    Ok(())
}

fn validate_3d_camera(label: &str, cam: &Mascot3DCamera) -> Result<(), String> {
    if !cam.y.is_finite() || !(-5.0..=10.0).contains(&cam.y) {
        return Err(format!("{label}.y deve essere tra -5.0 e 10.0."));
    }
    if !cam.target_y.is_finite() || !(-5.0..=10.0).contains(&cam.target_y) {
        return Err(format!("{label}.targetY deve essere tra -5.0 e 10.0."));
    }
    if !cam.distance.is_finite() || !(0.5..=25.0).contains(&cam.distance) {
        return Err(format!("{label}.distance deve essere tra 0.5 e 25.0."));
    }
    if !cam.fov.is_finite() || !(12.0..=85.0).contains(&cam.fov) {
        return Err(format!("{label}.fov deve essere tra 12.0 e 85.0."));
    }
    Ok(())
}

fn validate_3d_definition(def: &MascotDefinition) -> Result<(), String> {
    let model = def
        .model_3d
        .as_ref()
        .ok_or_else(|| "Il campo 'model3d' è obbligatorio per una mascotte 3D.".to_string())?;
    if !model.scale.is_finite() || !(0.1..=10.0).contains(&model.scale) {
        return Err("model3d.scale deve essere compreso tra 0.1 e 10.0.".into());
    }
    if !model.y_offset.is_finite() || !(-5.0..=5.0).contains(&model.y_offset) {
        return Err("model3d.yOffset deve essere compreso tra -5.0 e 5.0.".into());
    }
    if let Some(ref cam) = model.portrait_camera {
        validate_3d_camera("model3d.portraitCamera", cam)?;
    }
    if let Some(ref cam) = model.full_camera {
        validate_3d_camera("model3d.fullCamera", cam)?;
    }

    for key in def.animations_3d.keys() {
        if !REQUIRED_MASCOT_ANIMATION_KEYS.contains(&key.as_str()) {
            return Err(format!(
                "Chiave animazione 3D '{key}' non valida. Chiavi ammesse: {}.",
                REQUIRED_MASCOT_ANIMATION_KEYS.join(", ")
            ));
        }
    }

    let missing_keys: Vec<&str> = REQUIRED_MASCOT_ANIMATION_KEYS
        .iter()
        .copied()
        .filter(|k| !def.animations_3d.contains_key(*k))
        .collect();
    if !missing_keys.is_empty() {
        return Err(format!(
            "Il bundle animazioni 3D è incompleto. Mancano le seguenti emozioni/stati obbligatori in 'animations3d': {}.",
            missing_keys.join(", ")
        ));
    }

    let embedded_set: HashSet<&str> = model.embedded_clips.iter().map(String::as_str).collect();
    let mut unknown_clips = Vec::new();
    let mut missing_core_clips = Vec::new();

    for (key, anim) in &def.animations_3d {
        if !anim.speed.is_finite() || !(0.1..=4.0).contains(&anim.speed) {
            return Err(format!(
                "speed non valido per 'animations3d.{key}': deve essere compreso tra 0.1 e 4.0."
            ));
        }
        if !anim.crossfade_sec.is_finite() || !(0.0..=2.0).contains(&anim.crossfade_sec) {
            return Err(format!(
                "crossfadeSec non valido per 'animations3d.{key}': deve essere compreso tra 0.0 e 2.0."
            ));
        }
        if !VALID_MASCOT_MOTIONS.contains(&anim.fallback_motion.as_str()) {
            return Err(format!(
                "fallbackMotion '{}' non valido per 'animations3d.{key}'. Valori ammessi: {}.",
                anim.fallback_motion,
                VALID_MASCOT_MOTIONS.join(", ")
            ));
        }
        if let Some(ref color) = anim.accent_color {
            if !is_valid_hex_color(color) {
                return Err(format!(
                    "accentColor '{color}' non valido per 'animations3d.{key}': usa #RGB o #RRGGBB."
                ));
            }
        }
        if let Some(clip_name) = anim.clip.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            if !embedded_set.contains(clip_name) {
                unknown_clips.push(format!("{key} -> '{clip_name}'"));
            }
        } else if CORE_3D_CLIP_KEYS.contains(&key.as_str()) {
            missing_core_clips.push(key.as_str());
        }
    }

    if !missing_core_clips.is_empty() {
        let available = if model.embedded_clips.is_empty() {
            "nessuna clip trovata nel GLB".to_string()
        } else {
            model.embedded_clips.join(", ")
        };
        return Err(format!(
            "Il bundle 3D deve includere clip GLB reali per tutte le emozioni principali (mancano: {}). Clip disponibili nel file GLB: {}.",
            missing_core_clips.join(", "),
            available
        ));
    }

    if !unknown_clips.is_empty() {
        let available = if model.embedded_clips.is_empty() {
            "nessuna clip trovata nel GLB".to_string()
        } else {
            model.embedded_clips.join(", ")
        };
        return Err(format!(
            "Le seguenti clip riferite in 'animations3d' non esistono nel file GLB: {}. Clip disponibili nel file GLB: {}.",
            unknown_clips.join(", "),
            available
        ));
    }

    Ok(())
}

pub fn validate_mascot_definition(def: &MascotDefinition) -> Result<(), String> {
    validate_mascot_definition_with_options(def, false)
}

pub fn validate_mascot_definition_with_options(
    def: &MascotDefinition,
    require_full_animations: bool,
) -> Result<(), String> {
    validate_mascot_id(&def.id, false)?;
    if def.name.trim().is_empty() {
        return Err("Il nome della mascotte non può essere vuoto.".into());
    }
    if def.name.chars().count() > 80 {
        return Err("Il nome della mascotte non può superare gli 80 caratteri.".into());
    }
    if def.description.chars().count() > 240 {
        return Err("La descrizione della mascotte non può superare i 240 caratteri.".into());
    }

    if def.kind == MASCOT_KIND_3D {
        return validate_3d_definition(def);
    }
    if def.kind != MASCOT_KIND_2D {
        return Err(format!(
            "Campo 'kind' non valido ('{}'): usa '2d' o '3d'.",
            def.kind
        ));
    }

    if !(MIN_GRID_SIZE..=MAX_GRID_SIZE).contains(&def.grid_size) {
        return Err(format!(
            "gridSize deve essere compreso tra {MIN_GRID_SIZE} e {MAX_GRID_SIZE}."
        ));
    }
    if def.body.is_empty() {
        return Err("Il layer 'body' della mascotte non può essere vuoto.".into());
    }
    validate_rect_layer("body", &def.body, def.grid_size)?;
    validate_rect_layer("front", &def.front, def.grid_size)?;

    let eye_layers: &[(&str, &Option<Vec<PixelRect>>)] = &[
        ("eyes.idle", &def.eyes.idle),
        ("eyes.blink", &def.eyes.blink),
        ("eyes.happy", &def.eyes.happy),
        ("eyes.poke", &def.eyes.poke),
        ("eyes.surprised", &def.eyes.surprised),
        ("eyes.sad", &def.eyes.sad),
        ("eyes.cry", &def.eyes.cry),
        ("eyes.confused", &def.eyes.confused),
        ("eyes.love", &def.eyes.love),
        ("eyes.thinking", &def.eyes.thinking),
        ("eyes.toolCall", &def.eyes.tool_call),
        ("eyes.listening", &def.eyes.listening),
        ("eyes.permission", &def.eyes.permission),
        ("eyes.fullAuto", &def.eyes.full_auto),
        ("eyes.done", &def.eyes.done),
        ("eyes.error", &def.eyes.error),
    ];
    for (label, layer) in eye_layers {
        if let Some(ref rects) = layer {
            validate_rect_layer(label, rects, def.grid_size)?;
        }
    }

    validate_2d_animations(&def.animations, def.grid_size, require_full_animations)?;
    Ok(())
}

fn mascot_file_path(dir: &Path, id: &str) -> PathBuf {
    dir.join(format!("{id}.json"))
}

fn mascot_bundle_dir(dir: &Path, id: &str) -> PathBuf {
    dir.join(id)
}

fn atomic_write_bytes(target: &Path, content: &[u8]) -> Result<(), String> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Impossibile creare la cartella mascots: {e}"))?;
    }
    let tmp_name = format!(
        ".{}.roomie-tmp-{}",
        target
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("mascot"),
        uuid::Uuid::new_v4()
    );
    let tmp_path = target.with_file_name(tmp_name);
    fs::write(&tmp_path, content).map_err(|e| format!("Scrittura mascotte fallita: {e}"))?;
    if let Err(err) = fs::rename(&tmp_path, target) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Salvataggio atomico mascotte fallito: {err}"));
    }
    Ok(())
}

fn atomic_write_json(target: &Path, content: &str) -> Result<(), String> {
    atomic_write_bytes(target, content.as_bytes())
}

fn read_custom_mascot_file(path: &Path) -> Result<MascotDefinition, String> {
    let meta = fs::metadata(path).map_err(|e| format!("File mascotte non leggibile: {e}"))?;
    if !meta.is_file() {
        return Err("Il percorso mascotte non è un file regolare.".into());
    }
    if meta.len() > MAX_MASCOT_FILE_BYTES {
        return Err("Il file mascotte supera il limite di 64 KB.".into());
    }
    let raw = fs::read_to_string(path).map_err(|e| format!("Errore lettura mascotte: {e}"))?;
    let mut def: MascotDefinition =
        serde_json::from_str(&raw).map_err(|e| format!("JSON mascotte non valido: {e}"))?;
    def.source = MASCOT_SOURCE_CUSTOM.to_string();
    def.kind = MASCOT_KIND_2D.to_string();
    validate_mascot_definition(&def)?;
    Ok(def)
}

fn read_custom_3d_bundle(bundle_dir: &Path, expected_id: &str) -> Result<MascotDefinition, String> {
    use std::io::Read;
    let manifest_path = bundle_dir.join(MANIFEST_3D_FILE);
    let glb_path = bundle_dir.join(DEFAULT_MODEL_3D_FILE);
    let manifest_meta = fs::symlink_metadata(&manifest_path)
        .map_err(|e| format!("Manifest bundle 3D non leggibile: {e}"))?;
    if manifest_meta.file_type().is_symlink()
        || !manifest_meta.is_file()
        || manifest_meta.len() > MAX_MASCOT_FILE_BYTES
    {
        return Err("Manifest bundle 3D non valido o troppo grande.".into());
    }
    let glb_meta = fs::symlink_metadata(&glb_path)
        .map_err(|e| format!("File model.glb non leggibile: {e}"))?;
    if glb_meta.file_type().is_symlink()
        || !glb_meta.is_file()
        || glb_meta.len() > MAX_MASCOT_GLB_BYTES
    {
        return Err("File model.glb non valido o supera il limite di 16 MB.".into());
    }
    let mut glb_bytes = Vec::new();
    let glb_file = fs::File::open(&glb_path)
        .map_err(|e| format!("Errore lettura model.glb del bundle 3D: {e}"))?;
    glb_file
        .take(MAX_MASCOT_GLB_BYTES + 1)
        .read_to_end(&mut glb_bytes)
        .map_err(|e| format!("Errore lettura model.glb del bundle 3D: {e}"))?;
    if glb_bytes.len() as u64 > MAX_MASCOT_GLB_BYTES {
        return Err("File model.glb supera il limite di 16 MB.".into());
    }
    let inspection = inspect_glb_bytes(&glb_bytes)?;

    let raw = fs::read_to_string(&manifest_path)
        .map_err(|e| format!("Errore lettura manifest bundle 3D: {e}"))?;
    let mut def: MascotDefinition =
        serde_json::from_str(&raw).map_err(|e| format!("Manifest JSON 3D non valido: {e}"))?;
    if def.id != expected_id {
        return Err(format!(
            "L'id nel manifest ('{}') non corrisponde alla cartella ('{expected_id}').",
            def.id
        ));
    }
    def.source = MASCOT_SOURCE_CUSTOM.to_string();
    def.kind = MASCOT_KIND_3D.to_string();
    let mut model = def.model_3d.unwrap_or_default();
    model.model_file = DEFAULT_MODEL_3D_FILE.to_string();
    model.embedded_clips = inspection.embedded_clips;
    model.glb_hash = Some(inspection.glb_hash);
    def.model_3d = Some(model);

    validate_mascot_definition(&def)?;
    Ok(def)
}

/// Restituisce tutte le mascotte disponibili (`default` 3D e `bit` 2D sempre prime + custom 2D/3D ordinate).
pub fn list_mascots(dir: &Path, active_id: &str) -> MascotsOverview {
    let mut mascots = vec![default_mascot_definition(), bit_mascot_definition()];
    let mut seen_ids = HashSet::new();
    seen_ids.insert(DEFAULT_MASCOT_ID.to_string());
    seen_ids.insert(BIT_MASCOT_ID.to_string());

    if !dir.as_os_str().is_empty() && dir.exists() && dir.is_dir() {
        if let (Ok(canonical_root), Ok(entries)) = (dir.canonicalize(), fs::read_dir(dir)) {
            let mut custom = Vec::new();
            for entry in entries.filter_map(Result::ok) {
                let path = entry.path();
                let Ok(canonical_target) = path.canonicalize() else {
                    continue;
                };
                if !canonical_target.starts_with(&canonical_root) {
                    continue;
                }
                if canonical_target.is_dir() {
                    let Some(dir_name) = path.file_name().and_then(|s| s.to_str()) else {
                        continue;
                    };
                    if validate_mascot_id(dir_name, false).is_err() {
                        continue;
                    }
                    if let Ok(def) = read_custom_3d_bundle(&canonical_target, dir_name) {
                        if seen_ids.insert(def.id.clone()) {
                            custom.push(def);
                        }
                    }
                } else if path.extension().and_then(|e| e.to_str()) == Some("json") {
                    let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
                        continue;
                    };
                    if let Ok(def) = read_custom_mascot_file(&canonical_target) {
                        if def.id == stem && seen_ids.insert(def.id.clone()) {
                            custom.push(def);
                        }
                    }
                }
            }
            custom.sort_by_key(|a| a.name.to_ascii_lowercase());
            mascots.extend(custom);
        }
    }

    let resolved_active = if mascots.iter().any(|m| m.id == active_id) {
        active_id.to_string()
    } else {
        DEFAULT_MASCOT_ID.to_string()
    };

    MascotsOverview {
        mascots_dir: dir.to_string_lossy().into_owned(),
        active_id: resolved_active,
        mascots,
    }
}

/// Recupera la definizione completa di una mascotte (`default`, `bit`, custom 2D o bundle 3D).
pub fn get_mascot(dir: &Path, raw_id: &str) -> Result<MascotDefinition, String> {
    let id = raw_id.trim();
    if id.eq_ignore_ascii_case(DEFAULT_MASCOT_ID) {
        return Ok(default_mascot_definition());
    }
    if id.eq_ignore_ascii_case(BIT_MASCOT_ID) {
        return Ok(bit_mascot_definition());
    }
    let valid_id = validate_mascot_id(id, false)?;
    if dir.as_os_str().is_empty() {
        return Err(format!("Mascotte '{valid_id}' non trovata."));
    }
    let canonical_root = dir
        .canonicalize()
        .map_err(|_| format!("Mascotte '{valid_id}' non trovata."))?;

    let json_path = mascot_file_path(&canonical_root, &valid_id);
    if json_path.exists() {
        let canonical_target = json_path
            .canonicalize()
            .map_err(|e| format!("File mascotte non accessibile: {e}"))?;
        if !canonical_target.starts_with(&canonical_root) {
            return Err("Accesso negato: il file esce dalla cartella mascots.".into());
        }
        return read_custom_mascot_file(&canonical_target);
    }

    let bundle_dir = mascot_bundle_dir(&canonical_root, &valid_id);
    if bundle_dir.is_dir() {
        let canonical_target = bundle_dir
            .canonicalize()
            .map_err(|e| format!("Cartella bundle mascotte 3D non accessibile: {e}"))?;
        if !canonical_target.starts_with(&canonical_root) {
            return Err("Accesso negato: il bundle esce dalla cartella mascots.".into());
        }
        return read_custom_3d_bundle(&canonical_target, &valid_id);
    }

    Err(format!("Mascotte '{valid_id}' non trovata."))
}

/// Salva una mascotte custom 2D oppure aggiorna il manifest di un bundle 3D esistente.
pub fn save_mascot(
    dir: &Path,
    def: MascotDefinition,
    must_not_exist: bool,
) -> Result<MascotDefinition, String> {
    save_mascot_with_options(dir, def, must_not_exist, false)
}

/// Salva una mascotte custom 2D (o aggiorna il manifest di una 3D) con controllo opzionale
/// sulla completezza di tutte le 15 chiavi di animazione.
pub fn save_mascot_with_options(
    dir: &Path,
    mut def: MascotDefinition,
    must_not_exist: bool,
    require_full_animations: bool,
) -> Result<MascotDefinition, String> {
    if dir.as_os_str().is_empty() {
        return Err("Cartella mascots non configurata.".into());
    }
    def.id = def.id.trim().to_string();
    def.name = def.name.trim().to_string();
    def.description = def.description.trim().to_string();
    def.source = MASCOT_SOURCE_CUSTOM.to_string();
    let valid_id = validate_mascot_id(&def.id, false)?;

    fs::create_dir_all(dir).map_err(|e| format!("Impossibile creare cartella mascots: {e}"))?;
    let canonical_root = dir
        .canonicalize()
        .map_err(|e| format!("Cartella mascots non accessibile: {e}"))?;

    if def.kind == MASCOT_KIND_3D {
        if must_not_exist {
            return Err("Per creare un nuovo bundle 3D è necessario fornire anche il file GLB tramite `glbPath`.".into());
        }
        if mascot_file_path(&canonical_root, &valid_id).exists() {
            return Err(format!(
                "Esiste già una mascotte 2D con id '{valid_id}'. Impossibile salvarla come bundle 3D."
            ));
        }
        let bundle_dir = mascot_bundle_dir(&canonical_root, &valid_id);
        let bundle_meta = fs::symlink_metadata(&bundle_dir)
            .map_err(|e| format!("Bundle 3D '{valid_id}' non accessibile: {e}"))?;
        if bundle_meta.file_type().is_symlink() || !bundle_meta.is_dir() {
            return Err("Accesso negato: symlink non consentito nella cartella mascots.".into());
        }
        let glb_path = bundle_dir.join(DEFAULT_MODEL_3D_FILE);
        let glb_meta = fs::symlink_metadata(&glb_path)
            .map_err(|_| format!("Bundle 3D '{valid_id}' non trovato o privo di '{DEFAULT_MODEL_3D_FILE}'."))?;
        if glb_meta.file_type().is_symlink()
            || !glb_meta.is_file()
            || glb_meta.len() > MAX_MASCOT_GLB_BYTES
        {
            return Err(format!(
                "File '{DEFAULT_MODEL_3D_FILE}' non valido, symlink o supera {} MB.",
                MAX_MASCOT_GLB_BYTES / (1024 * 1024)
            ));
        }
        let canonical_bundle = bundle_dir
            .canonicalize()
            .map_err(|e| format!("Cartella bundle 3D non accessibile: {e}"))?;
        if !canonical_bundle.starts_with(&canonical_root) {
            return Err("Accesso negato: percorso fuori dalla cartella mascots.".into());
        }
        use std::io::Read;
        let mut glb_bytes = Vec::new();
        fs::File::open(&glb_path)
            .map_err(|e| format!("Errore lettura model.glb esistente: {e}"))?
            .take(MAX_MASCOT_GLB_BYTES + 1)
            .read_to_end(&mut glb_bytes)
            .map_err(|e| format!("Errore lettura model.glb esistente: {e}"))?;
        if glb_bytes.len() as u64 > MAX_MASCOT_GLB_BYTES {
            return Err("File model.glb supera il limite di 16 MB.".into());
        }
        let inspection = inspect_glb_bytes(&glb_bytes)?;
        let mut model = def.model_3d.unwrap_or_default();
        model.model_file = DEFAULT_MODEL_3D_FILE.to_string();
        model.embedded_clips = inspection.embedded_clips;
        model.glb_hash = Some(inspection.glb_hash);
        def.model_3d = Some(model);
        validate_mascot_definition_with_options(&def, true)?;

        let serialized = serde_json::to_string_pretty(&def)
            .map_err(|e| format!("Impossibile serializzare manifest 3D: {e}"))?;
        if (serialized.len() as u64) > MAX_MASCOT_FILE_BYTES {
            return Err("Il manifest della mascotte 3D supera il limite di 64 KB.".into());
        }
        atomic_write_json(&canonical_bundle.join(MANIFEST_3D_FILE), &serialized)?;
        return Ok(def);
    }

    def.kind = MASCOT_KIND_2D.to_string();
    validate_mascot_definition_with_options(&def, require_full_animations)?;

    if mascot_bundle_dir(&canonical_root, &valid_id).exists() {
        return Err(format!(
            "Esiste già un bundle mascotte 3D con id '{valid_id}'. Usa un id diverso."
        ));
    }

    let target = mascot_file_path(&canonical_root, &valid_id);
    if must_not_exist && target.exists() {
        return Err(format!(
            "Esiste già una mascotte con id '{}'. Usa `update_mascot` per modificarla.",
            def.id
        ));
    }
    if target.symlink_metadata().is_ok() {
        let target_meta = fs::symlink_metadata(&target)
            .map_err(|e| format!("File mascotte non accessibile: {e}"))?;
        if target_meta.file_type().is_symlink() {
            return Err("Accesso negato: symlink non consentito nella cartella mascots.".into());
        }
        let canonical_target = target
            .canonicalize()
            .map_err(|e| format!("File mascotte non accessibile: {e}"))?;
        if !canonical_target.starts_with(&canonical_root) {
            return Err("Accesso negato: percorso fuori dalla cartella mascots.".into());
        }
    }

    let serialized = serde_json::to_string_pretty(&def)
        .map_err(|e| format!("Impossibile serializzare mascotte: {e}"))?;
    if (serialized.len() as u64) > MAX_MASCOT_FILE_BYTES {
        return Err("La definizione della mascotte supera il limite di 64 KB.".into());
    }

    atomic_write_json(&target, &serialized)?;
    Ok(def)
}

/// Crea o aggiorna un bundle mascotte 3D custom (`<dir>/<id>/manifest.json` + `<dir>/<id>/model.glb`).
pub fn save_3d_mascot_bundle(
    dir: &Path,
    mut def: MascotDefinition,
    glb_source_path: &Path,
    must_not_exist: bool,
) -> Result<MascotDefinition, String> {
    if dir.as_os_str().is_empty() {
        return Err("Cartella mascots non configurata.".into());
    }
    def.id = def.id.trim().to_string();
    def.name = def.name.trim().to_string();
    def.description = def.description.trim().to_string();
    def.source = MASCOT_SOURCE_CUSTOM.to_string();
    def.kind = MASCOT_KIND_3D.to_string();
    let valid_id = validate_mascot_id(&def.id, false)?;

    fs::create_dir_all(dir).map_err(|e| format!("Impossibile creare cartella mascots: {e}"))?;
    let canonical_root = dir
        .canonicalize()
        .map_err(|e| format!("Cartella mascots non accessibile: {e}"))?;

    if mascot_file_path(&canonical_root, &valid_id).exists() {
        return Err(format!(
            "Esiste già una mascotte 2D con id '{valid_id}'. Usa un id diverso."
        ));
    }

    let bundle_dir = mascot_bundle_dir(&canonical_root, &valid_id);
    if must_not_exist && bundle_dir.exists() {
        return Err(format!(
            "Esiste già una mascotte con id '{valid_id}'. Usa `update_mascot` per modificarla."
        ));
    }

    let meta = fs::metadata(glb_source_path)
        .map_err(|e| format!("File GLB '{}' non leggibile: {e}", glb_source_path.display()))?;
    if !meta.is_file() {
        return Err(format!(
            "Il percorso '{}' non è un file regolare.",
            glb_source_path.display()
        ));
    }
    if meta.len() > MAX_MASCOT_GLB_BYTES {
        return Err(format!(
            "Il file GLB supera il limite di {} MB.",
            MAX_MASCOT_GLB_BYTES / (1024 * 1024)
        ));
    }
    let glb_bytes = fs::read(glb_source_path)
        .map_err(|e| format!("Errore lettura file GLB '{}': {e}", glb_source_path.display()))?;
    let inspection = inspect_glb_bytes(&glb_bytes)?;

    let mut model = def.model_3d.unwrap_or_default();
    model.model_file = DEFAULT_MODEL_3D_FILE.to_string();
    model.embedded_clips = inspection.embedded_clips;
    model.glb_hash = Some(inspection.glb_hash);
    def.model_3d = Some(model);

    validate_mascot_definition_with_options(&def, true)?;

    let serialized = serde_json::to_string_pretty(&def)
        .map_err(|e| format!("Impossibile serializzare manifest 3D: {e}"))?;
    if (serialized.len() as u64) > MAX_MASCOT_FILE_BYTES {
        return Err("Il manifest della mascotte 3D supera il limite di 64 KB.".into());
    }

    fs::create_dir_all(&bundle_dir)
        .map_err(|e| format!("Impossibile creare cartella bundle 3D: {e}"))?;
    let canonical_bundle = bundle_dir
        .canonicalize()
        .map_err(|e| format!("Cartella bundle 3D non accessibile: {e}"))?;
    if !canonical_bundle.starts_with(&canonical_root) {
        return Err("Accesso negato: percorso bundle fuori dalla cartella mascots.".into());
    }

    let dest_glb = canonical_bundle.join(DEFAULT_MODEL_3D_FILE);
    let same_file = match (glb_source_path.canonicalize(), dest_glb.canonicalize()) {
        (Ok(src), Ok(dst)) => src == dst,
        _ => false,
    };
    if !same_file {
        atomic_write_bytes(&dest_glb, &glb_bytes)?;
    }
    atomic_write_json(&canonical_bundle.join(MANIFEST_3D_FILE), &serialized)?;
    Ok(def)
}

/// Legge i byte grezzi del file `model.glb` di un bundle mascotte 3D custom.
pub fn read_mascot_model_glb(dir: &Path, raw_id: &str) -> Result<Vec<u8>, String> {
    let valid_id = validate_mascot_id(raw_id, false)?;
    if dir.as_os_str().is_empty() {
        return Err(format!("Bundle mascotte 3D '{valid_id}' non trovato."));
    }
    let canonical_root = dir
        .canonicalize()
        .map_err(|_| format!("Bundle mascotte 3D '{valid_id}' non trovato."))?;
    let glb_path = mascot_bundle_dir(&canonical_root, &valid_id).join(DEFAULT_MODEL_3D_FILE);
    let glb_meta = fs::symlink_metadata(&glb_path)
        .map_err(|_| format!("File modello 3D non trovato per la mascotte '{valid_id}'."))?;
    if glb_meta.file_type().is_symlink() || !glb_meta.is_file() {
        return Err(format!(
            "File modello 3D non valido per la mascotte '{valid_id}'."
        ));
    }
    let canonical_target = glb_path
        .canonicalize()
        .map_err(|e| format!("File model.glb non accessibile: {e}"))?;
    if !canonical_target.starts_with(&canonical_root) {
        return Err("Accesso negato: model.glb esce dalla cartella mascots.".into());
    }
    let meta = fs::metadata(&canonical_target)
        .map_err(|e| format!("Metadati model.glb non leggibili: {e}"))?;
    if meta.len() > MAX_MASCOT_GLB_BYTES {
        return Err("Il file model.glb supera il limite di 16 MB.".into());
    }
    let bytes =
        fs::read(&canonical_target).map_err(|e| format!("Errore lettura model.glb: {e}"))?;
    if bytes.len() < 4 || &bytes[0..4] != b"glTF" {
        return Err("File model.glb corrotto: header 'glTF' mancante.".into());
    }
    Ok(bytes)
}

/// Elimina una mascotte custom esistente (file `.json` 2D oppure cartella bundle 3D).
/// Impedisce l'eliminazione delle mascotte integrate `default` e `bit`.
pub fn delete_mascot(dir: &Path, raw_id: &str) -> Result<MascotDefinition, String> {
    let id = validate_mascot_id(raw_id, false)?;
    if dir.as_os_str().is_empty() {
        return Err(format!("Mascotte '{id}' non trovata."));
    }
    let canonical_root = dir
        .canonicalize()
        .map_err(|_| format!("Mascotte '{id}' non trovata."))?;

    let json_target = mascot_file_path(&canonical_root, &id);
    if let Ok(meta) = fs::symlink_metadata(&json_target) {
        if meta.file_type().is_symlink() {
            return Err("Accesso negato: symlink non consentito nella cartella mascots.".into());
        }
        let canonical_target = json_target
            .canonicalize()
            .map_err(|e| format!("File mascotte non accessibile: {e}"))?;
        if !canonical_target.starts_with(&canonical_root) {
            return Err("Accesso negato: il file esce dalla cartella mascots.".into());
        }
        let entry = read_custom_mascot_file(&json_target).unwrap_or_else(|_| MascotDefinition {
            id: id.clone(),
            name: id.clone(),
            description: String::new(),
            source: MASCOT_SOURCE_CUSTOM.to_string(),
            kind: MASCOT_KIND_2D.to_string(),
            grid_size: DEFAULT_GRID_SIZE,
            body: Vec::new(),
            front: Vec::new(),
            eyes: MascotEyes::default(),
            animations: BTreeMap::new(),
            model_3d: None,
            animations_3d: BTreeMap::new(),
            use_default_overlays: true,
        });
        fs::remove_file(&json_target)
            .map_err(|e| format!("Impossibile eliminare la mascotte '{id}': {e}"))?;
        return Ok(entry);
    }

    let bundle_target = mascot_bundle_dir(&canonical_root, &id);
    if let Ok(meta) = fs::symlink_metadata(&bundle_target) {
        if meta.file_type().is_symlink() {
            return Err("Accesso negato: symlink non consentito nella cartella mascots.".into());
        }
        if meta.is_dir() {
            let canonical_target = bundle_target
                .canonicalize()
                .map_err(|e| format!("Bundle mascotte 3D non accessibile: {e}"))?;
            if !canonical_target.starts_with(&canonical_root) || canonical_target == canonical_root {
                return Err("Accesso negato: il bundle esce dalla cartella mascots.".into());
            }
            let entry = read_custom_3d_bundle(&bundle_target, &id).unwrap_or_else(|_| {
                MascotDefinition {
                    id: id.clone(),
                    name: id.clone(),
                    description: String::new(),
                    source: MASCOT_SOURCE_CUSTOM.to_string(),
                    kind: MASCOT_KIND_3D.to_string(),
                    grid_size: DEFAULT_GRID_SIZE,
                    body: Vec::new(),
                    front: Vec::new(),
                    eyes: MascotEyes::default(),
                    animations: BTreeMap::new(),
                    model_3d: Some(Mascot3DConfig::default()),
                    animations_3d: BTreeMap::new(),
                    use_default_overlays: true,
                }
            });
            fs::remove_dir_all(&bundle_target)
                .map_err(|e| format!("Impossibile eliminare il bundle 3D '{id}': {e}"))?;
            return Ok(entry);
        }
    }

    Err(format!("Mascotte '{id}' non trovata."))
}

/// Applica campi parziali JSON a una `MascotDefinition` preservando `base.kind`.
pub fn apply_mascot_patch(base: &mut MascotDefinition, args: &Value) -> Result<(), String> {
    if let Some(name) = args.get("name").and_then(Value::as_str) {
        base.name = name.trim().to_string();
    }
    if let Some(desc) = args.get("description").and_then(Value::as_str) {
        base.description = desc.trim().to_string();
    }
    if let Some(use_overlays) = args.get("useDefaultOverlays").and_then(Value::as_bool) {
        base.use_default_overlays = use_overlays;
    }

    if base.kind == MASCOT_KIND_3D {
        if let Some(raw_model_3d) = args.get("model3d") {
            let mut merged = base.model_3d.clone().unwrap_or_default();
            let obj = raw_model_3d
                .as_object()
                .ok_or_else(|| "Campo 'model3d' deve essere un oggetto JSON.".to_string())?;
            if let Some(v) = obj.get("scale") {
                merged.scale = serde_json::from_value(v.clone())
                    .map_err(|e| format!("Campo 'model3d.scale' non valido: {e}"))?;
            }
            if let Some(v) = obj.get("yOffset") {
                merged.y_offset = serde_json::from_value(v.clone())
                    .map_err(|e| format!("Campo 'model3d.yOffset' non valido: {e}"))?;
            }
            if let Some(v) = obj.get("portraitCamera") {
                merged.portrait_camera = if v.is_null() {
                    None
                } else {
                    Some(
                        serde_json::from_value(v.clone())
                            .map_err(|e| format!("Campo 'model3d.portraitCamera' non valido: {e}"))?,
                    )
                };
            }
            if let Some(v) = obj.get("fullCamera") {
                merged.full_camera = if v.is_null() {
                    None
                } else {
                    Some(
                        serde_json::from_value(v.clone())
                            .map_err(|e| format!("Campo 'model3d.fullCamera' non valido: {e}"))?,
                    )
                };
            }
            if let Some(v) = obj.get("headBone") {
                merged.head_bone = if v.is_null() {
                    None
                } else {
                    v.as_str().map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
                };
            }
            if let Some(v) = obj.get("rootBone") {
                merged.root_bone = if v.is_null() {
                    None
                } else {
                    v.as_str().map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
                };
            }
            base.model_3d = Some(merged);
        }
        if let Some(raw_anims_3d) = args.get("animations3d") {
            let patch: BTreeMap<String, Mascot3DAnimation> =
                serde_json::from_value(raw_anims_3d.clone())
                    .map_err(|e| format!("Campo 'animations3d' non valido: {e}"))?;
            for (k, v) in patch {
                base.animations_3d.insert(k, v);
            }
        }
        base.source = MASCOT_SOURCE_CUSTOM.to_string();
        return Ok(());
    }

    if let Some(gs) = args.get("gridSize").and_then(Value::as_u64) {
        base.grid_size = u8::try_from(gs).map_err(|_| {
            format!("gridSize deve essere compreso tra {MIN_GRID_SIZE} e {MAX_GRID_SIZE}.")
        })?;
    }
    if let Some(raw_body) = args.get("body") {
        base.body = serde_json::from_value(raw_body.clone())
            .map_err(|e| format!("Campo 'body' non valido: {e}"))?;
    }
    if let Some(raw_front) = args.get("front") {
        base.front = serde_json::from_value(raw_front.clone())
            .map_err(|e| format!("Campo 'front' non valido: {e}"))?;
    }
    if let Some(raw_eyes) = args.get("eyes") {
        let patch_eyes: MascotEyes = serde_json::from_value(raw_eyes.clone())
            .map_err(|e| format!("Campo 'eyes' non valido: {e}"))?;
        if patch_eyes.idle.is_some() {
            base.eyes.idle = patch_eyes.idle;
        }
        if patch_eyes.blink.is_some() {
            base.eyes.blink = patch_eyes.blink;
        }
        if patch_eyes.happy.is_some() {
            base.eyes.happy = patch_eyes.happy;
        }
        if patch_eyes.poke.is_some() {
            base.eyes.poke = patch_eyes.poke;
        }
        if patch_eyes.surprised.is_some() {
            base.eyes.surprised = patch_eyes.surprised;
        }
        if patch_eyes.sad.is_some() {
            base.eyes.sad = patch_eyes.sad;
        }
        if patch_eyes.cry.is_some() {
            base.eyes.cry = patch_eyes.cry;
        }
        if patch_eyes.confused.is_some() {
            base.eyes.confused = patch_eyes.confused;
        }
        if patch_eyes.love.is_some() {
            base.eyes.love = patch_eyes.love;
        }
        if patch_eyes.thinking.is_some() {
            base.eyes.thinking = patch_eyes.thinking;
        }
        if patch_eyes.tool_call.is_some() {
            base.eyes.tool_call = patch_eyes.tool_call;
        }
        if patch_eyes.listening.is_some() {
            base.eyes.listening = patch_eyes.listening;
        }
        if patch_eyes.permission.is_some() {
            base.eyes.permission = patch_eyes.permission;
        }
        if patch_eyes.full_auto.is_some() {
            base.eyes.full_auto = patch_eyes.full_auto;
        }
        if patch_eyes.done.is_some() {
            base.eyes.done = patch_eyes.done;
        }
        if patch_eyes.error.is_some() {
            base.eyes.error = patch_eyes.error;
        }
    }
    if let Some(raw_anims) = args.get("animations") {
        let patch: BTreeMap<String, Mascot2DAnimation> =
            serde_json::from_value(raw_anims.clone())
                .map_err(|e| format!("Campo 'animations' non valido: {e}"))?;
        for (k, v) in patch {
            base.animations.insert(k, v);
        }
    }
    base.source = MASCOT_SOURCE_CUSTOM.to_string();
    base.kind = MASCOT_KIND_2D.to_string();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_mascots_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "roomie-mascots-test-{tag}-{}",
            uuid::Uuid::new_v4()
        ));
        let _ = fs::create_dir_all(&dir);
        dir
    }

    fn build_synthetic_glb(clip_names: &[&str]) -> Vec<u8> {
        let animations: Vec<Value> = clip_names
            .iter()
            .map(|name| serde_json::json!({ "name": name }))
            .collect();
        let doc = serde_json::json!({
            "asset": { "version": "2.0" },
            "animations": animations
        });
        let mut json_bytes = serde_json::to_vec(&doc).expect("serialize gltf json");
        while json_bytes.len() % 4 != 0 {
            json_bytes.push(b' ');
        }
        let total_len = (12 + 8 + json_bytes.len()) as u32;
        let chunk_len = json_bytes.len() as u32;
        let mut out = Vec::with_capacity(total_len as usize);
        out.extend_from_slice(b"glTF");
        out.extend_from_slice(&2u32.to_le_bytes());
        out.extend_from_slice(&total_len.to_le_bytes());
        out.extend_from_slice(&chunk_len.to_le_bytes());
        out.extend_from_slice(b"JSON");
        out.extend_from_slice(&json_bytes);
        out
    }

    fn build_valid_3d_animations() -> BTreeMap<String, Mascot3DAnimation> {
        let mut map = default_3d_animations();
        for key in CORE_3D_CLIP_KEYS {
            if let Some(anim) = map.get_mut(*key) {
                anim.clip = Some((*key).to_string());
            }
        }
        map
    }

    #[test]
    fn default_mascot_serializes_and_is_protected() {
        let dir = temp_mascots_dir("default");
        let default_def = default_mascot_definition();
        let bit_def = bit_mascot_definition();
        assert_eq!(default_def.id, DEFAULT_MASCOT_ID);
        assert_eq!(default_def.source, MASCOT_SOURCE_BUILTIN);
        assert_eq!(default_def.kind, MASCOT_KIND_3D);
        assert_eq!(default_def.animations_3d.len(), REQUIRED_MASCOT_ANIMATION_KEYS.len());
        assert_eq!(bit_def.id, BIT_MASCOT_ID);
        assert_eq!(bit_def.source, MASCOT_SOURCE_BUILTIN);
        assert_eq!(bit_def.kind, MASCOT_KIND_2D);
        assert_eq!(bit_def.animations.len(), REQUIRED_MASCOT_ANIMATION_KEYS.len());
        assert!(!bit_def.body.is_empty());

        let overview = list_mascots(&dir, DEFAULT_MASCOT_ID);
        assert_eq!(overview.mascots.len(), 2);
        assert_eq!(overview.active_id, DEFAULT_MASCOT_ID);
        assert_eq!(overview.mascots[0].id, DEFAULT_MASCOT_ID);
        assert_eq!(overview.mascots[1].id, BIT_MASCOT_ID);

        assert_eq!(
            get_mascot(&dir, DEFAULT_MASCOT_ID).expect("get default").kind,
            MASCOT_KIND_3D
        );
        assert_eq!(
            get_mascot(&dir, BIT_MASCOT_ID).expect("get bit").kind,
            MASCOT_KIND_2D
        );

        assert!(save_mascot(&dir, default_def.clone(), false).is_err());
        assert!(save_mascot(&dir, bit_def.clone(), false).is_err());
        assert!(delete_mascot(&dir, DEFAULT_MASCOT_ID).is_err());
        assert!(delete_mascot(&dir, BIT_MASCOT_ID).is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn custom_mascot_crud_and_validation() {
        let dir = temp_mascots_dir("crud");
        let mut custom = bit_mascot_definition();
        custom.id = "cat-bot".into();
        custom.name = "Cat Bot".into();
        custom.description = "Variante gatto".into();

        let saved = save_mascot_with_options(&dir, custom.clone(), true, true)
            .expect("create custom with full animations");
        assert_eq!(saved.source, MASCOT_SOURCE_CUSTOM);
        assert_eq!(saved.kind, MASCOT_KIND_2D);
        assert!(save_mascot(&dir, custom.clone(), true).is_err());

        let loaded = get_mascot(&dir, "cat-bot").expect("get custom");
        assert_eq!(loaded.name, "Cat Bot");
        assert_eq!(loaded.kind, MASCOT_KIND_2D);
        assert_eq!(loaded.animations.len(), REQUIRED_MASCOT_ANIMATION_KEYS.len());

        let mut updated = loaded.clone();
        updated.name = "Neo Cat".into();
        save_mascot(&dir, updated, false).expect("update custom");

        let overview = list_mascots(&dir, "cat-bot");
        assert_eq!(overview.mascots.len(), 3);
        assert_eq!(overview.active_id, "cat-bot");
        assert_eq!(overview.mascots[2].name, "Neo Cat");

        let deleted = delete_mascot(&dir, "cat-bot").expect("delete custom");
        assert_eq!(deleted.id, "cat-bot");
        assert!(get_mascot(&dir, "cat-bot").is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn validates_2d_animation_bundle_strict_vs_legacy_and_frames() {
        let mut legacy = bit_mascot_definition();
        legacy.id = "legacy-bot".into();
        legacy.animations.clear();

        // Backward compatible on disk read / loose validation.
        assert!(validate_mascot_definition(&legacy).is_ok());
        // Strict validation requires all 15 keys.
        let err = validate_mascot_definition_with_options(&legacy, true)
            .expect_err("strict must reject missing animations");
        assert!(err.contains("happy"));
        assert!(err.contains("idle"));

        let mut framed = bit_mascot_definition();
        framed.id = "framed-bot".into();
        if let Some(happy) = framed.animations.get_mut("happy") {
            happy.frames = Some(vec![
                vec![PixelRect::new(6.0, 8.0, 2.0, 2.0, "#6ee7b7")],
                vec![PixelRect::new(6.0, 7.0, 2.0, 2.0, "#6ee7b7")],
            ]);
            happy.frame_duration_ms = Some(200);
        }
        assert!(validate_mascot_definition_with_options(&framed, true).is_ok());

        if let Some(happy) = framed.animations.get_mut("happy") {
            happy.motion = "teleport".into();
        }
        assert!(validate_mascot_definition(&framed).is_err());
    }

    #[test]
    fn inspects_glb_and_manages_3d_bundle_crud() {
        let dir = temp_mascots_dir("bundle3d");
        let tmp_glb = dir.join("source.glb");
        let glb_bytes = build_synthetic_glb(CORE_3D_CLIP_KEYS);
        fs::write(&tmp_glb, &glb_bytes).expect("write synthetic glb");

        let inspection = inspect_glb_bytes(&glb_bytes).expect("inspect glb");
        assert_eq!(inspection.embedded_clips.len(), CORE_3D_CLIP_KEYS.len());
        assert!(!inspection.glb_hash.is_empty());

        let def = MascotDefinition {
            id: "astro-bot".into(),
            name: "Astro Bot".into(),
            description: "Custom 3D bundle".into(),
            source: MASCOT_SOURCE_CUSTOM.into(),
            kind: MASCOT_KIND_3D.into(),
            grid_size: DEFAULT_GRID_SIZE,
            body: Vec::new(),
            front: Vec::new(),
            eyes: MascotEyes::default(),
            animations: BTreeMap::new(),
            model_3d: Some(Mascot3DConfig::default()),
            animations_3d: build_valid_3d_animations(),
            use_default_overlays: true,
        };

        let saved = save_3d_mascot_bundle(&dir, def.clone(), &tmp_glb, true)
            .expect("save 3d bundle");
        assert_eq!(saved.kind, MASCOT_KIND_3D);
        assert_eq!(
            saved.model_3d.as_ref().expect("model3d").embedded_clips.len(),
            CORE_3D_CLIP_KEYS.len()
        );

        let overview = list_mascots(&dir, "astro-bot");
        assert_eq!(overview.active_id, "astro-bot");
        assert!(overview.mascots.iter().any(|m| m.id == "astro-bot" && m.kind == MASCOT_KIND_3D));

        let loaded = get_mascot(&dir, "astro-bot").expect("get 3d bundle");
        assert_eq!(loaded.name, "Astro Bot");

        let read_bytes = read_mascot_model_glb(&dir, "astro-bot").expect("read model.glb");
        assert_eq!(read_bytes, glb_bytes);

        // Update manifest without copying glb
        let mut updated = loaded.clone();
        updated.name = "Astro v2".into();
        save_mascot(&dir, updated, false).expect("update 3d manifest");
        assert_eq!(get_mascot(&dir, "astro-bot").unwrap().name, "Astro v2");

        // Reject unknown clip name
        let mut bad_clip = loaded.clone();
        bad_clip.animations_3d.get_mut("happy").unwrap().clip = Some("does_not_exist".into());
        let err = save_mascot(&dir, bad_clip, false).expect_err("must reject unknown clip");
        assert!(err.contains("does_not_exist"));

        // Reject corrupt GLB
        let bad_glb = dir.join("bad.glb");
        fs::write(&bad_glb, b"not a glb").expect("write bad glb");
        assert!(save_3d_mascot_bundle(&dir, def, &bad_glb, false).is_err());

        // Delete bundle directory
        let deleted = delete_mascot(&dir, "astro-bot").expect("delete 3d bundle");
        assert_eq!(deleted.id, "astro-bot");
        assert!(!dir.join("astro-bot").exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_invalid_colors_and_path_traversal() {
        let mut bad = bit_mascot_definition();
        bad.id = "../evil".into();
        assert!(validate_mascot_definition(&bad).is_err());

        bad.id = "good-id".into();
        bad.body[0].fill = "javascript:alert(1)".into();
        assert!(validate_mascot_definition(&bad).is_err());

        bad.body[0].fill = "red".into();
        assert!(validate_mascot_definition(&bad).is_err());

        bad.body[0].fill = "$accent".into();
        assert!(validate_mascot_definition(&bad).is_ok());

        bad.body[0].fill = "#abc".into();
        assert!(validate_mascot_definition(&bad).is_ok());

        bad.body[0].fill = "#112233ff".into();
        assert!(validate_mascot_definition(&bad).is_ok());
    }

    #[test]
    fn delete_mascot_removes_corrupt_json_file() {
        let dir = temp_mascots_dir("corrupt");
        let corrupt = dir.join("broken-bot.json");
        fs::write(&corrupt, "{ not valid json").expect("write corrupt");

        let deleted = delete_mascot(&dir, "broken-bot").expect("should delete corrupt file");
        assert_eq!(deleted.id, "broken-bot");
        assert!(!corrupt.exists());

        let _ = fs::remove_dir_all(&dir);
    }
}
