//! Unico modulo autorizzato a chiamare API specifiche OS.
//! Tutti i moduli di dominio devono passare esclusivamente dai trait qui definiti.

use std::path::{Path, PathBuf};

use crate::error::AppResult;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "windows")]
mod windows;

/// Nome canonico del servizio nel keyring del sistema operativo.
pub const KEYRING_SERVICE: &str = "roomie";

/// Limita i permessi di una directory privata all'utente corrente (`0o700` su Unix).
/// Best-effort: eventuali errori del filesystem vengono ignorati.
#[cfg(unix)]
pub fn restrict_private_dir_permissions(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o700));
}

#[cfg(not(unix))]
pub fn restrict_private_dir_permissions(_path: &Path) {}

/// Limita i permessi di un file privato all'utente corrente (`0o600` su Unix).
/// Best-effort: eventuali errori del filesystem vengono ignorati.
#[cfg(unix)]
pub fn restrict_private_file_permissions(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
}

#[cfg(not(unix))]
pub fn restrict_private_file_permissions(_path: &Path) {}

/// Verifica che una directory privata su Unix sia reale (non symlink), appartenente all'utente corrente
/// e non accessibile a gruppo/altri (`mode & 0o077 == 0`).
#[cfg(unix)]
pub fn is_safe_private_dir(path: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return false;
    };
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return false;
    }
    let euid = unsafe { libc::geteuid() };
    meta.uid() == euid && (meta.mode() & 0o077) == 0
}

#[cfg(not(unix))]
pub fn is_safe_private_dir(path: &Path) -> bool {
    path.is_dir()
}

/// Restituisce una directory radice temporanea privata per l'utente corrente.
/// Su Unix preferisce `$XDG_RUNTIME_DIR/roomie-temp` o `temp_dir()/roomie-temp-<uid>`,
/// rifiutando directory symlink o di proprietà di altri utenti.
pub fn resolve_private_temp_root(dir_name: &str) -> PathBuf {
    #[cfg(unix)]
    {
        if let Some(xdg) = std::env::var_os("XDG_RUNTIME_DIR") {
            let xdg_path = PathBuf::from(xdg);
            if xdg_path.is_absolute() && xdg_path.is_dir() {
                return xdg_path.join(dir_name);
            }
        }
        let uid = unsafe { libc::geteuid() };
        std::env::temp_dir().join(format!("{dir_name}-{uid}"))
    }
    #[cfg(not(unix))]
    {
        std::env::temp_dir().join(dir_name)
    }
}

/// Risolve la directory di configurazione `roomie` rispettando XDG/AppData (ignora XDG relativi).
pub fn resolve_config_dir() -> AppResult<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        let base = std::env::var_os("APPDATA").ok_or_else(|| {
            crate::error::AppError::State("variabile ambiente APPDATA mancante".into())
        })?;
        Ok(PathBuf::from(base).join("roomie"))
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME") {
            let p = PathBuf::from(xdg);
            if !p.as_os_str().is_empty() && p.is_absolute() {
                return Ok(p.join("roomie"));
            }
        }
        let home = std::env::var_os("HOME").ok_or_else(|| {
            crate::error::AppError::State("variabile ambiente HOME mancante".into())
        })?;
        Ok(PathBuf::from(home).join(".config").join("roomie"))
    }
}

/// Risolve la directory dati `roomie` rispettando XDG/LocalAppData (ignora XDG relativi).
pub fn resolve_data_dir() -> AppResult<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        let base = std::env::var_os("LOCALAPPDATA").ok_or_else(|| {
            crate::error::AppError::State("variabile ambiente LOCALAPPDATA mancante".into())
        })?;
        Ok(PathBuf::from(base).join("roomie"))
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Some(xdg) = std::env::var_os("XDG_DATA_HOME") {
            let p = PathBuf::from(xdg);
            if !p.as_os_str().is_empty() && p.is_absolute() {
                return Ok(p.join("roomie"));
            }
        }
        let home = std::env::var_os("HOME").ok_or_else(|| {
            crate::error::AppError::State("variabile ambiente HOME mancante".into())
        })?;
        Ok(PathBuf::from(home).join(".local").join("share").join("roomie"))
    }
}

/// Restituisce il percorso globale `opencode.json` condiviso con la CLI di OpenCode.
pub fn default_opencode_global_config_path() -> AppResult<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        let home = std::env::var_os("USERPROFILE").ok_or_else(|| {
            crate::error::AppError::State("variabile ambiente USERPROFILE mancante".into())
        })?;
        Ok(PathBuf::from(home)
            .join(".config")
            .join("opencode")
            .join("opencode.json"))
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME") {
            let p = PathBuf::from(xdg);
            if !p.as_os_str().is_empty() && p.is_absolute() {
                return Ok(p.join("opencode").join("opencode.json"));
            }
        }
        let home = std::env::var_os("HOME").ok_or_else(|| {
            crate::error::AppError::State("variabile ambiente HOME mancante".into())
        })?;
        Ok(PathBuf::from(home)
            .join(".config")
            .join("opencode")
            .join("opencode.json"))
    }
}

/// Larghezza massima del drawer rispetto al monitor (e larghezza della finestra OS trasparente).
pub const MAX_WINDOW_WIDTH_PERCENT: f64 = 70.0;

/// Larghezza minima logica del drawer in pixel.
pub const MIN_WINDOW_WIDTH_PX: f64 = 640.0;

/// Dimensione logica della striscia interattiva dell'handle collassato (allineata a `.hover-zone` in CSS).
pub(crate) const COLLAPSED_HANDLE_WIDTH_PX: i32 = 224;
pub(crate) const COLLAPSED_HANDLE_HEIGHT_PX: i32 = 14;

/// Durata (ms) dell'animazione di chiusura del drawer prima di applicare
/// la maschera input ridotta e i cambi di stato OS (coordinata con `--duration-drop-close: 190ms`).
pub(crate) const DRAWER_CLOSE_ANIMATION_MS: u64 = 205;

/// Calcola il rettangolo `(x, y, width, height)` della striscia interattiva dell'handle collassato.
pub(crate) fn compute_collapsed_handle_rect(win_width_px: i32, scale: f64) -> (i32, i32, i32, i32) {
    let s = safe_scale_factor(scale);
    let handle_w = (f64::from(COLLAPSED_HANDLE_WIDTH_PX) * s).round().max(1.0) as i32;
    let handle_h = (f64::from(COLLAPSED_HANDLE_HEIGHT_PX) * s).round().max(1.0) as i32;
    let clamped_w = handle_w.min(win_width_px.max(1));
    let x = ((win_width_px - clamped_w) / 2).max(0);
    (x, 0, clamped_w, handle_h)
}

/// Ritorna `true` per gli stati `QUERY_USER_NOTIFICATION_STATE` di Windows associati a fullscreen/presentazione.
#[allow(dead_code)]
pub(crate) fn is_quns_fullscreen_state(state: i32) -> bool {
    matches!(state, 2..=4)
}

/// Verifica se il rettangolo finestra `(left, top, right, bottom)` copre interamente il monitor.
#[allow(dead_code)]
pub(crate) fn is_rect_covering_monitor(
    win: (i32, i32, i32, i32),
    mon: (i32, i32, i32, i32),
) -> bool {
    mon.2 > mon.0
        && mon.3 > mon.1
        && win.0 <= mon.0
        && win.1 <= mon.1
        && win.2 >= mon.2
        && win.3 >= mon.3
}

/// Scorciatoia globale normalizzata (cross-platform).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedHotkey {
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
    pub super_key: bool,
    pub key: String,
}

/// Analizza una specifica hotkey (es. `"Ctrl+Alt+Space"`, `"Super+Shift+R"`, `"Alt+F2"`).
pub fn parse_hotkey_spec(raw: &str) -> AppResult<ParsedHotkey> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(crate::error::AppError::Validation(
            "Hotkey vuota".into(),
        ));
    }
    let mut ctrl = false;
    let mut alt = false;
    let mut shift = false;
    let mut super_key = false;
    let mut key: Option<String> = None;

    for part in trimmed.split('+') {
        let token = part.trim();
        if token.is_empty() {
            return Err(crate::error::AppError::Validation(format!(
                "Hotkey non valida: '{trimmed}'"
            )));
        }
        match token.to_ascii_lowercase().as_str() {
            "ctrl" | "control" => ctrl = true,
            "alt" => alt = true,
            "shift" => shift = true,
            "super" | "meta" | "win" | "cmd" => super_key = true,
            other => {
                if key.is_some() {
                    return Err(crate::error::AppError::Validation(format!(
                        "Troppi tasti principali nella hotkey: '{trimmed}'"
                    )));
                }
                let normalized = match other {
                    "space" => "Space".to_string(),
                    "tab" => "Tab".to_string(),
                    "enter" | "return" => "Enter".to_string(),
                    "esc" | "escape" => "Escape".to_string(),
                    "backspace" => "Backspace".to_string(),
                    "up" => "Up".to_string(),
                    "down" => "Down".to_string(),
                    "left" => "Left".to_string(),
                    "right" => "Right".to_string(),
                    s if s.len() == 1 && s.as_bytes()[0].is_ascii_alphanumeric() => {
                        s.to_ascii_uppercase()
                    }
                    s if s.starts_with('f') && s.len() >= 2 && s.len() <= 3 => {
                        let num = s[1..].parse::<u8>().ok().filter(|n| (1..=12).contains(n));
                        match num {
                            Some(n) => format!("F{n}"),
                            None => {
                                return Err(crate::error::AppError::Validation(format!(
                                    "Tasto non supportato nella hotkey: '{token}'"
                                )));
                            }
                        }
                    }
                    _ => {
                        return Err(crate::error::AppError::Validation(format!(
                            "Tasto non supportato nella hotkey: '{token}'"
                        )));
                    }
                };
                key = Some(normalized);
            }
        }
    }

    if !(ctrl || alt || shift || super_key) {
        return Err(crate::error::AppError::Validation(
            "La hotkey deve includere almeno un modificatore (Ctrl, Alt, Shift o Super)".into(),
        ));
    }
    let Some(key) = key else {
        return Err(crate::error::AppError::Validation(
            "La hotkey deve includere un tasto principale".into(),
        ));
    };

    Ok(ParsedHotkey {
        ctrl,
        alt,
        shift,
        super_key,
        key,
    })
}

/// Formatta una hotkey nella sintassi XDG GlobalShortcuts (`preferred_trigger`).
#[allow(dead_code)]
pub(crate) fn format_xdg_shortcut_trigger(hk: &ParsedHotkey) -> String {
    let mut parts: Vec<&str> = Vec::new();
    if hk.ctrl {
        parts.push("CTRL");
    }
    if hk.alt {
        parts.push("ALT");
    }
    if hk.shift {
        parts.push("SHIFT");
    }
    if hk.super_key {
        parts.push("LOGO");
    }
    let key_part = match hk.key.as_str() {
        "Space" => "space".to_string(),
        "Enter" => "Return".to_string(),
        "Escape" => "Escape".to_string(),
        "Tab" => "Tab".to_string(),
        "Backspace" => "BackSpace".to_string(),
        "Up" | "Down" | "Left" | "Right" => hk.key.clone(),
        other if other.starts_with('F') && other.len() >= 2 => other.to_string(),
        other => other.to_ascii_lowercase(),
    };
    let mut out = parts.join("+");
    out.push('+');
    out.push_str(&key_part);
    out
}

/// Mappa il tasto normalizzato al nome keysym X11 per `XStringToKeysym`.
#[allow(dead_code)]
pub(crate) fn x11_keysym_name(key: &str) -> String {
    match key {
        "Space" => "space".to_string(),
        "Enter" => "Return".to_string(),
        "Escape" => "Escape".to_string(),
        "Tab" => "Tab".to_string(),
        "Backspace" => "BackSpace".to_string(),
        "Up" | "Down" | "Left" | "Right" => key.to_string(),
        other if other.starts_with('F') && other.len() >= 2 => other.to_string(),
        other => other.to_ascii_lowercase(),
    }
}

/// Mappa il tasto normalizzato al codice virtual-key Win32 (`VK_*`).
#[allow(dead_code)]
pub(crate) fn win32_virtual_key(key: &str) -> Option<u32> {
    match key {
        "Space" => Some(0x20),
        "Tab" => Some(0x09),
        "Enter" => Some(0x0D),
        "Escape" => Some(0x1B),
        "Backspace" => Some(0x08),
        "Left" => Some(0x25),
        "Up" => Some(0x26),
        "Right" => Some(0x27),
        "Down" => Some(0x28),
        other if other.len() == 1 => {
            let b = other.as_bytes()[0].to_ascii_uppercase();
            if b.is_ascii_alphanumeric() {
                Some(u32::from(b))
            } else {
                None
            }
        }
        other if other.starts_with('F') && other.len() >= 2 => {
            let n = other[1..].parse::<u32>().ok()?;
            if (1..=12).contains(&n) {
                Some(0x70 + (n - 1))
            } else {
                None
            }
        }
        _ => None,
    }
}

/// Calcola l'altezza massima logica utilizzabile per la finestra top-edge su un dato monitor.
pub(crate) fn compute_max_window_height(mon_logical_h: f64) -> f64 {
    (mon_logical_h - 24.0).max(400.0).round()
}

/// Calcola la dimensione logica `(width, height)` della finestra top-edge per un dato monitor.
pub(crate) fn compute_top_drawer_size(
    mon_logical_w: f64,
    mon_logical_h: f64,
    height_px: u16,
) -> (f64, f64) {
    let min_w = MIN_WINDOW_WIDTH_PX.min(mon_logical_w);
    let target_w = (mon_logical_w * (MAX_WINDOW_WIDTH_PERCENT / 100.0))
        .round()
        .clamp(min_w, mon_logical_w);
    let desired_h = (f64::from(height_px) + 32.0).max(600.0);
    let max_h = compute_max_window_height(mon_logical_h);
    let target_h = desired_h.min(max_h).round();
    (target_w, target_h)
}

/// Risolve il monitor target con fallback a `available_monitors()` prima della prima `show()`.
pub(crate) fn resolve_target_monitor(window: &tauri::WebviewWindow) -> Option<tauri::Monitor> {
    window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten())
        .or_else(|| {
            window
                .available_monitors()
                .ok()
                .and_then(|list| list.into_iter().next())
        })
}

/// Restituisce un `scale_factor` finito e positivo (fallback `1.0`).
pub(crate) fn safe_scale_factor(raw: f64) -> f64 {
    if raw.is_finite() && raw > 0.0 {
        raw
    } else {
        1.0
    }
}

/// Rimuove caratteri di controllo (`\0`, `\r`, `\n`) da token destinati a comandi shell.
pub(crate) fn sanitize_shell_token(raw: &str) -> String {
    raw.chars()
        .filter(|c| !matches!(c, '\0' | '\r' | '\n'))
        .collect()
}

fn is_bare_shell_safe(token: &str) -> bool {
    !token.is_empty()
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b':' | b'/' | b'@'))
}

/// Esegue l'escape dei delimitatori single-quote di PowerShell inclusi gli apostrofi tipografici Unicode
/// (`\u{2018}`, `\u{2019}`, `\u{201A}`, `\u{201B}`), interpretati da PowerShell come `'`.
pub fn escape_powershell_single_quoted(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '\'' | '\u{2018}' | '\u{2019}' | '\u{201A}' | '\u{201B}' => {
                out.push(ch);
                out.push(ch);
            }
            other => out.push(other),
        }
    }
    out
}

/// Codifica uno script PowerShell in UTF-16LE Base64 per `-EncodedCommand`.
#[allow(dead_code)]
pub fn encode_powershell_utf16le_base64(script: &str) -> String {
    use base64::Engine as _;
    let mut bytes = Vec::with_capacity(script.len() * 2);
    for unit in script.encode_utf16() {
        bytes.extend_from_slice(&unit.to_le_bytes());
    }
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// Quota in modo sicuro un argomento shell per la piattaforma corrente,
/// lasciando invariati i token semplici alfanumerici (es. `sess-42`).
pub fn quote_shell_arg(raw: &str) -> String {
    let clean = sanitize_shell_token(raw);
    if is_bare_shell_safe(&clean) {
        return clean;
    }
    #[cfg(target_os = "windows")]
    {
        format!("'{}'", escape_powershell_single_quoted(&clean))
    }
    #[cfg(not(target_os = "windows"))]
    {
        format!("'{}'", clean.replace('\'', "'\\''"))
    }
}

/// Formatta il comando di resume di OpenCode includendo `OPENCODE_DB` quotato in modo sicuro.
pub fn format_opencode_resume_command(db_path: &str, session_id: &str) -> String {
    let clean_db = sanitize_shell_token(db_path);
    let quoted_session = quote_shell_arg(session_id);
    #[cfg(target_os = "windows")]
    {
        let escaped_db = escape_powershell_single_quoted(&clean_db);
        format!("$env:OPENCODE_DB='{escaped_db}'; opencode --session {quoted_session}")
    }
    #[cfg(not(target_os = "windows"))]
    {
        let escaped_db = clean_db
            .replace('\\', "\\\\")
            .replace('"', "\\\"")
            .replace('$', "\\$")
            .replace('`', "\\`");
        format!("OPENCODE_DB=\"{escaped_db}\" opencode --session {quoted_session}")
    }
}

/// Evita che i subprocess in background (adapter ACP, STT, IDE) aprano una finestra console su Windows.
/// No-op sulle altre piattaforme.
pub(crate) fn hide_console_window(cmd: &mut std::process::Command) -> &mut std::process::Command {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// Posiziona la finestra al centro del bordo superiore del monitor corrente (o primario).
pub(crate) fn position_top_center_with_width(
    window: &tauri::WebviewWindow,
    expected_logical_w: Option<f64>,
) -> AppResult<()> {
    if let Some(monitor) = resolve_target_monitor(window) {
        let mon_pos = monitor.position();
        let mon_size = monitor.size();
        let scale = safe_scale_factor(monitor.scale_factor());
        let win_w_phys = match expected_logical_w {
            Some(w) => (w * scale).round() as i32,
            None => window
                .outer_size()
                .map_err(|e| crate::error::AppError::Platform(e.to_string()))?
                .width as i32,
        };

        let x = mon_pos.x + ((mon_size.width as i32 - win_w_phys) / 2).max(0);
        let y = mon_pos.y;
        window
            .set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(x, y)))
            .map_err(|e| crate::error::AppError::Platform(e.to_string()))?;
    }
    Ok(())
}

/// Ridimensiona la finestra al 70% della larghezza logica del monitor e la centra sul bordo superiore.
pub(crate) fn resize_and_center_top_edge(
    window: &tauri::WebviewWindow,
    height_px: u16,
) -> AppResult<Option<(f64, f64)>> {
    let Some(monitor) = resolve_target_monitor(window) else {
        return Ok(None);
    };
    let scale = safe_scale_factor(monitor.scale_factor());
    let mon_size = monitor.size();
    let mon_logical_w = mon_size.width as f64 / scale;
    let mon_logical_h = mon_size.height as f64 / scale;
    let (win_w, win_h) = compute_top_drawer_size(mon_logical_w, mon_logical_h, height_px);

    let _ = window.set_resizable(true);
    window
        .set_size(tauri::Size::Logical(tauri::LogicalSize::new(win_w, win_h)))
        .map_err(|e| crate::error::AppError::Platform(e.to_string()))?;
    let _ = window.set_resizable(false);
    let _ = position_top_center_with_width(window, Some(win_w));

    Ok(Some((win_w, win_h)))
}

/// Valida un URL esterno prima di passarlo al browser/handler di sistema.
/// Accetta solo schemi `http`, `https` e `mailto`.
pub fn validate_external_url(raw: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(crate::error::AppError::Validation(
            "URL vuoto".into(),
        ));
    }
    let parsed = url::Url::parse(trimmed)
        .map_err(|e| crate::error::AppError::Validation(format!("URL non valido: {e}")))?;
    match parsed.scheme() {
        "http" | "https" | "mailto" => Ok(parsed.into()),
        other => Err(crate::error::AppError::Validation(format!(
            "Schema URL non consentito: {other}"
        ))),
    }
}

/// Apre un URL esterno (`http`, `https`, `mailto`) con l'applicazione predefinita del sistema.
pub fn open_external_url(raw: &str) -> AppResult<()> {
    let safe_url = validate_external_url(raw)?;
    #[cfg(target_os = "linux")]
    {
        linux::open_external_url(&safe_url)
    }
    #[cfg(target_os = "windows")]
    {
        windows::open_external_url(&safe_url)
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        let _ = safe_url;
        Err(crate::error::AppError::Platform(
            "apertura URL esterni non supportata su questa piattaforma".into(),
        ))
    }
}

/// Decodifica percent-encoding UTF-8 di base (es. `%20` -> spazio) senza dipendenze aggiuntive.
fn percent_decode_path(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16);
            let lo = (bytes[i + 2] as char).to_digit(16);
            if let (Some(h), Some(l)) = (hi, lo) {
                out.push(((h << 4) | l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Rimuove eventuali `#fragment` (es. `#L10-L20`) e `?query` da un riferimento file.
fn strip_link_fragment_and_query(raw: &str) -> &str {
    let without_hash = raw.split('#').next().unwrap_or(raw);
    without_hash.split('?').next().unwrap_or(without_hash)
}

/// Ritorna `true` per percorsi UNC/network/device di Windows (`\\...`, `//...`, `\\?\`, `\\.\`).
fn is_unc_or_device_path(raw: &str) -> bool {
    let trimmed = raw.trim();
    trimmed.starts_with(r"\\") || trimmed.starts_with("//")
}

/// Rimuove il prefisso verbatim di drive locale Windows (`\\?\C:\...`) restituito da `canonicalize()`,
/// ignorando invece percorsi di rete o device (`\\?\UNC\...`, `\\?\GLOBALROOT\...`, `\\.\...`).
pub(crate) fn strip_verbatim_local_drive_prefix(raw: &str) -> Option<&str> {
    let rest = raw.strip_prefix(r"\\?\")?;
    let bytes = rest.as_bytes();
    if bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'\\' || bytes[2] == b'/')
    {
        Some(rest)
    } else {
        None
    }
}

/// Ritorna `true` se il file ha un'estensione eseguibile, script o shortcut che non deve essere lanciata direttamente.
pub fn is_blocked_executable_path(path: &Path) -> bool {
    if path.is_dir() {
        return false;
    }
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "exe"
            | "bat"
            | "cmd"
            | "com"
            | "pif"
            | "scr"
            | "msi"
            | "msp"
            | "vbs"
            | "vbe"
            | "js"
            | "jse"
            | "wsf"
            | "wsh"
            | "ps1"
            | "psm1"
            | "psd1"
            | "hta"
            | "lnk"
            | "cpl"
            | "reg"
            | "inf"
            | "desktop"
            | "appimage"
            | "sh"
            | "bash"
            | "zsh"
            | "csh"
            | "ksh"
            | "command"
            | "action"
    )
}

/// Risolve un collegamento a file locale (`file://`, percorso assoluto o relativo rispetto a `cwd`).
/// Rifiuta schemi non-`file`, host remoti, percorsi UNC/device, caratteri di controllo e percorsi inesistenti.
pub fn resolve_local_link_path(raw: &str, cwd: Option<&Path>) -> AppResult<PathBuf> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(crate::error::AppError::Validation(
            "Percorso file vuoto".into(),
        ));
    }
    if trimmed.chars().any(|c| matches!(c, '\0' | '\r' | '\n')) {
        return Err(crate::error::AppError::Validation(
            "Percorso file non valido".into(),
        ));
    }
    if is_unc_or_device_path(trimmed) {
        return Err(crate::error::AppError::Validation(
            "Percorsi di rete UNC o device non consentiti".into(),
        ));
    }

    let candidate: PathBuf = if trimmed.contains("://") || {
        // Rileva schemi URI diversi da lettere di drive Windows (`C:\` / `C:/`).
        let bytes = trimmed.as_bytes();
        let is_win_drive = bytes.len() >= 2
            && bytes[0].is_ascii_alphabetic()
            && bytes[1] == b':';
        !is_win_drive
            && trimmed
                .split_once(':')
                .map(|(scheme, _)| {
                    !scheme.is_empty()
                        && !scheme.contains('/')
                        && !scheme.contains('\\')
                        && scheme
                            .chars()
                            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
                })
                .unwrap_or(false)
    } {
        let mut parsed = url::Url::parse(trimmed)
            .map_err(|e| crate::error::AppError::Validation(format!("URI file non valido: {e}")))?;
        if parsed.scheme() != "file" {
            return Err(crate::error::AppError::Validation(format!(
                "Schema file non consentito: {}",
                parsed.scheme()
            )));
        }
        if let Some(host) = parsed.host_str() {
            if !host.is_empty() && !host.eq_ignore_ascii_case("localhost") {
                return Err(crate::error::AppError::Validation(
                    "URI file:// con host remoto non consentito".into(),
                ));
            }
        }
        parsed.set_fragment(None);
        parsed.set_query(None);
        let file_path = parsed.to_file_path().map_err(|()| {
            crate::error::AppError::Validation("Impossibile convertire l'URI file:// in percorso".into())
        })?;
        if is_unc_or_device_path(&file_path.to_string_lossy()) {
            return Err(crate::error::AppError::Validation(
                "Percorsi di rete UNC o device non consentiti".into(),
            ));
        }
        file_path
    } else {
        let clean = strip_link_fragment_and_query(trimmed);
        let decoded = percent_decode_path(clean);
        let decoded_trimmed = decoded.trim();
        if decoded_trimmed.is_empty() {
            return Err(crate::error::AppError::Validation(
                "Percorso file vuoto".into(),
            ));
        }
        if decoded_trimmed
            .chars()
            .any(|c| matches!(c, '\0' | '\r' | '\n'))
        {
            return Err(crate::error::AppError::Validation(
                "Percorso file non valido".into(),
            ));
        }
        if is_unc_or_device_path(decoded_trimmed) {
            return Err(crate::error::AppError::Validation(
                "Percorsi di rete UNC o device non consentiti".into(),
            ));
        }
        let path = if decoded_trimmed == "~"
            || decoded_trimmed.starts_with("~/")
            || decoded_trimmed.starts_with("~\\")
        {
            let home_var = home_env_var();
            let home = std::env::var_os(home_var).ok_or_else(|| {
                crate::error::AppError::Context(format!(
                    "variabile ambiente {home_var} non impostata"
                ))
            })?;
            let rest = decoded_trimmed
                .trim_start_matches('~')
                .trim_start_matches(['/', '\\']);
            if rest.is_empty() {
                PathBuf::from(home)
            } else {
                PathBuf::from(home).join(rest)
            }
        } else {
            PathBuf::from(decoded_trimmed)
        };
        if path.is_absolute() {
            path
        } else if let Some(base) = cwd.filter(|p| p.is_absolute()) {
            base.join(path)
        } else {
            return Err(crate::error::AppError::Validation(
                "Percorso relativo senza working directory (cwd) assoluta".into(),
            ));
        }
    };

    if !candidate.exists() {
        return Err(crate::error::AppError::NotFound(format!(
            "File o cartella non trovato: {}",
            candidate.display()
        )));
    }
    let resolved = candidate.canonicalize().unwrap_or(candidate);
    let resolved_str = resolved.to_string_lossy();
    if is_unc_or_device_path(&resolved_str)
        && strip_verbatim_local_drive_prefix(&resolved_str).is_none()
    {
        return Err(crate::error::AppError::Validation(
            "Percorsi di rete UNC o device non consentiti".into(),
        ));
    }
    Ok(resolved)
}

/// Apre un file o una cartella locale con l'applicazione predefinita del sistema.
pub fn open_local_path(raw: &str, cwd: Option<&str>) -> AppResult<()> {
    let cwd_path = cwd
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(Path::new);
    let target = resolve_local_link_path(raw, cwd_path)?;
    if is_blocked_executable_path(&target) {
        return Err(crate::error::AppError::Validation(format!(
            "Apertura diretta bloccata per sicurezza (file eseguibile/script): {}",
            target.display()
        )));
    }
    #[cfg(target_os = "linux")]
    {
        linux::open_local_path(&target)
    }
    #[cfg(target_os = "windows")]
    {
        windows::open_local_path(&target)
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        let _ = target;
        Err(crate::error::AppError::Platform(
            "apertura file locali non supportata su questa piattaforma".into(),
        ))
    }
}

/// Directory aggiuntive comuni dove possono risiedere CLI agentiche installate dall'utente.
pub fn extra_binary_search_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    #[cfg(target_os = "windows")]
    {
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            dirs.push(PathBuf::from(local).join("Programs"));
        }
        if let Some(profile) = std::env::var_os("USERPROFILE") {
            dirs.push(PathBuf::from(profile).join(".opencode").join("bin"));
        }
        if let Some(appdata) = std::env::var_os("APPDATA") {
            dirs.push(PathBuf::from(appdata).join("npm"));
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Some(home) = std::env::var_os("HOME") {
            let home_dir = PathBuf::from(home);
            dirs.push(home_dir.join(".opencode").join("bin"));
            dirs.push(home_dir.join(".local").join("bin"));
            dirs.push(home_dir.join(".bun").join("bin"));
            dirs.push(home_dir.join(".npm-global").join("bin"));
        }
        dirs.push(PathBuf::from("/usr/local/bin"));
    }
    dirs
}

/// Varianti del nome eseguibile per piattaforma corrente.
pub fn executable_candidates(command: &str) -> Vec<String> {
    #[cfg(target_os = "windows")]
    {
        let lower = command.to_ascii_lowercase();
        if lower.ends_with(".exe") || lower.ends_with(".cmd") || lower.ends_with(".bat") {
            vec![command.to_string()]
        } else {
            vec![
                command.to_string(),
                format!("{command}.exe"),
                format!("{command}.cmd"),
                format!("{command}.bat"),
            ]
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        vec![command.to_string()]
    }
}

/// Restituisce la variabile d'ambiente della home directory per la piattaforma corrente.
pub fn home_env_var() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "USERPROFILE"
    }
    #[cfg(not(target_os = "windows"))]
    {
        "HOME"
    }
}

/// Metadati della piattaforma corrente per selezionare gli asset precompilati di `whisper.cpp`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WhisperReleasePlatform {
    /// `"linux"`, `"windows"` o `"unsupported"`.
    pub os: &'static str,
    /// `"x64"`, `"arm64"`, `"x86"` o `"unsupported"`.
    pub arch: &'static str,
    /// Nome canonico del binario CLI (`"whisper-cli"` o `"whisper-cli.exe"`).
    pub binary_filename: &'static str,
    /// True se esistono build GPU precompilate nelle release ufficiali `ggml-org/whisper.cpp`.
    pub supports_gpu_prebuilt: bool,
}

/// Restituisce la descrizione piattaforma corrente per il download di `whisper.cpp`.
pub fn current_whisper_release_platform() -> WhisperReleasePlatform {
    #[cfg(target_os = "linux")]
    {
        let arch = match std::env::consts::ARCH {
            "x86_64" => "x64",
            "aarch64" => "arm64",
            _ => "unsupported",
        };
        WhisperReleasePlatform {
            os: "linux",
            arch,
            binary_filename: "whisper-cli",
            supports_gpu_prebuilt: false,
        }
    }
    #[cfg(target_os = "windows")]
    {
        let arch = match std::env::consts::ARCH {
            "x86_64" => "x64",
            "aarch64" => "arm64",
            "x86" => "x86",
            _ => "unsupported",
        };
        WhisperReleasePlatform {
            os: "windows",
            arch,
            binary_filename: "whisper-cli.exe",
            supports_gpu_prebuilt: matches!(arch, "x64" | "arm64"),
        }
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        WhisperReleasePlatform {
            os: "unsupported",
            arch: "unsupported",
            binary_filename: "whisper-cli",
            supports_gpu_prebuilt: false,
        }
    }
}

/// Ritorna `true` se `path` è un file esistente eseguibile dalla piattaforma corrente.
pub fn is_executable_file(path: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if !path.is_file() {
            return false;
        }
        std::fs::metadata(path)
            .map(|m| m.permissions().mode() & 0o111 != 0)
            .unwrap_or(false)
    }
    #[cfg(not(unix))]
    {
        path.is_file()
    }
}

/// Imposta i permessi di esecuzione (`0o755`) su sistemi Unix; no-op su Windows.
pub fn set_executable_permissions(path: &Path) -> AppResult<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = std::fs::metadata(path)?.permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(path, perms)?;
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
    Ok(())
}

/// Crea un symlink relativo su sistemi Unix; no-op su piattaforme non Unix.
pub fn create_relative_symlink(link_path: &Path, target: &Path) -> AppResult<()> {
    #[cfg(unix)]
    {
        if link_path.symlink_metadata().is_ok() {
            let _ = std::fs::remove_file(link_path);
        }
        std::os::unix::fs::symlink(target, link_path)?;
    }
    #[cfg(not(unix))]
    {
        let _ = (link_path, target);
    }
    Ok(())
}

/// Cerca il primo eseguibile corrispondente in `PATH` e nelle directory extra di `roomie`.
pub fn find_binary_in_path(names: &[&str]) -> Option<PathBuf> {
    let mut search_dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|raw| std::env::split_paths(&raw).collect())
        .unwrap_or_default();

    for extra in extra_binary_search_dirs() {
        if !search_dirs.contains(&extra) {
            search_dirs.push(extra);
        }
    }

    for name in names {
        let candidates = executable_candidates(name);
        for dir in &search_dirs {
            for candidate_name in &candidates {
                let candidate = dir.join(candidate_name);
                if is_executable_file(&candidate) {
                    return Some(candidate);
                }
            }
        }
    }
    None
}

/// Espande un eventuale prefisso `~` / `~/` / `~\` usando la home directory dell'utente.
pub fn expand_home_path(raw: &str) -> PathBuf {
    let trimmed = raw.trim();
    if trimmed == "~" || trimmed.starts_with("~/") || trimmed.starts_with("~\\") {
        if let Some(home) = std::env::var_os(home_env_var()) {
            let rest = trimmed
                .trim_start_matches('~')
                .trim_start_matches(['/', '\\']);
            return if rest.is_empty() {
                PathBuf::from(home)
            } else {
                PathBuf::from(home).join(rest)
            };
        }
    }
    PathBuf::from(trimmed)
}

/// Informazioni di integrazione della finestra overlay con il desktop OS.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OverlayBackend {
    /// Linux Wayland con `gtk-layer-shell` (ancoraggio bordo superiore, no tiling).
    LayerShell,
    /// Linux fallback ancorato al bordo superiore (X11 o KDE Plasma con script KWin).
    LinuxFallback,
    /// Finestra standard decorata dal sistema (spostabile/ridimensionabile dall'utente),
    /// usata sui compositor che non supportano l'ancoraggio al bordo superiore (es. GNOME Wayland).
    NormalWindow,
    /// Windows topmost + tool window.
    WindowsTopmost,
    /// Piattaforma generica non ancora implementata (si comporta come finestra standard).
    Unsupported,
}

/// Calcola una dimensione iniziale logica `(width, height)` comoda per la modalità finestra standard.
#[allow(dead_code)]
pub(crate) fn compute_normal_window_size(
    mon_logical_w: f64,
    mon_logical_h: f64,
    height_px: u16,
) -> (f64, f64) {
    let min_w = MIN_WINDOW_WIDTH_PX.min(mon_logical_w);
    let target_w = 1040.0_f64.min((mon_logical_w - 80.0).max(min_w)).clamp(min_w, mon_logical_w);
    let desired_h = (f64::from(height_px) + 60.0).max(640.0);
    let max_h = (mon_logical_h - 96.0).max(480.0);
    let target_h = desired_h.min(max_h).round();
    (target_w.round(), target_h)
}

/// Calcola una dimensione iniziale logica `(width, height)` comoda per la modalità finestra standard
/// interrogando il monitor primario dell'app (fallback sicuro `1040×(height_px+60)`).
pub(crate) fn compute_normal_window_size_for_app(
    app: &tauri::AppHandle,
    height_px: u16,
) -> (f64, f64) {
    let monitor = app
        .primary_monitor()
        .ok()
        .flatten()
        .or_else(|| app.available_monitors().ok().and_then(|v| v.into_iter().next()));
    if let Some(m) = monitor {
        let scale = safe_scale_factor(m.scale_factor());
        let sz = m.size();
        return compute_normal_window_size(
            sz.width as f64 / scale,
            sz.height as f64 / scale,
            height_px,
        );
    }
    (1040.0, (f64::from(height_px) + 60.0).max(640.0))
}

/// Astratto cross-platform per la shell overlay sul bordo superiore.
pub trait PlatformOverlay: Send + Sync {
    fn backend(&self) -> OverlayBackend;

    /// Ritorna `true` quando la finestra è in modalità normale decorata dal sistema
    /// anziché ancorata al bordo superiore come drawer a scomparsa.
    fn is_normal_window(&self) -> bool {
        matches!(
            self.backend(),
            OverlayBackend::NormalWindow | OverlayBackend::Unsupported
        )
    }

    /// Ritorna `true` se il sistema/compositor corrente supporta l'ancoraggio al bordo superiore.
    fn supports_anchored_drawer(&self) -> bool {
        !matches!(
            self.backend(),
            OverlayBackend::NormalWindow | OverlayBackend::Unsupported
        )
    }

    /// Verifica (prima della creazione della finestra) se la modalità drawer ancorato è supportata.
    fn can_anchor_drawer(&self) -> bool {
        self.supports_anchored_drawer()
    }

    /// Prepara il backend OS prima della creazione/ricreazione della finestra principale
    /// (es. scaricamento script KWin della modalità precedente).
    fn prepare_window_recreate(&self, _prefer_normal_window: bool) {}

    /// Applica il comportamento overlay (o finestra normale se `prefer_normal_window` è `true`
    /// o se l'ancoraggio non è supportato) prima della prima `show()`.
    fn configure_top_edge_window(
        &self,
        window: &tauri::WebviewWindow,
        initial_height_px: u16,
    ) -> AppResult<()>;

    /// Configura la finestra all'avvio rispettando la preferenza utente (`prefer_normal_window`).
    fn configure_window(
        &self,
        window: &tauri::WebviewWindow,
        initial_height_px: u16,
        _prefer_normal_window: bool,
    ) -> AppResult<()> {
        self.configure_top_edge_window(window, initial_height_px)
    }

    /// Cambia modalità finestra a runtime (`prefer_normal_window`).
    /// Ritorna `Ok(true)` se applicata immediatamente, `Ok(false)` se richiede il riavvio di `roomie`.
    fn apply_window_mode(
        &self,
        _window: &tauri::WebviewWindow,
        _prefer_normal_window: bool,
        _height_px: u16,
    ) -> AppResult<bool> {
        Ok(false)
    }

    /// Sincronizza la geometria della finestra OS quando cambia l'altezza desiderata del drawer.
    fn sync_window_geometry(&self, window: &tauri::WebviewWindow, height_px: u16) -> AppResult<()>;

    /// Aggiorna la regione interattiva (click-through) della finestra in base allo stato
    /// aperto/collassato del drawer, così quando è nascosto non intercetta i click sottostanti.
    fn set_drawer_input_region(
        &self,
        _window: &tauri::WebviewWindow,
        _is_open: bool,
    ) -> AppResult<()> {
        Ok(())
    }

    /// Abbassa temporaneamente (o ripristina) la priorità di sovrapposizione del drawer
    /// (`keepAbove` / layer-shell) affinché i dialog nativi di sistema compaiano davanti.
    fn set_dialog_overlay_lowered(
        &self,
        _window: &tauri::WebviewWindow,
        _lowered: bool,
    ) -> AppResult<()> {
        Ok(())
    }

    /// Notifica l'overlay quando un'app/gioco fullscreen è attivo, così quando il drawer è
    /// collassato la finestra diventa completamente click-through e cede la priorità z-order.
    fn set_fullscreen_suppressed(
        &self,
        _window: &tauri::WebviewWindow,
        _suppressed: bool,
    ) -> AppResult<()> {
        Ok(())
    }

    /// Espande temporaneamente la finestra OS durante il drag verticale e la ripristina al rilascio.
    /// Ritorna l'altezza massima logica consentita per il drawer (se disponibile).
    fn set_vertical_resize_active(
        &self,
        window: &tauri::WebviewWindow,
        active: bool,
        height_px: u16,
    ) -> AppResult<Option<u16>> {
        if active {
            if let Some(monitor) = resolve_target_monitor(window) {
                let scale = safe_scale_factor(monitor.scale_factor());
                let mon_size = monitor.size();
                let max_h = compute_max_window_height(mon_size.height as f64 / scale);
                let clamped_h = (max_h - 16.0)
                    .max(360.0)
                    .min(f64::from(crate::drawer::MAX_DRAWER_HEIGHT_PX)) as u16;
                let _ = self.sync_window_geometry(window, clamped_h);
                return Ok(Some(clamped_h));
            }
            return Ok(None);
        }
        self.sync_window_geometry(window, height_px)?;
        Ok(None)
    }

    /// Rilascia eventuali risorse OS (es. script KWin temporanei) allo shutdown.
    fn cleanup(&self) {}

    /// Ritorna `true` se è rilevata un'applicazione o un gioco a schermo intero.
    fn is_fullscreen_active(&self) -> bool;

    /// Mostra la finestra del drawer (senza rubare focus se non richiesto).
    fn show_drawer(&self, window: &tauri::WebviewWindow) -> AppResult<()> {
        window
            .show()
            .map_err(|e| crate::error::AppError::Platform(e.to_string()))
    }

    /// Nasconde / collassa il drawer.
    fn hide_drawer(&self, window: &tauri::WebviewWindow) -> AppResult<()> {
        window
            .hide()
            .map_err(|e| crate::error::AppError::Platform(e.to_string()))
    }

    /// Porta in primo piano la finestra principale (unminimize, show se nascosta, focus OS).
    fn focus_window(
        &self,
        window: &tauri::WebviewWindow,
        activation_token: Option<&str>,
    ) -> AppResult<()> {
        let _ = activation_token;
        let _ = window.unminimize();
        if self.is_normal_window() || !window.is_visible().unwrap_or(false) {
            let _ = self.show_drawer(window);
        }
        window
            .set_focus()
            .map_err(|e| crate::error::AppError::Platform(e.to_string()))
    }
}

/// Callback invocato quando una seconda istanza richiede di attivare quella già in esecuzione.
pub type SingleInstanceCallback = std::sync::Arc<dyn Fn(Option<String>) + Send + Sync>;

/// Guard RAII dell'istanza primaria di `roomie`.
pub trait SingleInstanceGuard: Send + Sync {
    /// Registra l'handler chiamato quando arriva una richiesta di attivazione da un'altra istanza.
    fn set_activation_handler(&self, handler: SingleInstanceCallback);
    /// Rilascia esplicitamente listener IPC e lock OS allo shutdown.
    fn shutdown(&self);
}

/// Esito del tentativo di acquisizione del lock single-instance.
pub enum SingleInstanceAcquisition {
    Primary(Box<dyn SingleInstanceGuard>),
    Secondary,
}

pub(crate) struct NoopSingleInstanceGuard;

impl SingleInstanceGuard for NoopSingleInstanceGuard {
    fn set_activation_handler(&self, _handler: SingleInstanceCallback) {}

    fn shutdown(&self) {}
}

struct SingleInstanceDispatchState {
    handler: Option<SingleInstanceCallback>,
    pending: Option<Option<String>>,
}

pub(crate) struct SingleInstanceDispatcher {
    state: std::sync::Mutex<SingleInstanceDispatchState>,
}

impl SingleInstanceDispatcher {
    #[cfg_attr(not(any(target_os = "linux", target_os = "windows")), allow(dead_code))]
    pub(crate) fn new() -> Self {
        Self {
            state: std::sync::Mutex::new(SingleInstanceDispatchState {
                handler: None,
                pending: None,
            }),
        }
    }

    #[cfg_attr(not(any(target_os = "linux", target_os = "windows")), allow(dead_code))]
    pub(crate) fn dispatch(&self, token: Option<String>) {
        let handler = match self.state.lock() {
            Ok(mut guard) => {
                if let Some(ref cb) = guard.handler {
                    Some(std::sync::Arc::clone(cb))
                } else {
                    guard.pending = Some(token);
                    return;
                }
            }
            Err(_) => return,
        };
        if let Some(cb) = handler {
            cb(token);
        }
    }

    #[cfg_attr(not(any(target_os = "linux", target_os = "windows")), allow(dead_code))]
    pub(crate) fn set_handler(&self, handler: SingleInstanceCallback) {
        let pending = match self.state.lock() {
            Ok(mut guard) => {
                guard.handler = Some(std::sync::Arc::clone(&handler));
                guard.pending.take()
            }
            Err(_) => return,
        };
        if let Some(token) = pending {
            handler(token);
        }
    }
}

#[allow(dead_code)]
pub(crate) const SINGLE_INSTANCE_ACTIVATE_CMD: &str = "ACTIVATE";

#[allow(dead_code)]
pub(crate) fn sanitize_activation_token(raw: Option<&str>) -> Option<String> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() || trimmed.len() > 256 {
        return None;
    }
    if trimmed.bytes().any(|b| !(0x21..=0x7E).contains(&b)) {
        return None;
    }
    Some(trimmed.to_string())
}

#[allow(dead_code)]
pub(crate) fn format_single_instance_activate_command(token: Option<&str>) -> String {
    match sanitize_activation_token(token) {
        Some(sanitized) => format!("{SINGLE_INSTANCE_ACTIVATE_CMD} {sanitized}\n"),
        None => format!("{SINGLE_INSTANCE_ACTIVATE_CMD}\n"),
    }
}

#[allow(dead_code)]
pub(crate) fn parse_single_instance_command(raw: &str) -> Option<Option<String>> {
    let first_line = raw.lines().next()?.trim();
    if first_line == SINGLE_INSTANCE_ACTIVATE_CMD {
        return Some(None);
    }
    if let Some(rest) = first_line.strip_prefix("ACTIVATE ") {
        return Some(sanitize_activation_token(Some(rest)));
    }
    None
}

/// Acquisisce il lock single-instance OS. Se un'istanza primaria è già attiva e
/// `activate_existing` è `true`, le invia una richiesta di attivazione/focus prima di
/// restituire `SingleInstanceAcquisition::Secondary`.
pub fn acquire_single_instance(activate_existing: bool) -> SingleInstanceAcquisition {
    #[cfg(target_os = "linux")]
    {
        linux::acquire_single_instance(activate_existing)
    }
    #[cfg(target_os = "windows")]
    {
        windows::acquire_single_instance(activate_existing)
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        let _ = activate_existing;
        SingleInstanceAcquisition::Primary(Box::new(NoopSingleInstanceGuard))
    }
}

/// Lettura opt-in della clipboard (mai invocata automaticamente all'apertura).
pub trait ClipboardBackend: Send + Sync {
    fn read_text(&self) -> AppResult<String>;
    fn write_text(&self, text: &str) -> AppResult<()>;
}

/// Lettura opt-in del titolo della finestra attiva.
pub trait ActiveWindowBackend: Send + Sync {
    fn active_window_title(&self) -> AppResult<String>;
}

/// Cattura screenshot (regione o schermo intero, es. `spectacle`/`grim` su Linux, .NET su Windows).
pub trait ScreenshotBackend: Send + Sync {
    /// Restituisce l'immagine PNG codificata in base64 di una regione selezionata.
    fn capture_region_png_base64(&self) -> AppResult<String>;
    /// Restituisce l'immagine PNG codificata in base64 dello schermo intero.
    fn capture_screen_png_base64(&self) -> AppResult<String>;
}

/// Callback opzionale invocato quando l'utente clicca sull'azione di una notifica OS.
pub type NotificationClickCallback = std::sync::Arc<dyn Fn(String) + Send + Sync>;

/// Notifiche native OS (inviate solo se drawer collassato o non focalizzato).
pub trait NotificationBackend: Send + Sync {
    fn notify(&self, title: &str, body: &str, session_id: Option<&str>) -> AppResult<()>;

    fn notify_with_action(
        &self,
        title: &str,
        body: &str,
        session_id: Option<&str>,
        on_click: Option<NotificationClickCallback>,
    ) -> AppResult<()> {
        let _ = on_click;
        self.notify(title, body, session_id)
    }
}

/// Accesso al keyring OS (`roomie`). Nessun segreto viene mai salvato in chiaro.
pub trait KeyringBackend: Send + Sync {
    fn get_secret(&self, account: &str) -> AppResult<Option<String>>;
    fn set_secret(&self, account: &str, secret: &str) -> AppResult<()>;
    fn delete_secret(&self, account: &str) -> AppResult<()>;
    fn has_secret(&self, account: &str) -> AppResult<bool> {
        Ok(self.get_secret(account)?.is_some())
    }
}

/// Avvio di terminale o IDE esterno per handoff pulito post-`session/close`.
pub trait TerminalLauncher: Send + Sync {
    fn open_terminal_with_command(
        &self,
        terminal_cmd: Option<&str>,
        cwd: &Path,
        command: &str,
    ) -> AppResult<()>;

    fn open_ide_at_path(
        &self,
        ide_cmd: Option<&str>,
        cwd: &Path,
        file: Option<&Path>,
        line: Option<u32>,
    ) -> AppResult<()>;
}

/// Avvio automatico al login (silenzioso, drawer collassato).
pub trait AutostartBackend: Send + Sync {
    fn is_enabled(&self) -> AppResult<bool>;
    fn set_enabled(&self, enabled: bool) -> AppResult<()>;
}

/// Registrazione di una scorciatoia globale di sistema per aprire/chiudere il drawer.
pub trait GlobalHotkeyBackend: Send + Sync {
    fn register_hotkey(
        &self,
        spec: &str,
        on_trigger: std::sync::Arc<dyn Fn() + Send + Sync>,
    ) -> AppResult<String>;
    fn unregister(&self);
}

/// Cattura audio push-to-talk (restituisce byte WAV PCM 16 kHz mono s16le).
pub trait AudioRecorderBackend: Send + Sync {
    fn start_recording(&self) -> AppResult<()>;
    fn stop_recording(&self) -> AppResult<Vec<u8>>;
    fn cancel_recording(&self);
}

/// Selettore nativo di directory tramite il file manager/dialog del sistema operativo.
pub trait FolderPickerBackend: Send + Sync {
    fn pick_directory(
        &self,
        initial_dir: Option<&Path>,
        title: Option<&str>,
    ) -> AppResult<Option<PathBuf>>;
}

/// Bundle factory per tutti i servizi OS astratti.
pub fn current_overlay() -> Box<dyn PlatformOverlay> {
    #[cfg(target_os = "linux")]
    {
        Box::new(linux::LinuxOverlay::default())
    }
    #[cfg(target_os = "windows")]
    {
        Box::new(windows::WindowsOverlay::default())
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        Box::new(UnsupportedPlatform)
    }
}

pub fn current_clipboard() -> Box<dyn ClipboardBackend> {
    #[cfg(target_os = "linux")]
    {
        Box::new(linux::LinuxClipboard)
    }
    #[cfg(target_os = "windows")]
    {
        Box::new(windows::WindowsClipboard)
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        Box::new(UnsupportedPlatform)
    }
}

pub fn current_active_window() -> Box<dyn ActiveWindowBackend> {
    #[cfg(target_os = "linux")]
    {
        Box::new(linux::LinuxActiveWindow)
    }
    #[cfg(target_os = "windows")]
    {
        Box::new(windows::WindowsActiveWindow)
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        Box::new(UnsupportedPlatform)
    }
}

pub fn current_notifications() -> Box<dyn NotificationBackend> {
    #[cfg(target_os = "linux")]
    {
        Box::new(linux::LinuxNotifications)
    }
    #[cfg(target_os = "windows")]
    {
        Box::new(windows::WindowsNotifications)
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        Box::new(UnsupportedPlatform)
    }
}

pub fn current_keyring() -> Box<dyn KeyringBackend> {
    #[cfg(target_os = "linux")]
    {
        Box::new(linux::LinuxKeyring)
    }
    #[cfg(target_os = "windows")]
    {
        Box::new(windows::WindowsKeyring)
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        Box::new(UnsupportedPlatform)
    }
}

pub fn current_screenshot() -> Box<dyn ScreenshotBackend> {
    #[cfg(target_os = "linux")]
    {
        Box::new(linux::LinuxScreenshot)
    }
    #[cfg(target_os = "windows")]
    {
        Box::new(windows::WindowsScreenshot)
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        Box::new(UnsupportedPlatform)
    }
}

pub fn current_launcher() -> Box<dyn TerminalLauncher> {
    #[cfg(target_os = "linux")]
    {
        Box::new(linux::LinuxLauncher)
    }
    #[cfg(target_os = "windows")]
    {
        Box::new(windows::WindowsLauncher)
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        Box::new(UnsupportedPlatform)
    }
}

pub fn current_folder_picker() -> Box<dyn FolderPickerBackend> {
    #[cfg(target_os = "linux")]
    {
        Box::new(linux::LinuxFolderPicker)
    }
    #[cfg(target_os = "windows")]
    {
        Box::new(windows::WindowsFolderPicker)
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        Box::new(UnsupportedPlatform)
    }
}

pub fn current_autostart() -> Box<dyn AutostartBackend> {
    #[cfg(target_os = "linux")]
    {
        Box::new(linux::LinuxAutostart)
    }
    #[cfg(target_os = "windows")]
    {
        Box::new(windows::WindowsAutostart)
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        Box::new(UnsupportedPlatform)
    }
}

pub fn current_global_hotkey() -> Box<dyn GlobalHotkeyBackend> {
    #[cfg(target_os = "linux")]
    {
        Box::new(linux::LinuxGlobalHotkey::default())
    }
    #[cfg(target_os = "windows")]
    {
        Box::new(windows::WindowsGlobalHotkey::default())
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        Box::new(UnsupportedPlatform)
    }
}

pub fn current_audio_recorder() -> Box<dyn AudioRecorderBackend> {
    #[cfg(target_os = "linux")]
    {
        Box::new(linux::LinuxAudioRecorder::default())
    }
    #[cfg(target_os = "windows")]
    {
        Box::new(windows::WindowsAudioRecorder::default())
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        Box::new(UnsupportedPlatform)
    }
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
struct UnsupportedPlatform;

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
impl PlatformOverlay for UnsupportedPlatform {
    fn backend(&self) -> OverlayBackend {
        OverlayBackend::Unsupported
    }

    fn configure_top_edge_window(
        &self,
        window: &tauri::WebviewWindow,
        initial_height_px: u16,
    ) -> AppResult<()> {
        let _ = window.set_decorations(true);
        let _ = window.set_resizable(true);
        let _ = window.set_always_on_top(false);
        let _ = window.set_skip_taskbar(false);
        let _ = window.set_visible_on_all_workspaces(false);
        let _ = window.set_shadow(true);
        if let Some(monitor) = resolve_target_monitor(window) {
            let scale = safe_scale_factor(monitor.scale_factor());
            let mon_size = monitor.size();
            let (w, h) = compute_normal_window_size(
                mon_size.width as f64 / scale,
                mon_size.height as f64 / scale,
                initial_height_px,
            );
            let _ = window.set_size(tauri::Size::Logical(tauri::LogicalSize::new(w, h)));
        }
        let _ = window.center();
        window
            .show()
            .map_err(|e| crate::error::AppError::Platform(e.to_string()))
    }

    fn sync_window_geometry(
        &self,
        _window: &tauri::WebviewWindow,
        _height_px: u16,
    ) -> AppResult<()> {
        Ok(())
    }

    fn is_fullscreen_active(&self) -> bool {
        false
    }
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
impl ClipboardBackend for UnsupportedPlatform {
    fn read_text(&self) -> AppResult<String> {
        Err(crate::error::AppError::Platform(
            "clipboard non supportata su questa piattaforma".into(),
        ))
    }

    fn write_text(&self, _text: &str) -> AppResult<()> {
        Err(crate::error::AppError::Platform(
            "clipboard non supportata su questa piattaforma".into(),
        ))
    }
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
impl ActiveWindowBackend for UnsupportedPlatform {
    fn active_window_title(&self) -> AppResult<String> {
        Err(crate::error::AppError::Platform(
            "rilevamento finestra attiva non supportato".into(),
        ))
    }
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
impl NotificationBackend for UnsupportedPlatform {
    fn notify(&self, _title: &str, _body: &str, _session_id: Option<&str>) -> AppResult<()> {
        Ok(())
    }
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
impl KeyringBackend for UnsupportedPlatform {
    fn get_secret(&self, _account: &str) -> AppResult<Option<String>> {
        Err(crate::error::AppError::Keyring(
            "keyring OS non supportato su questa piattaforma".into(),
        ))
    }

    fn set_secret(&self, _account: &str, _secret: &str) -> AppResult<()> {
        Err(crate::error::AppError::Keyring(
            "keyring OS non supportato su questa piattaforma".into(),
        ))
    }

    fn delete_secret(&self, _account: &str) -> AppResult<()> {
        Err(crate::error::AppError::Keyring(
            "keyring OS non supportato su questa piattaforma".into(),
        ))
    }
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
impl ScreenshotBackend for UnsupportedPlatform {
    fn capture_region_png_base64(&self) -> AppResult<String> {
        Err(crate::error::AppError::Platform(
            "cattura screenshot non supportata su questa piattaforma".into(),
        ))
    }

    fn capture_screen_png_base64(&self) -> AppResult<String> {
        Err(crate::error::AppError::Platform(
            "cattura screenshot non supportata su questa piattaforma".into(),
        ))
    }
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
impl TerminalLauncher for UnsupportedPlatform {
    fn open_terminal_with_command(
        &self,
        _terminal_cmd: Option<&str>,
        _cwd: &Path,
        _command: &str,
    ) -> AppResult<()> {
        Err(crate::error::AppError::Handoff(
            "launcher terminale non supportato su questa piattaforma".into(),
        ))
    }

    fn open_ide_at_path(
        &self,
        _ide_cmd: Option<&str>,
        _cwd: &Path,
        _file: Option<&Path>,
        _line: Option<u32>,
    ) -> AppResult<()> {
        Err(crate::error::AppError::Handoff(
            "launcher IDE non supportato su questa piattaforma".into(),
        ))
    }
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
impl AutostartBackend for UnsupportedPlatform {
    fn is_enabled(&self) -> AppResult<bool> {
        Ok(false)
    }

    fn set_enabled(&self, _enabled: bool) -> AppResult<()> {
        Err(crate::error::AppError::Platform(
            "autostart non supportato su questa piattaforma".into(),
        ))
    }
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
impl GlobalHotkeyBackend for UnsupportedPlatform {
    fn register_hotkey(
        &self,
        _spec: &str,
        _on_trigger: std::sync::Arc<dyn Fn() + Send + Sync>,
    ) -> AppResult<String> {
        Err(crate::error::AppError::Platform(
            "hotkey globale non supportata su questa piattaforma".into(),
        ))
    }

    fn unregister(&self) {}
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
impl AudioRecorderBackend for UnsupportedPlatform {
    fn start_recording(&self) -> AppResult<()> {
        Err(crate::error::AppError::Stt(
            "registrazione audio non supportata su questa piattaforma".into(),
        ))
    }

    fn stop_recording(&self) -> AppResult<Vec<u8>> {
        Err(crate::error::AppError::Stt(
            "registrazione audio non supportata su questa piattaforma".into(),
        ))
    }

    fn cancel_recording(&self) {}
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
impl FolderPickerBackend for UnsupportedPlatform {
    fn pick_directory(
        &self,
        _initial_dir: Option<&Path>,
        _title: Option<&str>,
    ) -> AppResult<Option<PathBuf>> {
        Err(crate::error::AppError::Platform(
            "selettore cartelle non supportato su questa piattaforma".into(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compute_top_drawer_size_uses_70_percent_and_clamps() {
        assert_eq!(compute_top_drawer_size(1920.0, 1080.0, 540), (1344.0, 600.0));
        assert_eq!(compute_top_drawer_size(2560.0, 1440.0, 540), (1792.0, 600.0));
        assert_eq!(compute_top_drawer_size(1024.0, 768.0, 540), (717.0, 600.0));
        assert_eq!(compute_top_drawer_size(800.0, 600.0, 540), (640.0, 576.0));
        assert_eq!(compute_top_drawer_size(1920.0, 1080.0, 1400), (1344.0, 1056.0));
    }

    #[test]
    fn compute_normal_window_size_clamps_to_monitor() {
        assert_eq!(compute_normal_window_size(1920.0, 1080.0, 540), (1040.0, 640.0));
        assert_eq!(compute_normal_window_size(1024.0, 768.0, 540), (944.0, 640.0));
        assert_eq!(compute_normal_window_size(800.0, 600.0, 540), (720.0, 504.0));
        assert_eq!(compute_normal_window_size(1920.0, 1080.0, 1400), (1040.0, 984.0));
    }

    #[test]
    fn validate_external_url_allows_only_safe_schemes() {
        assert!(validate_external_url("https://example.com/path?a=1").is_ok());
        assert!(validate_external_url("http://localhost:3000").is_ok());
        assert!(validate_external_url("mailto:user@example.com").is_ok());
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("file:///etc/passwd").is_err());
        assert!(validate_external_url("data:text/html,hi").is_err());
        assert!(validate_external_url("--flag").is_err());
        assert!(validate_external_url("").is_err());
    }

    #[test]
    fn resolve_local_link_path_handles_file_uris_relative_and_fragments() {
        let dir = std::env::temp_dir().join(format!(
            "roomie-link-test-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        let file = dir.join("note sample.md");
        std::fs::write(&file, b"hello").expect("write temp file");

        let canonical = file.canonicalize().expect("canonicalize");

        let file_uri = url::Url::from_file_path(&file).expect("file url");
        let file_uri_with_line = format!("{file_uri}#L10-L20");
        assert_eq!(
            resolve_local_link_path(&file_uri_with_line, None).expect("file uri resolves"),
            canonical
        );
        assert_eq!(
            resolve_local_link_path("note%20sample.md#L3", Some(&dir)).expect("relative resolves"),
            canonical
        );
        assert_eq!(
            resolve_local_link_path(&format!("{}#L1", file.display()), None)
                .expect("abs path resolves"),
            canonical
        );

        assert!(resolve_local_link_path("https://example.com", Some(&dir)).is_err());
        assert!(resolve_local_link_path("javascript:alert(1)", Some(&dir)).is_err());
        assert!(resolve_local_link_path("note sample.md", None).is_err());
        assert!(resolve_local_link_path("missing.md", Some(&dir)).is_err());
        assert!(resolve_local_link_path("", Some(&dir)).is_err());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn compute_collapsed_handle_rect_scales_and_clamps() {
        assert_eq!(compute_collapsed_handle_rect(1344, 1.0), (560, 0, 224, 14));
        assert_eq!(compute_collapsed_handle_rect(1500, 1.5), (582, 0, 336, 21));
        assert_eq!(compute_collapsed_handle_rect(120, 1.0), (0, 0, 120, 14));
    }

    #[test]
    fn quns_fullscreen_state_matches_expected_values() {
        assert!(!is_quns_fullscreen_state(1)); // QUNS_NOT_PRESENT
        assert!(is_quns_fullscreen_state(2)); // QUNS_BUSY
        assert!(is_quns_fullscreen_state(3)); // QUNS_RUNNING_D3D_FULL_SCREEN
        assert!(is_quns_fullscreen_state(4)); // QUNS_PRESENTATION_MODE
        assert!(!is_quns_fullscreen_state(5)); // QUNS_ACCEPTS_NOTIFICATIONS
        assert!(!is_quns_fullscreen_state(6)); // QUNS_QUIET_TIME
        assert!(!is_quns_fullscreen_state(7)); // QUNS_APP
    }

    #[test]
    fn rect_covering_monitor_handles_exact_offsets_and_bounds() {
        assert!(is_rect_covering_monitor((0, 0, 1920, 1080), (0, 0, 1920, 1080)));
        assert!(is_rect_covering_monitor(
            (-1920, 0, 0, 1080),
            (-1920, 0, 0, 1080)
        ));
        assert!(!is_rect_covering_monitor(
            (10, 0, 1920, 1080),
            (0, 0, 1920, 1080)
        ));
        assert!(!is_rect_covering_monitor((0, 0, 1920, 1080), (0, 0, 0, 0)));
    }

    #[test]
    fn parse_hotkey_spec_and_mappings() {
        let hk = parse_hotkey_spec("Ctrl+Alt+Space").expect("valid hotkey");
        assert!(hk.ctrl && hk.alt && !hk.shift && !hk.super_key);
        assert_eq!(hk.key, "Space");
        assert_eq!(format_xdg_shortcut_trigger(&hk), "CTRL+ALT+space");
        assert_eq!(x11_keysym_name(&hk.key), "space");
        assert_eq!(win32_virtual_key(&hk.key), Some(0x20));

        let super_hk = parse_hotkey_spec("meta + shift + r").expect("valid super hotkey");
        assert_eq!(format_xdg_shortcut_trigger(&super_hk), "SHIFT+LOGO+r");
        assert_eq!(win32_virtual_key(&super_hk.key), Some(u32::from(b'R')));

        let fn_hk = parse_hotkey_spec("Alt+F12").expect("valid F12 hotkey");
        assert_eq!(format_xdg_shortcut_trigger(&fn_hk), "ALT+F12");
        assert_eq!(win32_virtual_key(&fn_hk.key), Some(0x7B));

        assert!(parse_hotkey_spec("").is_err());
        assert!(parse_hotkey_spec("Space").is_err());
        assert!(parse_hotkey_spec("Ctrl+Alt").is_err());
        assert!(parse_hotkey_spec("Ctrl+F13").is_err());
        assert!(parse_hotkey_spec("Ctrl+A+B").is_err());
    }

    #[test]
    fn powershell_escaping_and_encoded_command() {
        let escaped = escape_powershell_single_quoted("a'b\u{2018}c\u{2019}d\u{201A}e\u{201B}f");
        assert_eq!(
            escaped,
            "a''b\u{2018}\u{2018}c\u{2019}\u{2019}d\u{201A}\u{201A}e\u{201B}\u{201B}f"
        );
        // "hi" in UTF-16LE is [0x68, 0x00, 0x69, 0x00] -> "aABpAA=="
        assert_eq!(encode_powershell_utf16le_base64("hi"), "aABpAA==");
    }

    #[test]
    fn resolve_local_link_blocks_unc_remote_host_and_encoded_control_chars() {
        assert!(resolve_local_link_path(r"\\attacker.example\share\file.txt", None).is_err());
        assert!(resolve_local_link_path("//attacker.example/share/file.txt", None).is_err());
        assert!(resolve_local_link_path("file://attacker.example/share/file.txt", None).is_err());
        assert!(resolve_local_link_path("/tmp/bad%00name.txt", None).is_err());
        assert!(is_blocked_executable_path(Path::new("/tmp/payload.exe")));
        assert!(is_blocked_executable_path(Path::new("/tmp/run.desktop")));
        assert!(is_blocked_executable_path(Path::new("/tmp/script.ps1")));
        assert!(!is_blocked_executable_path(Path::new("/tmp/notes.md")));
        assert_eq!(
            strip_verbatim_local_drive_prefix(r"\\?\C:\Users\test\note.md"),
            Some(r"C:\Users\test\note.md")
        );
        assert_eq!(
            strip_verbatim_local_drive_prefix(r"\\?\UNC\attacker.example\share\file.txt"),
            None
        );
        assert_eq!(
            strip_verbatim_local_drive_prefix(r"\\?\GLOBALROOT\Device\Harddisk0"),
            None
        );
        assert_eq!(strip_verbatim_local_drive_prefix(r"\\.\pipe\test"), None);
        assert_eq!(
            strip_verbatim_local_drive_prefix(r"\\attacker.example\share\file.txt"),
            None
        );
    }

    #[test]
    fn single_instance_token_sanitization_and_wire_protocol() {
        assert_eq!(
            sanitize_activation_token(Some("  tok-123_abc:XYZ  ")),
            Some("tok-123_abc:XYZ".to_string())
        );
        assert_eq!(sanitize_activation_token(None), None);
        assert_eq!(sanitize_activation_token(Some("")), None);
        assert_eq!(sanitize_activation_token(Some("   ")), None);
        assert_eq!(sanitize_activation_token(Some("tok\nACTIVATE")), None);
        assert_eq!(sanitize_activation_token(Some("tok with space")), None);
        assert_eq!(sanitize_activation_token(Some("tok\x00evil")), None);
        assert_eq!(sanitize_activation_token(Some(&"a".repeat(257))), None);
        assert_eq!(
            sanitize_activation_token(Some(&"a".repeat(256))),
            Some("a".repeat(256))
        );

        assert_eq!(
            format_single_instance_activate_command(None),
            "ACTIVATE\n"
        );
        assert_eq!(
            format_single_instance_activate_command(Some("token-42")),
            "ACTIVATE token-42\n"
        );
        assert_eq!(
            format_single_instance_activate_command(Some("bad\ntoken")),
            "ACTIVATE\n"
        );

        assert_eq!(parse_single_instance_command("ACTIVATE\n"), Some(None));
        assert_eq!(
            parse_single_instance_command("ACTIVATE token-42\n"),
            Some(Some("token-42".to_string()))
        );
        assert_eq!(parse_single_instance_command("ACTIVATE bad token\n"), Some(None));
        assert_eq!(parse_single_instance_command("OTHER\n"), None);
        assert_eq!(parse_single_instance_command(""), None);
    }

    #[test]
    fn single_instance_dispatcher_buffers_and_dispatches() {
        use std::sync::{Arc, Mutex};

        let dispatcher = SingleInstanceDispatcher::new();
        dispatcher.dispatch(Some("early-token".to_string()));

        let seen = Arc::new(Mutex::new(Vec::<Option<String>>::new()));
        let seen_cb = Arc::clone(&seen);
        dispatcher.set_handler(Arc::new(move |tok| {
            seen_cb.lock().expect("lock seen").push(tok);
        }));

        assert_eq!(
            *seen.lock().expect("lock seen"),
            vec![Some("early-token".to_string())]
        );

        dispatcher.dispatch(Some("live-token".to_string()));
        dispatcher.dispatch(None);
        assert_eq!(
            *seen.lock().expect("lock seen"),
            vec![
                Some("early-token".to_string()),
                Some("live-token".to_string()),
                None,
            ]
        );
    }
}
