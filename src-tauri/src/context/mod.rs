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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SecretFinding {
    pub rule: String,
    pub preview: String,
    pub start: usize,
    pub end: usize,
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

/// Indexer `@path` leggero con limiti di profondità/numero e skip delle cartelle rumorose.
pub fn search_paths_in_cwd(cwd: &Path, query: &str, max_results: Option<usize>) -> AppResult<Vec<PathMatch>> {
    let root = validate_absolute_cwd(cwd)?;
    let limit = max_results.unwrap_or(DEFAULT_MAX_RESULTS).min(100);
    let q = query.trim().to_lowercase();
    let mut results = Vec::new();

    walk_dir(&root, &root, 0, DEFAULT_MAX_DEPTH, &q, limit, &mut results);
    Ok(results)
}

fn should_skip_dir(name: &str) -> bool {
    matches!(
        name,
        ".git" | "node_modules" | "target" | "dist" | "build" | ".next" | ".venv" | "__pycache__"
    )
}

fn walk_dir(
    root: &Path,
    dir: &Path,
    depth: usize,
    max_depth: usize,
    query: &str,
    limit: usize,
    out: &mut Vec<PathMatch>,
) {
    if depth > max_depth || out.len() >= limit {
        return;
    }

    let Ok(entries) = fs::read_dir(dir) else {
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

        if let Some(m) = to_path_match(root, &path, is_dir) {
            if query.is_empty() || m.relative_path.to_lowercase().contains(query) {
                out.push(m);
            }
        }

        if is_dir {
            walk_dir(root, &path, depth + 1, max_depth, query, limit, out);
        }
    }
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
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        _ => return Err(AppError::Validation("formato immagine non supportato".into())),
    };
    let meta = fs::metadata(&canonical)?;
    let size_bytes = meta.len();
    if size_bytes > MAX_IMAGE_FILE_BYTES {
        return Err(AppError::Validation(format!(
            "immagine troppo grande ({} byte, massimo {} byte)",
            size_bytes, MAX_IMAGE_FILE_BYTES
        )));
    }
    let bytes = fs::read(&canonical)?;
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

/// Scansione euristica pre-invio per avvisare l'utente di potenziali segreti nel contesto opt-in.
pub fn scan_secrets(text: &str) -> Vec<SecretFinding> {
    let mut findings = Vec::new();
    let prefixes = [
        ("OpenAI / API key", "sk-"),
        ("GitHub token", "ghp_"),
        ("Google API key", "AIza"),
        ("AWS Access Key", "AKIA"),
        ("Private key PEM", "-----BEGIN "),
    ];

    for (rule, prefix) in prefixes {
        let mut search_from = 0;
        while let Some(rel_idx) = text[search_from..].find(prefix) {
            let start = search_from + rel_idx;
            let end = text[start..]
                .find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | ',' | ';'))
                .map(|off| start + off)
                .unwrap_or(text.len());
            let token = &text[start..end];
            let chars: Vec<char> = token.chars().collect();
            if chars.len() >= 12 || prefix == "-----BEGIN " {
                let preview = if chars.len() > 8 {
                    let head: String = chars[..4].iter().collect();
                    let tail: String = chars[chars.len() - 4..].iter().collect();
                    format!("{head}…{tail}")
                } else {
                    "***".into()
                };
                findings.push(SecretFinding {
                    rule: rule.into(),
                    preview,
                    start,
                    end,
                });
            }
            search_from = end.max(start + prefix.len());
        }
    }

    findings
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
}
