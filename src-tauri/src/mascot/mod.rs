//! Gestione e validazione dei bundle mascotte 2D pixel-art (aspetto + animazioni
//! per ogni emozione/stato) di `roomie`.
//!
//! La mascotte integrata (`default` **Bit** 2D, con alias sola lettura `bit`) è protetta
//! e non può essere modificata né eliminata. Le mascotte personalizzate vengono salvate in
//! `<config_dir>/mascots/<id>.json`.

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
pub const MASCOTS_UPDATED_EVENT: &str = "roomie://mascots-updated";
pub const MASCOT_DELETE_REQUEST_EVENT: &str = "roomie://mascot-delete-request";

pub const DEFAULT_GRID_SIZE: u8 = 20;
pub const MIN_GRID_SIZE: u8 = 16;
pub const MAX_GRID_SIZE: u8 = 32;
pub const MAX_MASCOT_FILE_BYTES: u64 = 64 * 1024;
pub const MAX_RECTS_PER_LAYER: usize = 256;
pub const MAX_ANIM_FRAMES: usize = 8;
pub const MAX_RECTS_PER_FRAME: usize = 64;
pub const MIN_ANIM_DURATION_MS: u32 = 120;
pub const MAX_ANIM_DURATION_MS: u32 = 6000;
pub const MIN_FRAME_DURATION_MS: u32 = 80;
pub const MAX_FRAME_DURATION_MS: u32 = 2000;
pub const MAX_MASCOT_ID_LEN: usize = 48;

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

/// Preset di movimento sicuri consentiti per animazioni 2D.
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

/// Definizione completa di un bundle mascotte 2D pixel-art.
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

/// Restituisce la definizione dichiarativa `20×20` della mascotte 2D integrata **Bit** (`id: "default"`).
pub fn default_mascot_definition() -> MascotDefinition {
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
        id: DEFAULT_MASCOT_ID.to_string(),
        name: "Bit".to_string(),
        description: "Mascotte 2D pixel-art integrata di Roomie.".to_string(),
        source: MASCOT_SOURCE_BUILTIN.to_string(),
        kind: MASCOT_KIND_2D.to_string(),
        grid_size: DEFAULT_GRID_SIZE,
        body,
        front: Vec::new(),
        eyes,
        animations: default_2d_animations(),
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

    if def.kind != MASCOT_KIND_2D {
        return Err("Sono supportate solo mascotte 2D pixel-art.".into());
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

fn atomic_write_json(target: &Path, content: &str) -> Result<(), String> {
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
    fs::write(&tmp_path, content.as_bytes())
        .map_err(|e| format!("Scrittura mascotte fallita: {e}"))?;
    if let Err(err) = fs::rename(&tmp_path, target) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Salvataggio atomico mascotte fallito: {err}"));
    }
    Ok(())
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

/// Restituisce tutte le mascotte disponibili (`default` **Bit** 2D sempre prima + custom 2D ordinate).
/// Eventuali vecchie cartelle bundle 3D presenti su disco vengono ignorate silenziosamente.
pub fn list_mascots(dir: &Path, active_id: &str) -> MascotsOverview {
    let mut mascots = vec![default_mascot_definition()];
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
                if canonical_target.is_file()
                    && path.extension().and_then(|e| e.to_str()) == Some("json")
                {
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

    let resolved_active = if active_id.eq_ignore_ascii_case(BIT_MASCOT_ID) {
        DEFAULT_MASCOT_ID.to_string()
    } else if mascots.iter().any(|m| m.id == active_id) {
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

/// Recupera la definizione completa di una mascotte (`default`, alias `bit`, o custom 2D).
pub fn get_mascot(dir: &Path, raw_id: &str) -> Result<MascotDefinition, String> {
    let id = raw_id.trim();
    if id.eq_ignore_ascii_case(DEFAULT_MASCOT_ID) || id.eq_ignore_ascii_case(BIT_MASCOT_ID) {
        return Ok(default_mascot_definition());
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

    Err(format!("Mascotte '{valid_id}' non trovata."))
}

/// Salva una mascotte custom 2D.
pub fn save_mascot(
    dir: &Path,
    def: MascotDefinition,
    must_not_exist: bool,
) -> Result<MascotDefinition, String> {
    save_mascot_with_options(dir, def, must_not_exist, false)
}

/// Salva una mascotte custom 2D con controllo opzionale sulla completezza di tutte le 15 chiavi di animazione.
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

    if def.kind != MASCOT_KIND_2D {
        return Err("Sono supportate solo mascotte 2D pixel-art.".into());
    }
    validate_mascot_definition_with_options(&def, require_full_animations)?;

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

/// Elimina una mascotte custom 2D esistente (`<id>.json`).
/// Impedisce l'eliminazione della mascotte integrata `default` (alias `bit`).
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
            use_default_overlays: true,
        });
        fs::remove_file(&json_target)
            .map_err(|e| format!("Impossibile eliminare la mascotte '{id}': {e}"))?;
        return Ok(entry);
    }

    Err(format!("Mascotte '{id}' non trovata."))
}

/// Applica campi parziali JSON a una `MascotDefinition` 2D.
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

    #[test]
    fn default_mascot_serializes_and_is_protected() {
        let dir = temp_mascots_dir("default");
        let default_def = default_mascot_definition();
        assert_eq!(default_def.id, DEFAULT_MASCOT_ID);
        assert_eq!(default_def.name, "Bit");
        assert_eq!(default_def.source, MASCOT_SOURCE_BUILTIN);
        assert_eq!(default_def.kind, MASCOT_KIND_2D);
        assert_eq!(
            default_def.animations.len(),
            REQUIRED_MASCOT_ANIMATION_KEYS.len()
        );
        assert!(!default_def.body.is_empty());

        let overview = list_mascots(&dir, DEFAULT_MASCOT_ID);
        assert_eq!(overview.mascots.len(), 1);
        assert_eq!(overview.active_id, DEFAULT_MASCOT_ID);
        assert_eq!(overview.mascots[0].id, DEFAULT_MASCOT_ID);

        // Alias `bit` and unknown/old 3D IDs fall back gracefully to `default`.
        assert_eq!(list_mascots(&dir, BIT_MASCOT_ID).active_id, DEFAULT_MASCOT_ID);
        assert_eq!(list_mascots(&dir, "old-3d-mascot").active_id, DEFAULT_MASCOT_ID);
        assert_eq!(
            get_mascot(&dir, DEFAULT_MASCOT_ID).expect("get default").kind,
            MASCOT_KIND_2D
        );
        assert_eq!(
            get_mascot(&dir, BIT_MASCOT_ID).expect("get bit alias").id,
            DEFAULT_MASCOT_ID
        );

        assert!(save_mascot(&dir, default_def.clone(), false).is_err());
        assert!(delete_mascot(&dir, DEFAULT_MASCOT_ID).is_err());
        assert!(delete_mascot(&dir, BIT_MASCOT_ID).is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn custom_mascot_crud_and_validation() {
        let dir = temp_mascots_dir("crud");
        let mut custom = default_mascot_definition();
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
        assert_eq!(overview.mascots.len(), 2);
        assert_eq!(overview.active_id, "cat-bot");
        assert_eq!(overview.mascots[1].name, "Neo Cat");

        let deleted = delete_mascot(&dir, "cat-bot").expect("delete custom");
        assert_eq!(deleted.id, "cat-bot");
        assert!(get_mascot(&dir, "cat-bot").is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn list_mascots_ignores_leftover_3d_bundle_directories() {
        let dir = temp_mascots_dir("ignore3d");
        let bundle_dir = dir.join("old-3d");
        fs::create_dir_all(&bundle_dir).expect("mkdir bundle");
        fs::write(bundle_dir.join("manifest.json"), "{}").expect("write manifest");

        let overview = list_mascots(&dir, "old-3d");
        assert_eq!(overview.mascots.len(), 1);
        assert_eq!(overview.active_id, DEFAULT_MASCOT_ID);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn validates_2d_animation_bundle_strict_vs_legacy_and_frames() {
        let mut legacy = default_mascot_definition();
        legacy.id = "legacy-bot".into();
        legacy.animations.clear();

        // Backward compatible on disk read / loose validation.
        assert!(validate_mascot_definition(&legacy).is_ok());
        // Strict validation requires all 15 keys.
        let err = validate_mascot_definition_with_options(&legacy, true)
            .expect_err("strict must reject missing animations");
        assert!(err.contains("happy"));
        assert!(err.contains("idle"));

        let mut framed = default_mascot_definition();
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

        framed.kind = "3d".into();
        assert!(validate_mascot_definition(&framed).is_err());
    }

    #[test]
    fn rejects_invalid_colors_and_path_traversal() {
        let mut bad = default_mascot_definition();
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
