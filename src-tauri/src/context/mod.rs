//! Gestione contesto di lavoro (`cwd`), indexer `@path`, strict opt-in e filtro anti-segreti.
//!
//! Invariante di privacy:
//! Nessun contenuto di clipboard, titolo finestra attiva o path viene mai letto o inviato
//! automaticamente all'apertura del drawer. Solo su azione esplicita dell'utente.

use std::fs;
use std::path::{Path, PathBuf};

use base64::Engine as _;
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

const DEFAULT_MAX_DEPTH: usize = 5;
const DEFAULT_MAX_RESULTS: usize = 40;
const MAX_IMAGE_FILE_BYTES: u64 = 15 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageFileData {
    pub name: String,
    pub mime_type: String,
    pub size_bytes: u64,
    pub data_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PathMatch {
    pub relative_path: String,
    pub absolute_path: String,
    pub file_uri: String,
    pub is_dir: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SecretFinding {
    pub rule: String,
    pub preview: String,
    pub start: usize,
    pub end: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitCwdStatus {
    pub branch: String,
    pub dirty: bool,
}

/// Ispeziona in sola lettura il branch Git corrente e lo stato dirty della `cwd`.
/// Restituisce `None` se `git` non è disponibile o la directory non è un repository Git.
pub fn inspect_git_status(cwd: &Path) -> Option<GitCwdStatus> {
    if !cwd.exists() || !cwd.is_dir() {
        return None;
    }
    let mut branch_cmd = std::process::Command::new("git");
    crate::platform::hide_console_window(&mut branch_cmd);
    let branch_out = branch_cmd
        .arg("-C")
        .arg(cwd)
        .args(["rev-parse", "--abbrev-ref", "HEAD"])
        .output()
        .ok()?;
    if !branch_out.status.success() {
        return None;
    }
    let mut branch = String::from_utf8_lossy(&branch_out.stdout)
        .trim()
        .to_string();
    if branch.is_empty() {
        return None;
    }
    if branch == "HEAD" {
        let mut sha_cmd = std::process::Command::new("git");
        crate::platform::hide_console_window(&mut sha_cmd);
        if let Ok(sha_out) = sha_cmd
            .arg("-C")
            .arg(cwd)
            .args(["rev-parse", "--short", "HEAD"])
            .output()
        {
            if sha_out.status.success() {
                let sha = String::from_utf8_lossy(&sha_out.stdout).trim().to_string();
                if !sha.is_empty() {
                    branch = format!("@{sha}");
                }
            }
        }
    }

    let mut status_cmd = std::process::Command::new("git");
    crate::platform::hide_console_window(&mut status_cmd);
    let dirty = status_cmd
        .arg("-C")
        .arg(cwd)
        .args(["status", "--porcelain", "--untracked-files=normal"])
        .output()
        .ok()
        .is_some_and(|out| out.status.success() && !String::from_utf8_lossy(&out.stdout).trim().is_empty());

    Some(GitCwdStatus { branch, dirty })
}

/// Nome della directory radice sotto `std::env::temp_dir()` usata per le chat temporanee.
pub const TEMP_CHAT_ROOT_DIR_NAME: &str = "roomie-temp";
/// Nome del file JSON separato che conserva la cronologia delle chat temporanee finché la loro cartella esiste in `tmp`.
pub const TEMP_HISTORY_FILE_NAME: &str = "history.json";
const TEMP_CHAT_DIR_PREFIX: &str = "chat-";

/// Restituisce la directory radice per le working directory delle chat temporanee (privata per utente).
pub fn temp_chats_root_dir() -> PathBuf {
    crate::platform::resolve_private_temp_root(TEMP_CHAT_ROOT_DIR_NAME)
}

/// Restituisce il percorso del file separato di cronologia delle chat temporanee (`<temp>/roomie-temp/history.json`).
pub fn temp_history_file_path() -> PathBuf {
    temp_chats_root_dir().join(TEMP_HISTORY_FILE_NAME)
}

/// Verifica se `path` è una directory temporanea gestita esistente (non symlink) sotto `<temp>/roomie-temp/chat-*`.
pub fn is_valid_existing_temp_chat_dir(path: &Path) -> bool {
    if !path.is_absolute() {
        return false;
    }
    let Ok(meta) = fs::symlink_metadata(path) else {
        return false;
    };
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return false;
    }
    let (Ok(root), Ok(target)) = (temp_chats_root_dir().canonicalize(), path.canonicalize()) else {
        return false;
    };
    let valid_parent = target.parent() == Some(root.as_path());
    let valid_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| n.starts_with(TEMP_CHAT_DIR_PREFIX));
    valid_parent && valid_name
}

/// Filtra un elenco di percorsi mantenendo solo le cartelle temporanee gestite ancora esistenti in `tmp`.
pub fn filter_existing_temp_chat_dirs(paths: &[String]) -> Vec<String> {
    paths
        .iter()
        .filter(|raw| is_valid_existing_temp_chat_dir(Path::new(raw)))
        .cloned()
        .collect()
}

/// Crea una nuova directory temporanea dedicata sotto la radice privata `roomie-temp`.
pub fn create_temp_chat_dir() -> AppResult<PathBuf> {
    let root = temp_chats_root_dir();
    if fs::symlink_metadata(&root).is_err() {
        fs::create_dir_all(&root)?;
        crate::platform::restrict_private_dir_permissions(&root);
    } else if !crate::platform::is_safe_private_dir(&root) {
        return Err(AppError::Validation(format!(
            "la directory temporanea '{}' non è sicura (symlink o permessi/proprietario non validi)",
            root.display()
        )));
    }

    for _ in 0..8 {
        let short_id = &uuid::Uuid::new_v4().simple().to_string()[..8];
        let dir = root.join(format!("{TEMP_CHAT_DIR_PREFIX}{short_id}"));
        match fs::create_dir(&dir) {
            Ok(()) => {
                crate::platform::restrict_private_dir_permissions(&dir);
                return validate_absolute_cwd(&dir);
            }
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(err.into()),
        }
    }

    Err(AppError::Context(
        "impossibile creare una cartella temporanea univoca per la chat".into(),
    ))
}

/// Rimuove in sicurezza una directory gestita di chat temporanea sotto `<temp>/roomie-temp/chat-*`.
/// Rifiuta symlink, directory non valide o percorsi esterni alla radice `roomie-temp`.
pub fn cleanup_temp_chat_dir(path: &Path) -> AppResult<()> {
    if !path.is_absolute() {
        return Err(AppError::Validation(
            "la cartella temporanea deve essere un percorso assoluto".into(),
        ));
    }

    let meta = match fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(err) => return Err(err.into()),
    };

    if meta.file_type().is_symlink() {
        return Err(AppError::Validation(
            "rifiutata rimozione di un symlink come cartella temporanea".into(),
        ));
    }
    if !meta.is_dir() {
        return Err(AppError::Validation(format!(
            "'{}' non è una directory temporanea",
            path.display()
        )));
    }

    let root = match temp_chats_root_dir().canonicalize() {
        Ok(r) => r,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            return Err(AppError::Validation(
                "la cartella indicata non appartiene a roomie-temp".into(),
            ));
        }
        Err(err) => return Err(err.into()),
    };
    let target = path.canonicalize()?;
    let valid_parent = target.parent() == Some(root.as_path());
    let valid_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| n.starts_with(TEMP_CHAT_DIR_PREFIX));
    if !valid_parent || !valid_name {
        return Err(AppError::Validation(format!(
            "percorso fuori dal perimetro consentito delle chat temporanee: '{}'",
            path.display()
        )));
    }

    fs::remove_dir_all(&target)?;
    Ok(())
}

/// Restituisce la directory home di default (`$HOME` su Linux, `%USERPROFILE%` su Windows).
pub fn default_cwd() -> AppResult<PathBuf> {
    let var_name = crate::platform::home_env_var();

    let raw = std::env::var_os(var_name)
        .ok_or_else(|| AppError::Context(format!("variabile ambiente {var_name} non impostata")))?;
    validate_absolute_cwd(Path::new(&raw))
}

/// Verifica che `cwd` esista, sia una directory e sia un percorso assoluto.
pub fn validate_absolute_cwd(path: &Path) -> AppResult<PathBuf> {
    if !path.is_absolute() {
        return Err(AppError::Validation(
            "la working directory (cwd) deve essere un percorso assoluto".into(),
        ));
    }
    if !path.exists() {
        return Err(AppError::NotFound(format!(
            "la directory '{}' non esiste",
            path.display()
        )));
    }
    if !path.is_dir() {
        return Err(AppError::Validation(format!(
            "'{}' non è una directory",
            path.display()
        )));
    }
    Ok(path.canonicalize().unwrap_or_else(|_| path.to_path_buf()))
}

fn to_path_match(root: &Path, path: &Path, is_dir: bool) -> Option<PathMatch> {
    let rel = path.strip_prefix(root).ok()?;
    let rel_str = rel.to_string_lossy().replace('\\', "/");
    let file_uri = url::Url::from_file_path(path)
        .map(|u| u.to_string())
        .unwrap_or_else(|()| format!("file://{}", path.display()));
    Some(PathMatch {
        relative_path: rel_str,
        absolute_path: path.to_string_lossy().into_owned(),
        file_uri,
        is_dir,
    })
}

/// Risolve un file (percorso assoluto o nome/percorso relativo) se presente dentro `cwd`.
///
/// - Se `name_or_path` è assoluto, verifica che esista, sia un file e ricada dentro `cwd`.
/// - Se è relativo o solo il nome file (es. `<input type="file">`), prova prima il percorso
///   relativo diretto e poi una ricerca univoca per nome (e `size_bytes`, se fornito).
pub fn resolve_file_in_cwd(
    cwd: &Path,
    name_or_path: &str,
    size_bytes: Option<u64>,
) -> AppResult<Option<PathMatch>> {
    let root = validate_absolute_cwd(cwd)?;
    let trimmed = name_or_path.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }

    let candidate = Path::new(trimmed);
    if candidate.is_absolute() {
        if !candidate.is_file() {
            return Ok(None);
        }
        let Ok(canonical) = candidate.canonicalize() else {
            return Ok(None);
        };
        if canonical.starts_with(&root) {
            return Ok(to_path_match(&root, &canonical, false));
        }
        return Ok(None);
    }

    // Prova prima come percorso relativo diretto rispetto a `cwd`.
    let joined = root.join(candidate);
    if joined.is_file() {
        if let Ok(canonical) = joined.canonicalize() {
            if canonical.starts_with(&root) {
                return Ok(to_path_match(&root, &canonical, false));
            }
        }
    }

    // Altrimenti cerca una corrispondenza univoca per nome file (+ dimensione opzionale).
    let target_name = match candidate.file_name().and_then(|n| n.to_str()) {
        Some(name) => name,
        None => return Ok(None),
    };
    let mut matches = Vec::new();
    find_file_by_name(&root, &root, 0, DEFAULT_MAX_DEPTH, target_name, size_bytes, &mut matches);
    if matches.len() == 1 {
        Ok(matches.into_iter().next())
    } else {
        Ok(None)
    }
}

fn find_file_by_name(
    root: &Path,
    dir: &Path,
    depth: usize,
    max_depth: usize,
    target_name: &str,
    size_bytes: Option<u64>,
    out: &mut Vec<PathMatch>,
) {
    if depth > max_depth || out.len() > 1 {
        return;
    }

    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
        if out.len() > 1 {
            break;
        }
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_symlink() {
            continue;
        }
        let path = entry.path();
        let file_name = entry.file_name().to_string_lossy().into_owned();
        if ft.is_dir() {
            if should_skip_dir(&file_name) {
                continue;
            }
            find_file_by_name(root, &path, depth + 1, max_depth, target_name, size_bytes, out);
        } else if ft.is_file() && file_name == target_name {
            let Ok(canonical) = path.canonicalize() else {
                continue;
            };
            if !canonical.starts_with(root) {
                continue;
            }
            let size_ok = match size_bytes {
                Some(expected) => fs::metadata(&canonical)
                    .map(|m| m.len() == expected)
                    .unwrap_or(false),
                None => true,
            };
            if size_ok {
                if let Some(m) = to_path_match(root, &canonical, false) {
                    out.push(m);
                }
            }
        }
    }
}

/// Indexer `@path` leggero con rispetto di `.gitignore`, limiti di profondità/numero e skip delle cartelle rumorose.
pub fn search_paths_in_cwd(cwd: &Path, query: &str, max_results: Option<usize>) -> AppResult<Vec<PathMatch>> {
    let root = validate_absolute_cwd(cwd)?;
    let limit = max_results.unwrap_or(DEFAULT_MAX_RESULTS).min(100);
    let q = query.trim().to_lowercase();
    let mut results = Vec::new();
    let mut rules = Vec::new();

    walk_dir(&root, &root, 0, DEFAULT_MAX_DEPTH, &q, limit, &mut rules, &mut results);
    Ok(results)
}

#[derive(Debug, Clone)]
struct GitIgnoreRule {
    base_rel: String,
    pattern: String,
    negated: bool,
    dir_only: bool,
    anchored: bool,
}

fn load_gitignore_rules(dir: &Path, base_rel: &str, out: &mut Vec<GitIgnoreRule>) {
    use std::io::Read as _;
    const MAX_GITIGNORE_BYTES: u64 = 512 * 1024;
    let path = dir.join(".gitignore");
    let Ok(file) = fs::File::open(path) else {
        return;
    };
    let mut buf = Vec::new();
    if file
        .take(MAX_GITIGNORE_BYTES)
        .read_to_end(&mut buf)
        .is_err()
    {
        return;
    }
    let content = String::from_utf8_lossy(&buf);
    for raw_line in content.lines() {
        let mut line = raw_line.trim_end_matches('\r');
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut negated = false;
        if let Some(rest) = line.strip_prefix('!') {
            negated = true;
            line = rest;
        } else if let Some(rest) = line.strip_prefix('\\') {
            if rest.starts_with('#') || rest.starts_with('!') {
                line = rest;
            }
        }
        if line.is_empty() {
            continue;
        }
        let dir_only = line.ends_with('/');
        if dir_only {
            line = line.trim_end_matches('/');
        }
        if line.is_empty() {
            continue;
        }
        let anchored = line.starts_with('/') || line.contains('/');
        let pattern = line.trim_start_matches('/').to_string();
        if pattern.is_empty() {
            continue;
        }
        out.push(GitIgnoreRule {
            base_rel: base_rel.to_string(),
            pattern,
            negated,
            dir_only,
            anchored,
        });
    }
}

fn is_ignored_by_gitignore(rules: &[GitIgnoreRule], rel_path: &str, is_dir: bool) -> bool {
    let mut ignored = false;
    let rel_norm = rel_path.replace('\\', "/");
    for rule in rules {
        if rule.dir_only && !is_dir {
            continue;
        }
        let candidate = if rule.base_rel.is_empty() {
            rel_norm.as_str()
        } else if let Some(stripped) = rel_norm
            .strip_prefix(&rule.base_rel)
            .and_then(|s| s.strip_prefix('/'))
        {
            stripped
        } else {
            continue;
        };
        let matched = if rule.anchored {
            glob_match(&rule.pattern, candidate)
        } else {
            let file_name = candidate.rsplit('/').next().unwrap_or(candidate);
            glob_match(&rule.pattern, file_name) || glob_match(&rule.pattern, candidate)
        };
        if matched {
            ignored = !rule.negated;
        }
    }
    ignored
}

fn glob_match(pattern: &str, text: &str) -> bool {
    glob_match_bytes(pattern.as_bytes(), text.as_bytes())
}

fn glob_match_bytes(pat: &[u8], txt: &[u8]) -> bool {
    let (mut pi, mut ti) = (0usize, 0usize);
    let mut star_pi: Option<usize> = None;
    let mut star_ti = 0usize;
    let mut star_crosses_slash = false;

    while ti < txt.len() {
        if pi < pat.len() && pat[pi] == b'*' {
            let double = pi + 1 < pat.len() && pat[pi + 1] == b'*';
            if double {
                while pi < pat.len() && pat[pi] == b'*' {
                    pi += 1;
                }
                if pi < pat.len() && pat[pi] == b'/' {
                    // `**/` può combaciare con zero directory.
                    pi += 1;
                }
                star_pi = Some(pi);
                star_ti = ti;
                star_crosses_slash = true;
            } else {
                pi += 1;
                star_pi = Some(pi);
                star_ti = ti;
                star_crosses_slash = false;
            }
        } else if pi < pat.len()
            && (pat[pi] == b'?' && txt[ti] != b'/' || pat[pi] == txt[ti])
        {
            pi += 1;
            ti += 1;
        } else if let Some(sp) = star_pi {
            if !star_crosses_slash && txt[star_ti] == b'/' {
                return false;
            }
            star_ti += 1;
            ti = star_ti;
            pi = sp;
        } else {
            return false;
        }
    }

    while pi < pat.len() && (pat[pi] == b'*' || (pat[pi] == b'/' && pi > 0 && pat[pi - 1] == b'*')) {
        pi += 1;
    }
    pi == pat.len()
}

fn should_skip_dir(name: &str) -> bool {
    matches!(
        name,
        ".git" | "node_modules" | "target" | "dist" | "build" | ".next" | ".venv" | "__pycache__"
    )
}

#[allow(clippy::too_many_arguments)]
fn walk_dir(
    root: &Path,
    dir: &Path,
    depth: usize,
    max_depth: usize,
    query: &str,
    limit: usize,
    rules: &mut Vec<GitIgnoreRule>,
    out: &mut Vec<PathMatch>,
) {
    if depth > max_depth || out.len() >= limit {
        return;
    }

    let base_rel = dir
        .strip_prefix(root)
        .ok()
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default();
    let prev_rules_len = rules.len();
    load_gitignore_rules(dir, &base_rel, rules);

    let Ok(entries) = fs::read_dir(dir) else {
        rules.truncate(prev_rules_len);
        return;
    };

    for entry in entries.flatten() {
        if out.len() >= limit {
            break;
        }
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_symlink() {
            continue;
        }
        let path = entry.path();
        let file_name = entry.file_name().to_string_lossy().into_owned();
        let is_dir = ft.is_dir();

        if is_dir && should_skip_dir(&file_name) {
            continue;
        }

        let Some(m) = to_path_match(root, &path, is_dir) else {
            continue;
        };
        if is_ignored_by_gitignore(rules, &m.relative_path, is_dir) {
            continue;
        }

        if query.is_empty() || m.relative_path.to_lowercase().contains(query) {
            out.push(m);
        }

        if is_dir {
            walk_dir(root, &path, depth + 1, max_depth, query, limit, rules, out);
        }
    }

    rules.truncate(prev_rules_len);
}

/// Legge un file immagine locale assoluto e lo restituisce come data URL base64.
pub fn read_image_file(path: &Path) -> AppResult<ImageFileData> {
    if !path.is_absolute() {
        return Err(AppError::Validation(
            "il percorso del file immagine deve essere assoluto".into(),
        ));
    }
    if !path.exists() {
        return Err(AppError::NotFound(format!(
            "il file '{}' non esiste",
            path.display()
        )));
    }
    if !path.is_file() {
        return Err(AppError::Validation(format!(
            "'{}' non è un file",
            path.display()
        )));
    }
    let canonical = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let ext = canonical
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    let mime_type = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        _ => return Err(AppError::Validation("formato immagine non supportato".into())),
    };
    use std::io::Read as _;
    let file = fs::File::open(&canonical)?;
    let mut bytes = Vec::new();
    file.take(MAX_IMAGE_FILE_BYTES.saturating_add(1))
        .read_to_end(&mut bytes)?;
    let size_bytes = bytes.len() as u64;
    if size_bytes > MAX_IMAGE_FILE_BYTES {
        return Err(AppError::Validation(format!(
            "immagine troppo grande (oltre {} byte)",
            MAX_IMAGE_FILE_BYTES
        )));
    }
    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    let name = canonical
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("image")
        .to_string();
    Ok(ImageFileData {
        name,
        mime_type: mime_type.to_string(),
        size_bytes,
        data_url: format!("data:{mime_type};base64,{encoded}"),
    })
}

fn is_placeholder_secret(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    if value.contains("{env:") || value.contains("[REDACTED]") {
        return true;
    }
    if lower.starts_with("your_")
        || lower.starts_with("your-")
        || lower.starts_with("<")
        || lower.contains("example")
        || lower.contains("changeme")
        || lower.contains("placeholder")
        || lower.contains("replace_me")
        || lower.contains("dummy")
        || lower.contains("test-key")
    {
        return true;
    }
    false
}

fn shannon_entropy(s: &str) -> f64 {
    if s.is_empty() {
        return 0.0;
    }
    let mut counts = std::collections::HashMap::<char, usize>::new();
    let mut total = 0usize;
    for ch in s.chars() {
        *counts.entry(ch).or_insert(0) += 1;
        total += 1;
    }
    let len = total as f64;
    counts.values().fold(0.0, |acc, &c| {
        let p = c as f64 / len;
        acc - p * p.log2()
    })
}

fn make_secret_preview(token: &str) -> String {
    let chars: Vec<char> = token.chars().collect();
    if chars.len() > 8 {
        let head: String = chars[..4].iter().collect();
        let tail: String = chars[chars.len() - 4..].iter().collect();
        format!("{head}…{tail}")
    } else {
        "***".into()
    }
}

fn is_token_delim(c: char) -> bool {
    c.is_whitespace() || matches!(c, '"' | '\'' | ',' | ';' | ')' | ']' | '}')
}

fn is_secret_env_key(key: &str) -> bool {
    let upper = key.trim().to_ascii_uppercase();
    if upper.is_empty() || upper.len() > 64 {
        return false;
    }
    if !upper
        .chars()
        .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
    {
        return false;
    }
    const MARKERS: [&str; 10] = [
        "API_KEY",
        "SECRET",
        "TOKEN",
        "PASSWORD",
        "PASSWD",
        "PRIVATE_KEY",
        "ACCESS_KEY",
        "CLIENT_SECRET",
        "AUTH_KEY",
        "WEBHOOK_SECRET",
    ];
    MARKERS.iter().any(|m| upper.contains(m))
}

fn is_jwt_segment_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')
}

fn merge_overlapping_findings(mut findings: Vec<SecretFinding>) -> Vec<SecretFinding> {
    if findings.len() <= 1 {
        return findings;
    }
    findings.sort_by(|a, b| a.start.cmp(&b.start).then_with(|| b.end.cmp(&a.end)));
    let mut merged: Vec<SecretFinding> = Vec::with_capacity(findings.len());
    for item in findings {
        if let Some(last) = merged.last_mut() {
            if item.start <= last.end {
                if item.end > last.end {
                    last.end = item.end;
                }
                continue;
            }
        }
        merged.push(item);
    }
    merged
}

/// Scansione euristica pre-invio per avvisare l'utente di potenziali segreti nel contesto opt-in.
pub fn scan_secrets(text: &str) -> Vec<SecretFinding> {
    let mut findings = Vec::new();
    let prefixes = [
        ("OpenAI / API key", "sk-"),
        ("Stripe live key", "sk_live_"),
        ("Stripe restricted key", "rk_live_"),
        ("GitHub token", "ghp_"),
        ("GitHub fine-grained token", "github_pat_"),
        ("GitHub OAuth token", "gho_"),
        ("GitHub user token", "ghu_"),
        ("GitHub server token", "ghs_"),
        ("Slack bot token", "xoxb-"),
        ("Slack user token", "xoxp-"),
        ("Slack app token", "xoxa-"),
        ("Slack refresh token", "xoxr-"),
        ("GitLab token", "glpat-"),
        ("Hugging Face token", "hf_"),
        ("npm token", "npm_"),
        ("PyPI token", "pypi-"),
        ("SendGrid API key", "SG."),
        ("Google API key", "AIza"),
        ("AWS Access Key", "AKIA"),
    ];

    for (rule, prefix) in prefixes {
        let mut search_from = 0;
        while let Some(rel_idx) = text[search_from..].find(prefix) {
            let start = search_from + rel_idx;
            let end = text[start..]
                .find(is_token_delim)
                .map(|off| start + off)
                .unwrap_or(text.len());
            let token = &text[start..end];
            if !is_placeholder_secret(token) && token.chars().count() >= 12 {
                findings.push(SecretFinding {
                    rule: rule.into(),
                    preview: make_secret_preview(token),
                    start,
                    end,
                });
            }
            search_from = end.max(start + prefix.len());
        }
    }

    // PEM private key blocks (estende fino a -----END ...----- se presente, oppure fino a riga vuota/EOF).
    let mut pem_from = 0;
    while let Some(rel_idx) = text[pem_from..].find("-----BEGIN ") {
        let start = pem_from + rel_idx;
        let end = if let Some(end_rel) = text[start..].find("-----END ") {
            let end_marker = start + end_rel;
            let tail = &text[end_marker..];
            if let Some(dashes_rel) = tail[9..].find("-----") {
                end_marker + 9 + dashes_rel + 5
            } else {
                tail.find('\n')
                    .map(|off| end_marker + off)
                    .unwrap_or(text.len())
            }
        } else {
            // Chiave PEM troncata senza -----END ...-----: oscura fino alla prima riga vuota o EOF.
            let tail = &text[start..];
            tail.find("\n\n")
                .or_else(|| tail.find("\r\n\r\n"))
                .map(|off| start + off)
                .unwrap_or(text.len())
        };
        let token = &text[start..end];
        findings.push(SecretFinding {
            rule: "Private key PEM".into(),
            preview: make_secret_preview(token),
            start,
            end,
        });
        pem_from = end.max(start + "-----BEGIN ".len());
    }

    // JWT (`eyJ... . ... . ...`)
    let mut jwt_from = 0;
    while let Some(rel_idx) = text[jwt_from..].find("eyJ") {
        let start = jwt_from + rel_idx;
        let bytes = text.as_bytes();
        let mut cursor = start;
        let mut dots = 0usize;
        let mut seg_lens = [0usize; 3];
        while cursor < bytes.len() {
            let b = bytes[cursor];
            if b == b'.' && dots < 2 {
                dots += 1;
                cursor += 1;
                continue;
            }
            if is_jwt_segment_char(b) {
                if dots < 3 {
                    seg_lens[dots] += 1;
                }
                cursor += 1;
            } else {
                break;
            }
        }
        if dots == 2 && seg_lens[0] >= 11 && seg_lens[1] >= 8 && seg_lens[2] >= 8 {
            let token = &text[start..cursor];
            findings.push(SecretFinding {
                rule: "JWT token".into(),
                preview: make_secret_preview(token),
                start,
                end: cursor,
            });
            jwt_from = cursor;
        } else {
            jwt_from = start + 3;
        }
    }

    // Bearer <token> (case-insensitive)
    let lower_text = text.to_ascii_lowercase();
    let mut bearer_from = 0;
    while bearer_from < lower_text.len() {
        let Some(rel_idx) = lower_text[bearer_from..].find("bearer") else {
            break;
        };
        let idx = bearer_from + rel_idx;
        let valid_before = idx == 0
            || !text[..idx]
                .chars()
                .next_back()
                .is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
        let after_bearer = idx + 6;
        if valid_before && after_bearer < text.len() {
            let ws_len = text[after_bearer..]
                .bytes()
                .take_while(|b| *b == b' ' || *b == b'\t')
                .count();
            if ws_len > 0 {
                let tok_start = after_bearer + ws_len;
                let tok_end = text[tok_start..]
                    .find(is_token_delim)
                    .map(|off| tok_start + off)
                    .unwrap_or(text.len());
                let token = &text[tok_start..tok_end];
                if token.len() >= 16 && !is_placeholder_secret(token) {
                    findings.push(SecretFinding {
                        rule: "Bearer token".into(),
                        preview: make_secret_preview(token),
                        start: tok_start,
                        end: tok_end,
                    });
                }
                bearer_from = tok_end.max(after_bearer);
                continue;
            }
        }
        bearer_from = after_bearer;
    }

    // Database URLs with embedded credentials
    const DB_SCHEMES: [&str; 10] = [
        "postgresql://",
        "postgres://",
        "mysql://",
        "mariadb://",
        "mongodb+srv://",
        "mongodb://",
        "rediss://",
        "redis://",
        "amqps://",
        "amqp://",
    ];
    for scheme in DB_SCHEMES {
        let mut db_from = 0;
        while db_from < lower_text.len() {
            let Some(rel_idx) = lower_text[db_from..].find(scheme) else {
                break;
            };
            let start = db_from + rel_idx;
            let end = text[start..]
                .find(is_token_delim)
                .map(|off| start + off)
                .unwrap_or(text.len());
            let url_str = &text[start..end];
            let after_scheme = &url_str[scheme.len()..];
            if let Some(at_idx) = after_scheme.find('@') {
                let authority = &after_scheme[..at_idx];
                if !authority.contains('/') {
                    if let Some(colon_idx) = authority.find(':') {
                        let user = &authority[..colon_idx];
                        let pass = &authority[colon_idx + 1..];
                        if !user.is_empty() && !pass.is_empty() && !is_placeholder_secret(pass) {
                            findings.push(SecretFinding {
                                rule: "Database URL credentials".into(),
                                preview: make_secret_preview(url_str),
                                start,
                                end,
                            });
                        }
                    }
                }
            }
            db_from = end.max(start + scheme.len());
        }
    }

    // `.env` / key-value secret assignments (`KEY=VALUE` / `KEY: VALUE`)
    let mut line_offset = 0usize;
    for raw_line in text.split_inclusive('\n') {
        let line = raw_line.trim_end_matches(['\r', '\n']);
        let trimmed_start = line.len() - line.trim_start().len();
        let content = &line[trimmed_start..];
        let content_offset = line_offset + trimmed_start;
        if !content.is_empty() && !content.starts_with('#') {
            let sep_pos = match (content.find('='), content.find(':')) {
                (Some(a), Some(b)) => Some(a.min(b)),
                (a, b) => a.or(b),
            };
            if let Some(sep_idx) = sep_pos {
                let key_part = content[..sep_idx].trim();
                let clean_key = key_part
                    .strip_prefix("export ")
                    .map(str::trim)
                    .unwrap_or(key_part);
                if is_secret_env_key(clean_key) {
                    let after_sep = &content[sep_idx + 1..];
                    let val_leading_ws = after_sep.len() - after_sep.trim_start().len();
                    let val_raw = after_sep[val_leading_ws..].trim_end();
                    let (val_start, val_end, value) = if let Some(quote) = val_raw
                        .chars()
                        .next()
                        .filter(|c| *c == '"' || *c == '\'')
                    {
                        if let Some(close_rel) = val_raw[1..].find(quote) {
                            let s = content_offset + sep_idx + 1 + val_leading_ws + 1;
                            let e = s + close_rel;
                            (s, e, &val_raw[1..1 + close_rel])
                        } else {
                            let s = content_offset + sep_idx + 1 + val_leading_ws + 1;
                            let tok_end_rel =
                                val_raw[1..].find(is_token_delim).unwrap_or(val_raw.len() - 1);
                            (s, s + tok_end_rel, &val_raw[1..1 + tok_end_rel])
                        }
                    } else {
                        let s = content_offset + sep_idx + 1 + val_leading_ws;
                        let tok_end_rel = val_raw.find(is_token_delim).unwrap_or(val_raw.len());
                        (s, s + tok_end_rel, &val_raw[..tok_end_rel])
                    };
                    if value.chars().count() >= 12
                        && !is_placeholder_secret(value)
                        && (shannon_entropy(value) >= 3.0 || value.chars().count() >= 20)
                    {
                        findings.push(SecretFinding {
                            rule: ".env secret value".into(),
                            preview: make_secret_preview(value),
                            start: val_start,
                            end: val_end,
                        });
                    }
                }
            }
        }
        line_offset += raw_line.len();
    }

    // Converte gli offset byte UTF-8 in code unit UTF-16 per compatibilità con String.slice() in JS.
    let mut utf16_findings = merge_overlapping_findings(findings);
    for finding in &mut utf16_findings {
        let start_byte = finding.start.min(text.len());
        let end_byte = finding.end.min(text.len());
        finding.start = text[..start_byte].encode_utf16().count();
        finding.end = text[..end_byte].encode_utf16().count();
    }
    utf16_findings
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("roomie-ctx-test-{name}-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn resolve_file_in_cwd_handles_absolute_relative_and_ambiguous() {
        let root = make_temp_dir("resolve");
        let outside = make_temp_dir("outside");
        let sub_a = root.join("a");
        let sub_b = root.join("b");
        fs::create_dir_all(&sub_a).expect("create sub_a");
        fs::create_dir_all(&sub_b).expect("create sub_b");

        let unique_file = sub_a.join("report.pdf");
        fs::write(&unique_file, b"hello world").expect("write unique");
        let outside_file = outside.join("other.txt");
        fs::write(&outside_file, b"outside").expect("write outside");
        let dup_a = sub_a.join("dup.txt");
        let dup_b = sub_b.join("dup.txt");
        fs::write(&dup_a, b"same").expect("write dup_a");
        fs::write(&dup_b, b"same").expect("write dup_b");

        let abs_match = resolve_file_in_cwd(&root, &unique_file.to_string_lossy(), None)
            .expect("abs ok")
            .expect("should match");
        assert_eq!(abs_match.relative_path, "a/report.pdf");

        let outside_match = resolve_file_in_cwd(&root, &outside_file.to_string_lossy(), None)
            .expect("outside ok");
        assert!(outside_match.is_none());

        let name_match = resolve_file_in_cwd(&root, "report.pdf", Some(11))
            .expect("name ok")
            .expect("should match unique name");
        assert_eq!(name_match.relative_path, "a/report.pdf");

        let wrong_size = resolve_file_in_cwd(&root, "report.pdf", Some(999))
            .expect("wrong size ok");
        assert!(wrong_size.is_none());

        let ambiguous = resolve_file_in_cwd(&root, "dup.txt", Some(4))
            .expect("ambiguous ok");
        assert!(ambiguous.is_none());

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn scan_secrets_handles_multibyte_utf8_without_panicking() {
        let input = "chiave: sk-àèìòùé🚀🔒123456 fine";
        let findings = scan_secrets(input);
        assert_eq!(findings.len(), 1);
        assert!(findings[0].preview.contains('…'));
    }

    #[test]
    fn scan_secrets_detects_env_bearer_db_url_jwt_and_skips_placeholders() {
        let sample = concat!(
            "API_KEY=a9F3kLm2Np8Qr5Tv1Wx7\n",
            "SAFE_KEY={env:MY_REAL_KEY}\n",
            "EXAMPLE_TOKEN=your_example_token_value\n",
            "Authorization: Bearer abcdef1234567890XYZ\n",
            "DATABASE_URL=postgres://admin:S3cr3tP4ss!@db.internal:5432/app\n",
            "token=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c\n",
        );
        let findings = scan_secrets(sample);
        assert!(findings.len() >= 4, "expected >=4 findings, got {findings:?}");
        assert!(findings.iter().all(|f| !sample[f.start..f.end].contains("{env:")));
        assert!(findings.iter().all(|f| !sample[f.start..f.end].contains("your_example")));
        assert!(findings.iter().any(|f| f.rule == ".env secret value"));
        assert!(findings.iter().any(|f| f.rule == "Bearer token"));
        assert!(findings.iter().any(|f| f.rule == "Database URL credentials"));
        assert!(findings.iter().any(|f| f.rule == "JWT token"));
    }

    #[test]
    fn scan_secrets_redacts_full_pem_block() {
        let pem = "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0B\n-----END PRIVATE KEY-----";
        let findings = scan_secrets(pem);
        assert_eq!(findings.len(), 1);
        assert_eq!(findings[0].start, 0);
        assert_eq!(findings[0].end, pem.len());
    }

    #[cfg(unix)]
    #[test]
    fn resolve_file_in_cwd_rejects_symlinks_outside_cwd() {
        use std::os::unix::fs::symlink;

        let root = make_temp_dir("sym-root");
        let outside = make_temp_dir("sym-out");
        let secret = outside.join("secret.txt");
        fs::write(&secret, b"top-secret").expect("write secret");
        let link = root.join("secret.txt");
        symlink(&secret, &link).expect("create symlink");

        let by_name = resolve_file_in_cwd(&root, "secret.txt", None).expect("resolve name");
        assert!(by_name.is_none());
        let by_abs = resolve_file_in_cwd(&root, &link.to_string_lossy(), None).expect("resolve abs");
        assert!(by_abs.is_none());
        let listed = search_paths_in_cwd(&root, "secret", None).expect("search ok");
        assert!(listed.is_empty());

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn read_image_file_validates_extension_and_absolute_path() {
        let dir = make_temp_dir("img");
        let png_path = dir.join("sample.png");
        let jpeg_path = dir.join("photo.JPEG");
        let txt_path = dir.join("notes.txt");
        let png_bytes = b"\x89PNG\r\n\x1a\nfake";
        let jpg_bytes = b"\xff\xd8\xff\xe0fake";
        fs::write(&png_path, png_bytes).expect("write png");
        fs::write(&jpeg_path, jpg_bytes).expect("write jpeg");
        fs::write(&txt_path, b"not an image").expect("write txt");

        let png = read_image_file(&png_path).expect("read png");
        assert_eq!(png.name, "sample.png");
        assert_eq!(png.mime_type, "image/png");
        assert_eq!(png.size_bytes, png_bytes.len() as u64);
        assert!(png.data_url.starts_with("data:image/png;base64,"));

        let jpg = read_image_file(&jpeg_path).expect("read jpeg");
        assert_eq!(jpg.mime_type, "image/jpeg");
        assert!(jpg.data_url.starts_with("data:image/jpeg;base64,"));

        assert!(read_image_file(&txt_path).is_err());
        assert!(read_image_file(Path::new("relative/sample.png")).is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn inspect_git_status_returns_none_for_non_git_dir() {
        let dir = make_temp_dir("non-git");
        assert!(inspect_git_status(&dir).is_none());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn search_paths_respects_gitignore_negation_dir_only_and_nested_rules() {
        let root = make_temp_dir("gitignore");
        fs::write(
            root.join(".gitignore"),
            "# comment\n*.log\n!important.log\nsecret.txt\nignored_dir/\n**/tmp/*.cache\n",
        )
        .expect("write root gitignore");
        fs::write(root.join("app.log"), "noise").expect("write app.log");
        fs::write(root.join("important.log"), "keep").expect("write important.log");
        fs::write(root.join("secret.txt"), "hide").expect("write secret.txt");
        fs::write(root.join("keep.rs"), "fn main() {}").expect("write keep.rs");

        let ignored_dir = root.join("ignored_dir");
        fs::create_dir_all(&ignored_dir).expect("mkdir ignored_dir");
        fs::write(ignored_dir.join("inside.txt"), "hidden").expect("write inside.txt");

        let nested = root.join("sub");
        let nested_tmp = nested.join("tmp");
        fs::create_dir_all(&nested_tmp).expect("mkdir sub/tmp");
        fs::write(nested.join(".gitignore"), "local.bin\n").expect("write nested gitignore");
        fs::write(nested.join("local.bin"), "hidden").expect("write local.bin");
        fs::write(nested.join("ok.ts"), "export const x = 1;").expect("write ok.ts");
        fs::write(nested_tmp.join("a.cache"), "hidden").expect("write a.cache");
        fs::write(nested_tmp.join("a.txt"), "keep").expect("write a.txt");

        let found: Vec<String> = search_paths_in_cwd(&root, "", Some(50))
            .expect("search ok")
            .into_iter()
            .map(|m| m.relative_path)
            .collect();

        assert!(found.contains(&"important.log".to_string()));
        assert!(found.contains(&"keep.rs".to_string()));
        assert!(found.contains(&"sub/ok.ts".to_string()));
        assert!(found.contains(&"sub/tmp/a.txt".to_string()));
        assert!(!found.contains(&"app.log".to_string()));
        assert!(!found.contains(&"secret.txt".to_string()));
        assert!(!found.iter().any(|p| p.starts_with("ignored_dir")));
        assert!(!found.contains(&"sub/local.bin".to_string()));
        assert!(!found.contains(&"sub/tmp/a.cache".to_string()));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn temp_chat_dir_create_and_guarded_cleanup() {
        let root = temp_chats_root_dir();
        let dir = create_temp_chat_dir().expect("create temp chat dir");
        assert!(dir.is_absolute());
        assert!(dir.is_dir());
        assert_eq!(dir.parent(), Some(root.canonicalize().expect("root canon").as_path()));
        let name = dir.file_name().and_then(|n| n.to_str()).unwrap_or("");
        assert!(name.starts_with(TEMP_CHAT_DIR_PREFIX), "unexpected name: {name}");

        // Non-empty directory cleanup succeeds and is idempotent.
        assert!(is_valid_existing_temp_chat_dir(&dir));
        let dir_str = dir.to_string_lossy().into_owned();
        let outside_probe = make_temp_dir("filter-outside-temp-chat");
        let outside_str = outside_probe.to_string_lossy().into_owned();
        assert_eq!(
            filter_existing_temp_chat_dirs(&[dir_str.clone(), outside_str.clone()]),
            vec![dir_str.clone()]
        );
        let _ = fs::remove_dir_all(&outside_probe);

        fs::write(dir.join("scratch.txt"), "hello").expect("write scratch");
        cleanup_temp_chat_dir(&dir).expect("cleanup created temp dir");
        assert!(!dir.exists());
        assert!(!is_valid_existing_temp_chat_dir(&dir));
        assert!(filter_existing_temp_chat_dirs(&[dir_str]).is_empty());
        cleanup_temp_chat_dir(&dir).expect("idempotent cleanup on missing dir");

        // Rejects temp_dir(), root, relative paths, and outside dirs.
        assert!(!is_valid_existing_temp_chat_dir(&std::env::temp_dir()));
        assert!(!is_valid_existing_temp_chat_dir(&root));
        assert!(cleanup_temp_chat_dir(&std::env::temp_dir()).is_err());
        assert!(cleanup_temp_chat_dir(&root).is_err());
        assert!(cleanup_temp_chat_dir(Path::new("relative/chat-1234")).is_err());
        let outside = make_temp_dir("outside-temp-chat");
        assert!(cleanup_temp_chat_dir(&outside).is_err());
        assert!(outside.exists());
        let _ = fs::remove_dir_all(&outside);

        // Rejects symlinks pointing to another directory.
        #[cfg(unix)]
        {
            let target = make_temp_dir("symlink-target");
            let link = root.join(format!("{TEMP_CHAT_DIR_PREFIX}symlink-test"));
            let _ = fs::remove_file(&link);
            std::os::unix::fs::symlink(&target, &link).expect("create symlink");
            assert!(cleanup_temp_chat_dir(&link).is_err());
            assert!(target.exists());
            let _ = fs::remove_file(&link);
            let _ = fs::remove_dir_all(&target);
        }
    }

    #[test]
    fn scan_secrets_returns_utf16_offsets_and_catches_bypasses() {
        let secret = "sk-1234567890abcdef";
        let accented = format!("Ecco perché 🔑 la chiave è {secret} fine");
        let findings = scan_secrets(&accented);
        assert_eq!(findings.len(), 1);
        let units: Vec<u16> = accented.encode_utf16().collect();
        let sliced = String::from_utf16(&units[findings[0].start..findings[0].end]).unwrap();
        assert_eq!(sliced, secret);

        // YAML key with base64 == padding
        let yaml = "API_KEY: YWJjZGVmZ2hpamtsbW5vcA==";
        assert!(!scan_secrets(yaml).is_empty());

        // Quoted .env with inline comment
        let env_comment = "MY_API_KEY=\"SuperSecretValue987654321\" # prod";
        assert!(!scan_secrets(env_comment).is_empty());

        // DB URL with 'example' hostname but real password
        let db = "postgres://admin:RealProdPass123@db.example.org:5432/prod";
        assert!(!scan_secrets(db).is_empty());

        // Truncated PEM private key extends past BEGIN marker
        let pem = "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcw";
        let pem_findings = scan_secrets(pem);
        assert_eq!(pem_findings.len(), 1);
        assert_eq!(pem_findings[0].end, pem.encode_utf16().count());

        // SVG rejected
        let dir = make_temp_dir("svg-reject");
        let svg_path = dir.join("icon.svg");
        fs::write(&svg_path, b"<svg><script>alert(1)</script></svg>").unwrap();
        assert!(read_image_file(&svg_path).is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}
