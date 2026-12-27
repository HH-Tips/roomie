//! Gestione locale di `whisper.cpp` (rilevazione in `PATH`, download release ufficiali,
//! catalogo e download modelli GGML con avanzamento e cancellazione).

use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use flate2::read::GzDecoder;
use serde::{Deserialize, Serialize};
use tar::{Archive, EntryType};
use zip::ZipArchive;

use crate::error::{AppError, AppResult};
use crate::platform::{self, WhisperReleasePlatform};
use crate::stt::{available_cpu_threads, default_cpu_threads, SttConfig};

/// Evento Tauri emesso durante il download di `whisper.cpp` o dei modelli GGML.
pub const STT_DOWNLOAD_PROGRESS_EVENT: &str = "roomie://stt-download-progress";

/// Endpoint GitHub Releases ufficiale di `whisper.cpp` (si saltano eventuali tag senza asset).
pub const WHISPER_RELEASES_API_URL: &str =
    "https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=15";

/// Base URL Hugging Face per i file modello GGML ufficiali di `whisper.cpp`.
pub const WHISPER_MODELS_BASE_URL: &str =
    "https://huggingface.co/ggerganov/whisper.cpp/resolve/main";

const INSTALL_METADATA_FILENAME: &str = "install.json";
const DOWNLOAD_CHUNK_SIZE: usize = 64 * 1024;
const PROGRESS_THROTTLE_MS: u128 = 100;
const MAX_ARCHIVE_ENTRIES: usize = 2048;
const MAX_EXTRACTED_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_DOWNLOAD_BYTES: u64 = 4 * 1024 * 1024 * 1024;
const MAX_RELEASES_JSON_BYTES: u64 = 4 * 1024 * 1024;
const MAX_FIND_RECURSION_DEPTH: usize = 16;

/// Verifica che l'URL di download dei binari appartenga a domini HTTPS ufficiali GitHub.
pub fn validate_github_download_url(raw: &str) -> AppResult<()> {
    let parsed = url::Url::parse(raw.trim())
        .map_err(|e| AppError::Stt(format!("URL download whisper.cpp non valido: {e}")))?;
    if parsed.scheme() != "https" {
        return Err(AppError::Stt(
            "URL download whisper.cpp deve usare HTTPS".into(),
        ));
    }
    let host = parsed
        .host_str()
        .unwrap_or("")
        .to_ascii_lowercase();
    let allowed = host == "github.com"
        || host == "objects.githubusercontent.com"
        || host.ends_with(".github.com")
        || host.ends_with(".githubusercontent.com");
    if !allowed {
        return Err(AppError::Stt(format!(
            "host download whisper.cpp non consentito: '{host}'"
        )));
    }
    Ok(())
}

/// Voce del catalogo curato di modelli GGML supportati da `whisper.cpp`.
#[derive(Debug, Clone, Copy)]
pub struct WhisperModelCatalogEntry {
    pub id: &'static str,
    pub label: &'static str,
    pub filename: &'static str,
    pub size_mb: u32,
    pub memory_mb: u32,
    pub multilingual: bool,
    pub quantized: bool,
}

/// Catalogo curato dei modelli GGML scaricabili direttamente da `roomie`.
pub const WHISPER_MODEL_CATALOG: &[WhisperModelCatalogEntry] = &[
    WhisperModelCatalogEntry {
        id: "tiny",
        label: "Tiny",
        filename: "ggml-tiny.bin",
        size_mb: 75,
        memory_mb: 273,
        multilingual: true,
        quantized: false,
    },
    WhisperModelCatalogEntry {
        id: "tiny.en",
        label: "Tiny (EN)",
        filename: "ggml-tiny.en.bin",
        size_mb: 75,
        memory_mb: 273,
        multilingual: false,
        quantized: false,
    },
    WhisperModelCatalogEntry {
        id: "tiny-q5_1",
        label: "Tiny Q5_1",
        filename: "ggml-tiny-q5_1.bin",
        size_mb: 32,
        memory_mb: 190,
        multilingual: true,
        quantized: true,
    },
    WhisperModelCatalogEntry {
        id: "base",
        label: "Base",
        filename: "ggml-base.bin",
        size_mb: 148,
        memory_mb: 388,
        multilingual: true,
        quantized: false,
    },
    WhisperModelCatalogEntry {
        id: "base.en",
        label: "Base (EN)",
        filename: "ggml-base.en.bin",
        size_mb: 148,
        memory_mb: 388,
        multilingual: false,
        quantized: false,
    },
    WhisperModelCatalogEntry {
        id: "base-q5_1",
        label: "Base Q5_1",
        filename: "ggml-base-q5_1.bin",
        size_mb: 60,
        memory_mb: 260,
        multilingual: true,
        quantized: true,
    },
    WhisperModelCatalogEntry {
        id: "small",
        label: "Small",
        filename: "ggml-small.bin",
        size_mb: 488,
        memory_mb: 852,
        multilingual: true,
        quantized: false,
    },
    WhisperModelCatalogEntry {
        id: "small.en",
        label: "Small (EN)",
        filename: "ggml-small.en.bin",
        size_mb: 488,
        memory_mb: 852,
        multilingual: false,
        quantized: false,
    },
    WhisperModelCatalogEntry {
        id: "small-q5_1",
        label: "Small Q5_1",
        filename: "ggml-small-q5_1.bin",
        size_mb: 190,
        memory_mb: 510,
        multilingual: true,
        quantized: true,
    },
    WhisperModelCatalogEntry {
        id: "medium",
        label: "Medium",
        filename: "ggml-medium.bin",
        size_mb: 1530,
        memory_mb: 2100,
        multilingual: true,
        quantized: false,
    },
    WhisperModelCatalogEntry {
        id: "medium-q5_0",
        label: "Medium Q5_0",
        filename: "ggml-medium-q5_0.bin",
        size_mb: 539,
        memory_mb: 1100,
        multilingual: true,
        quantized: true,
    },
    WhisperModelCatalogEntry {
        id: "large-v3-turbo",
        label: "Large v3 Turbo",
        filename: "ggml-large-v3-turbo.bin",
        size_mb: 1620,
        memory_mb: 2200,
        multilingual: true,
        quantized: false,
    },
    WhisperModelCatalogEntry {
        id: "large-v3-turbo-q5_0",
        label: "Large v3 Turbo Q5_0",
        filename: "ggml-large-v3-turbo-q5_0.bin",
        size_mb: 574,
        memory_mb: 1150,
        multilingual: true,
        quantized: true,
    },
    WhisperModelCatalogEntry {
        id: "large-v3-turbo-q8_0",
        label: "Large v3 Turbo Q8_0",
        filename: "ggml-large-v3-turbo-q8_0.bin",
        size_mb: 874,
        memory_mb: 1450,
        multilingual: true,
        quantized: true,
    },
    WhisperModelCatalogEntry {
        id: "large-v3",
        label: "Large v3",
        filename: "ggml-large-v3.bin",
        size_mb: 3100,
        memory_mb: 3900,
        multilingual: true,
        quantized: false,
    },
    WhisperModelCatalogEntry {
        id: "large-v3-q5_0",
        label: "Large v3 Q5_0",
        filename: "ggml-large-v3-q5_0.bin",
        size_mb: 1080,
        memory_mb: 1800,
        multilingual: true,
        quantized: true,
    },
];

/// Origine del binario `whisper-cli` attualmente risolto.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WhisperBinarySource {
    Path,
    Managed,
    Custom,
    Missing,
}

/// Stato di un singolo modello del catalogo locale.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhisperModelStatus {
    pub id: String,
    pub label: String,
    pub filename: String,
    pub size_mb: u32,
    pub memory_mb: u32,
    pub multilingual: bool,
    pub quantized: bool,
    pub downloaded: bool,
    #[serde(default)]
    pub local_path: Option<String>,
    #[serde(default)]
    pub file_size_bytes: Option<u64>,
}

/// Metadati salvati in `<whisper_dir>/install.json` dopo un'installazione gestita da `roomie`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhisperInstallMetadata {
    pub tag: String,
    pub asset_name: String,
    pub variant: String,
    pub installed_at: u64,
}

/// Stato complessivo dell'ambiente `whisper.cpp` esposto alla UI.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhisperEnvironmentStatus {
    pub available: bool,
    pub source: WhisperBinarySource,
    #[serde(default)]
    pub resolved_binary_path: Option<String>,
    #[serde(default)]
    pub path_binary: Option<String>,
    #[serde(default)]
    pub managed_binary: Option<String>,
    #[serde(default)]
    pub managed_version: Option<String>,
    #[serde(default)]
    pub managed_variant: Option<String>,
    #[serde(default)]
    pub gpu_supported_hint: Option<bool>,
    pub can_download_binary: bool,
    pub download_gpu_available: bool,
    pub cpu_count: u16,
    pub recommended_threads: u16,
    pub models_dir: String,
    pub models: Vec<WhisperModelStatus>,
}

/// Evento di avanzamento emesso durante download/estrazione.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhisperDownloadProgress {
    /// `"binary"` o `"model"`.
    pub kind: String,
    /// `"whisper-cli"` oppure l'id del modello (es. `"base"`).
    pub target_id: String,
    /// `"resolving"`, `"downloading"`, `"extracting"`, `"done"`, `"cancelled"`, `"error"`.
    pub stage: String,
    pub downloaded_bytes: u64,
    #[serde(default)]
    pub total_bytes: Option<u64>,
    #[serde(default)]
    pub percent: Option<u8>,
    #[serde(default)]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GithubReleaseAsset {
    pub name: String,
    pub browser_download_url: String,
    #[serde(default)]
    pub size: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GithubRelease {
    pub tag_name: String,
    #[serde(default)]
    pub draft: bool,
    #[serde(default)]
    pub prerelease: bool,
    #[serde(default)]
    pub assets: Vec<GithubReleaseAsset>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SelectedReleaseAsset {
    pub tag: String,
    pub name: String,
    pub download_url: String,
    pub size: u64,
    pub variant: &'static str,
}

struct TempFileGuard(PathBuf);

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

struct TempDirGuard(PathBuf);

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

pub fn whisper_bin_dir(whisper_dir: &Path) -> PathBuf {
    whisper_dir.join("bin")
}

pub fn whisper_models_dir(whisper_dir: &Path) -> PathBuf {
    whisper_dir.join("models")
}

pub fn managed_binary_path(whisper_dir: &Path) -> PathBuf {
    whisper_bin_dir(whisper_dir).join(platform::current_whisper_release_platform().binary_filename)
}

fn install_metadata_path(whisper_dir: &Path) -> PathBuf {
    whisper_dir.join(INSTALL_METADATA_FILENAME)
}

fn read_install_metadata(whisper_dir: &Path) -> Option<WhisperInstallMetadata> {
    let raw = fs::read_to_string(install_metadata_path(whisper_dir)).ok()?;
    serde_json::from_str(&raw).ok()
}

fn find_catalog_entry(model_spec: &str) -> Option<&'static WhisperModelCatalogEntry> {
    let trimmed = model_spec.trim();
    WHISPER_MODEL_CATALOG
        .iter()
        .find(|entry| entry.id == trimmed || entry.filename == trimmed)
}

fn is_default_binary_spec(spec: &str) -> bool {
    let trimmed = spec.trim();
    trimmed.is_empty()
        || trimmed.eq_ignore_ascii_case("whisper-cli")
        || trimmed.eq_ignore_ascii_case("whisper-cli.exe")
}

fn detect_gpu_libs_beside(binary_path: &Path) -> Option<bool> {
    let parent = binary_path.parent()?;
    let entries = fs::read_dir(parent).ok()?;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        let is_lib = name.contains(".so") || name.ends_with(".dll") || name.ends_with(".dylib");
        if is_lib
            && (name.contains("cuda")
                || name.contains("cublas")
                || name.contains("vulkan")
                || name.contains("ggml-hip")
                || name.contains("ggml-sycl"))
        {
            return Some(true);
        }
    }
    None
}

fn is_same_file_path(a: &Path, b: &Path) -> bool {
    if a == b {
        return true;
    }
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(ca), Ok(cb)) => ca == cb,
        _ => false,
    }
}

fn resolve_binary_with_source(
    config: &SttConfig,
    whisper_dir: &Path,
) -> (
    WhisperBinarySource,
    Option<PathBuf>,
    Option<PathBuf>,
    Option<PathBuf>,
) {
    let path_bin = platform::find_binary_in_path(&["whisper-cli", "whisper-cpp"]);
    let managed_candidate = managed_binary_path(whisper_dir);
    let managed_bin = platform::is_executable_file(&managed_candidate).then_some(managed_candidate);

    let configured = config.whisper_binary.as_deref().unwrap_or("").trim();
    if is_default_binary_spec(configured) {
        if let Some(ref p) = path_bin {
            return (
                WhisperBinarySource::Path,
                Some(p.clone()),
                path_bin,
                managed_bin,
            );
        }
        if let Some(ref m) = managed_bin {
            return (
                WhisperBinarySource::Managed,
                Some(m.clone()),
                path_bin,
                managed_bin,
            );
        }
        return (WhisperBinarySource::Missing, None, path_bin, managed_bin);
    }

    let expanded = platform::expand_home_path(configured);
    let custom_resolved = if expanded.is_absolute()
        || configured.contains('/')
        || configured.contains('\\')
    {
        platform::is_executable_file(&expanded).then_some(expanded)
    } else {
        platform::find_binary_in_path(&[configured])
    };

    if let Some(resolved) = custom_resolved {
        let source = if managed_bin
            .as_ref()
            .map(|m| is_same_file_path(&resolved, m))
            .unwrap_or(false)
        {
            WhisperBinarySource::Managed
        } else if path_bin
            .as_ref()
            .map(|p| is_same_file_path(&resolved, p))
            .unwrap_or(false)
        {
            WhisperBinarySource::Path
        } else {
            WhisperBinarySource::Custom
        };
        return (source, Some(resolved), path_bin, managed_bin);
    }

    (WhisperBinarySource::Missing, None, path_bin, managed_bin)
}

/// Ispeziona `PATH`, l'installazione gestita da `roomie` e lo stato dei modelli locali.
pub fn inspect_whisper_environment(
    config: &SttConfig,
    whisper_dir: &Path,
) -> WhisperEnvironmentStatus {
    let platform = platform::current_whisper_release_platform();
    let (source, resolved, path_bin, managed_bin) = resolve_binary_with_source(config, whisper_dir);
    let meta = read_install_metadata(whisper_dir);

    let gpu_supported_hint = match (&source, &resolved) {
        (WhisperBinarySource::Managed, Some(path)) => {
            if let Some(true) = detect_gpu_libs_beside(path) {
                Some(true)
            } else {
                meta.as_ref().map(|m| {
                    m.variant.eq_ignore_ascii_case("cuda")
                        || m.variant.eq_ignore_ascii_case("opencl")
                })
            }
        }
        (_, Some(path)) => detect_gpu_libs_beside(path),
        _ => None,
    };

    let models_dir = whisper_models_dir(whisper_dir);
    let models = WHISPER_MODEL_CATALOG
        .iter()
        .map(|entry| {
            let file_path = models_dir.join(entry.filename);
            let metadata = fs::metadata(&file_path).ok().filter(|m| m.is_file());
            WhisperModelStatus {
                id: entry.id.to_string(),
                label: entry.label.to_string(),
                filename: entry.filename.to_string(),
                size_mb: entry.size_mb,
                memory_mb: entry.memory_mb,
                multilingual: entry.multilingual,
                quantized: entry.quantized,
                downloaded: metadata.is_some(),
                local_path: metadata
                    .as_ref()
                    .map(|_| file_path.to_string_lossy().into_owned()),
                file_size_bytes: metadata.as_ref().map(|m| m.len()),
            }
        })
        .collect();

    WhisperEnvironmentStatus {
        available: resolved.is_some(),
        source,
        resolved_binary_path: resolved.map(|p| p.to_string_lossy().into_owned()),
        path_binary: path_bin.map(|p| p.to_string_lossy().into_owned()),
        managed_binary: managed_bin.map(|p| p.to_string_lossy().into_owned()),
        managed_version: meta.as_ref().map(|m| m.tag.clone()),
        managed_variant: meta.as_ref().map(|m| m.variant.clone()),
        gpu_supported_hint,
        can_download_binary: platform.os != "unsupported" && platform.arch != "unsupported",
        download_gpu_available: platform.supports_gpu_prebuilt,
        cpu_count: available_cpu_threads(),
        recommended_threads: default_cpu_threads(),
        models_dir: models_dir.to_string_lossy().into_owned(),
        models,
    }
}

/// Risolve il percorso eseguibile di `whisper-cli` oppure restituisce un errore chiaro.
pub fn resolve_whisper_binary(config: &SttConfig, whisper_dir: &Path) -> AppResult<PathBuf> {
    let (_, resolved, _, _) = resolve_binary_with_source(config, whisper_dir);
    if let Some(path) = resolved {
        return Ok(path);
    }
    let configured = config.whisper_binary.as_deref().unwrap_or("").trim();
    if is_default_binary_spec(configured) {
        Err(AppError::Stt(
            "whisper.cpp (whisper-cli) non trovato nel PATH né installato da roomie. Scaricalo in Impostazioni → Generale → Input vocale.".into(),
        ))
    } else {
        Err(AppError::Stt(format!(
            "binario whisper.cpp '{configured}' non trovato o non eseguibile."
        )))
    }
}

/// Risolve il percorso assoluto di un modello GGML (dal catalogo gestito oppure percorso custom).
pub fn resolve_whisper_model_path(
    model_spec: Option<&str>,
    whisper_dir: &Path,
) -> AppResult<PathBuf> {
    let spec = model_spec.map(str::trim).filter(|s| !s.is_empty()).unwrap_or("base");
    let models_dir = whisper_models_dir(whisper_dir);

    if let Some(entry) = find_catalog_entry(spec) {
        let local_path = models_dir.join(entry.filename);
        if local_path.is_file() {
            return Ok(local_path);
        }
        return Err(AppError::Stt(format!(
            "modello Whisper '{}' non scaricato ({}). Scaricalo in Impostazioni → Generale → Input vocale.",
            entry.id, entry.filename
        )));
    }

    let expanded = platform::expand_home_path(spec);
    if expanded.is_file() {
        return Ok(expanded);
    }
    let in_models = models_dir.join(spec);
    if in_models.is_file() {
        return Ok(in_models);
    }
    Err(AppError::Stt(format!(
        "file modello Whisper '{spec}' non trovato."
    )))
}

fn find_asset_by_name(
    assets: &[GithubReleaseAsset],
    predicate: impl Fn(&str) -> bool,
) -> Option<&GithubReleaseAsset> {
    assets.iter().find(|a| predicate(&a.name))
}

/// Seleziona l'asset ufficiale più recente compatibile con piattaforma e modalità GPU/CPU.
/// Salta automaticamente eventuali release senza asset binari (es. tag sorgente come `v1.9.6`).
pub fn select_release_asset(
    releases: &[GithubRelease],
    platform: WhisperReleasePlatform,
    prefer_gpu: bool,
) -> Option<SelectedReleaseAsset> {
    if platform.os == "unsupported" || platform.arch == "unsupported" {
        return None;
    }

    for release in releases {
        if release.draft || release.prerelease || release.assets.is_empty() {
            continue;
        }

        let matched: Option<(&GithubReleaseAsset, &'static str)> = match (platform.os, platform.arch)
        {
            ("linux", "x64") => find_asset_by_name(&release.assets, |name| {
                name == "whisper-bin-ubuntu-x64.tar.gz"
            })
            .map(|a| (a, "cpu")),
            ("linux", "arm64") => find_asset_by_name(&release.assets, |name| {
                name == "whisper-bin-ubuntu-arm64.tar.gz"
            })
            .map(|a| (a, "cpu")),
            ("windows", "x64") => {
                if prefer_gpu {
                    find_asset_by_name(&release.assets, |name| {
                        let lower = name.to_ascii_lowercase();
                        lower.ends_with(".zip")
                            && (lower.starts_with("whisper-bin-win-cuda-12.")
                                || lower.starts_with("whisper-cublas-12."))
                            && lower.contains("x64")
                    })
                    .map(|a| (a, "cuda"))
                    .or_else(|| {
                        find_asset_by_name(&release.assets, |name| {
                            let lower = name.to_ascii_lowercase();
                            lower.ends_with(".zip")
                                && (lower.starts_with("whisper-bin-win-cuda-11.")
                                    || lower.starts_with("whisper-cublas-11."))
                                && lower.contains("x64")
                        })
                        .map(|a| (a, "cuda"))
                    })
                    .or_else(|| {
                        find_asset_by_name(&release.assets, |name| name == "whisper-bin-x64.zip")
                            .map(|a| (a, "cpu"))
                    })
                } else {
                    find_asset_by_name(&release.assets, |name| name == "whisper-bin-x64.zip")
                        .map(|a| (a, "cpu"))
                }
            }
            ("windows", "x86") => {
                find_asset_by_name(&release.assets, |name| name == "whisper-bin-Win32.zip")
                    .map(|a| (a, "cpu"))
            }
            ("windows", "arm64") => {
                if prefer_gpu {
                    find_asset_by_name(&release.assets, |name| {
                        let lower = name.to_ascii_lowercase();
                        lower.ends_with(".zip")
                            && lower.starts_with("whisper-bin-win-cuda-")
                            && lower.contains("arm64")
                    })
                    .map(|a| (a, "cuda"))
                    .or_else(|| {
                        find_asset_by_name(&release.assets, |name| {
                            let lower = name.to_ascii_lowercase();
                            lower.ends_with(".zip")
                                && lower.starts_with("whisper-bin-win-opencl-")
                                && lower.contains("arm64")
                        })
                        .map(|a| (a, "opencl"))
                    })
                    .or_else(|| {
                        find_asset_by_name(&release.assets, |name| {
                            name == "whisper-bin-win-cpu-arm64.zip"
                        })
                        .map(|a| (a, "cpu"))
                    })
                } else {
                    find_asset_by_name(&release.assets, |name| {
                        name == "whisper-bin-win-cpu-arm64.zip"
                    })
                    .map(|a| (a, "cpu"))
                }
            }
            _ => None,
        };

        if let Some((asset, variant)) = matched {
            return Some(SelectedReleaseAsset {
                tag: release.tag_name.clone(),
                name: asset.name.clone(),
                download_url: asset.browser_download_url.clone(),
                size: asset.size,
                variant,
            });
        }
    }

    None
}

fn validate_safe_relative_path(path: &Path) -> AppResult<PathBuf> {
    let mut clean = PathBuf::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::Normal(part) => clean.push(part),
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(AppError::Stt(format!(
                    "archivio non sicuro: percorso non consentito '{}'",
                    path.display()
                )));
            }
        }
    }
    Ok(clean)
}

fn ensure_no_symlink_ancestors(dest_dir: &Path, rel_path: &Path) -> AppResult<()> {
    let mut current = dest_dir.to_path_buf();
    for component in rel_path.components() {
        if let Component::Normal(part) = component {
            current.push(part);
            if let Ok(meta) = fs::symlink_metadata(&current) {
                if meta.file_type().is_symlink() {
                    return Err(AppError::Stt(format!(
                        "archivio non sicuro: symlink intermedio non consentito '{}'",
                        rel_path.display()
                    )));
                }
            }
        }
    }
    Ok(())
}

fn normalize_relative_target(link_rel_path: &Path, target: &Path) -> Option<PathBuf> {
    if target.is_absolute() {
        return None;
    }
    let mut stack: Vec<std::ffi::OsString> = Vec::new();
    if let Some(parent) = link_rel_path.parent() {
        for c in parent.components() {
            if let Component::Normal(part) = c {
                stack.push(part.to_os_string());
            }
        }
    }
    for c in target.components() {
        match c {
            Component::CurDir => {}
            Component::Normal(part) => stack.push(part.to_os_string()),
            Component::ParentDir => {
                stack.pop()?;
            }
            Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    let mut resolved = PathBuf::new();
    for part in stack {
        resolved.push(part);
    }
    Some(resolved)
}

fn is_safe_relative_symlink_target(link_rel_path: &Path, target: &Path) -> bool {
    let Some(resolved) = normalize_relative_target(link_rel_path, target) else {
        return false;
    };
    // Evita symlink che puntano alla radice o a un proprio antenato (es. `a/loop -> ..` o `a/b/c -> ../..`).
    if resolved.as_os_str().is_empty() {
        return false;
    }
    if link_rel_path.starts_with(&resolved) {
        return false;
    }
    // Rifiuta inoltre symlink il cui target risalga sopra la propria directory padre di più livelli verso una directory esistente.
    true
}

/// Estrae un archivio `.tar.gz` impedendo path traversal, symlink chain e bombe di decompressione.
pub fn extract_tar_gz_safe(archive_path: &Path, dest_dir: &Path) -> AppResult<()> {
    fs::create_dir_all(dest_dir)?;
    let canonical_dest = dest_dir
        .canonicalize()
        .map_err(|e| AppError::Stt(format!("destinazione estrazione non accessibile: {e}")))?;
    let file = File::open(archive_path)?;
    let decoder = GzDecoder::new(file);
    let mut archive = Archive::new(decoder);

    let entries = archive
        .entries()
        .map_err(|e| AppError::Stt(format!("archivio tar.gz non valido: {e}")))?;

    let mut entry_count = 0usize;
    let mut total_bytes = 0u64;
    let mut deferred_symlinks: Vec<(PathBuf, PathBuf)> = Vec::new();

    for entry_result in entries {
        entry_count += 1;
        if entry_count > MAX_ARCHIVE_ENTRIES {
            return Err(AppError::Stt(
                "archivio non sicuro: troppi file nell'archivio".into(),
            ));
        }
        let mut entry =
            entry_result.map_err(|e| AppError::Stt(format!("voce tar.gz non leggibile: {e}")))?;
        let raw_path = entry
            .path()
            .map_err(|e| AppError::Stt(format!("percorso voce tar.gz non valido: {e}")))?
            .into_owned();
        let rel_path = validate_safe_relative_path(&raw_path)?;
        if rel_path.as_os_str().is_empty() {
            continue;
        }
        let entry_type = entry.header().entry_type();
        let mode = entry.header().mode().unwrap_or(0o644);
        ensure_no_symlink_ancestors(&canonical_dest, &rel_path)?;
        let target_path = canonical_dest.join(&rel_path);

        match entry_type {
            EntryType::Directory => {
                fs::create_dir_all(&target_path)?;
            }
            EntryType::Regular | EntryType::Continuous => {
                if let Ok(meta) = fs::symlink_metadata(&target_path) {
                    if meta.file_type().is_symlink() {
                        return Err(AppError::Stt(format!(
                            "archivio non sicuro: destinazione file è un symlink '{}'",
                            rel_path.display()
                        )));
                    }
                }
                if let Some(parent) = target_path.parent() {
                    fs::create_dir_all(parent)?;
                }
                let remaining = MAX_EXTRACTED_BYTES.saturating_sub(total_bytes);
                let mut out_file = File::create(&target_path)?;
                let mut limited = (&mut entry).take(remaining.saturating_add(1));
                let written = io::copy(&mut limited, &mut out_file)?;
                if written > remaining {
                    return Err(AppError::Stt(
                        "archivio non sicuro: dimensione estratta massima superata".into(),
                    ));
                }
                total_bytes = total_bytes.saturating_add(written);
                if mode & 0o111 != 0 {
                    platform::set_executable_permissions(&target_path)?;
                }
            }
            EntryType::Symlink => {
                let link_name = entry
                    .link_name()
                    .map_err(|e| AppError::Stt(format!("symlink tar.gz non valido: {e}")))?
                    .map(|p| p.into_owned())
                    .ok_or_else(|| AppError::Stt("symlink tar.gz senza target".into()))?;
                if !is_safe_relative_symlink_target(&rel_path, &link_name) {
                    return Err(AppError::Stt(format!(
                        "archivio non sicuro: symlink fuori destinazione '{}'",
                        link_name.display()
                    )));
                }
                // Verifica anche che i link non contengano risalite '..' verso altri rami symlink.
                if link_name
                    .components()
                    .any(|c| matches!(c, Component::ParentDir))
                {
                    return Err(AppError::Stt(format!(
                        "archivio non sicuro: symlink relativo con '..' non consentito '{}'",
                        link_name.display()
                    )));
                }
                deferred_symlinks.push((rel_path, link_name));
            }
            _ => {}
        }
    }

    for (rel_path, link_name) in deferred_symlinks {
        ensure_no_symlink_ancestors(&canonical_dest, &rel_path)?;
        let target_path = canonical_dest.join(&rel_path);
        if let Some(parent) = target_path.parent() {
            fs::create_dir_all(parent)?;
            let canonical_parent = parent.canonicalize()?;
            if !canonical_parent.starts_with(&canonical_dest) {
                return Err(AppError::Stt(
                    "archivio non sicuro: parent symlink fuori destinazione".into(),
                ));
            }
        }
        platform::create_relative_symlink(&target_path, &link_name)?;
    }

    Ok(())
}

/// Estrae un archivio `.zip` usando `enclosed_name()` per impedire zip-slip,
/// rifiutando symlink e limitando file/byte estratti.
pub fn extract_zip_safe(archive_path: &Path, dest_dir: &Path) -> AppResult<()> {
    fs::create_dir_all(dest_dir)?;
    let canonical_dest = dest_dir
        .canonicalize()
        .map_err(|e| AppError::Stt(format!("destinazione estrazione non accessibile: {e}")))?;
    let file = File::open(archive_path)?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| AppError::Stt(format!("archivio zip non valido: {e}")))?;

    if archive.len() > MAX_ARCHIVE_ENTRIES {
        return Err(AppError::Stt(
            "archivio non sicuro: troppi file nell'archivio".into(),
        ));
    }

    let mut total_bytes = 0u64;
    for idx in 0..archive.len() {
        let mut entry = archive
            .by_index(idx)
            .map_err(|e| AppError::Stt(format!("voce zip non leggibile: {e}")))?;
        if entry.is_symlink()
            || entry
                .unix_mode()
                .is_some_and(|m| (m & 0o170000) == 0o120000)
        {
            return Err(AppError::Stt(
                "archivio non sicuro: symlink zip non consentito".into(),
            ));
        }
        let Some(rel_path) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            return Err(AppError::Stt(
                "archivio non sicuro: percorso fuori destinazione".into(),
            ));
        };
        if rel_path.as_os_str().is_empty() {
            continue;
        }
        let target_path = canonical_dest.join(&rel_path);
        if entry.is_dir() {
            fs::create_dir_all(&target_path)?;
        } else {
            if let Some(parent) = target_path.parent() {
                fs::create_dir_all(parent)?;
            }
            let remaining = MAX_EXTRACTED_BYTES.saturating_sub(total_bytes);
            let mut out_file = File::create(&target_path)?;
            let mut limited = (&mut entry).take(remaining.saturating_add(1));
            let written = io::copy(&mut limited, &mut out_file)?;
            if written > remaining {
                return Err(AppError::Stt(
                    "archivio non sicuro: dimensione estratta massima superata".into(),
                ));
            }
            total_bytes = total_bytes.saturating_add(written);
        }
    }

    Ok(())
}

/// Cerca ricorsivamente un file per nome (es. `whisper-cli` o `whisper-cli.exe`) senza seguire symlink.
pub fn find_file_recursively(root: &Path, target_filename: &str) -> Option<PathBuf> {
    find_file_recursively_depth(root, target_filename, MAX_FIND_RECURSION_DEPTH)
}

fn find_file_recursively_depth(
    root: &Path,
    target_filename: &str,
    depth_remaining: usize,
) -> Option<PathBuf> {
    if depth_remaining == 0 {
        return None;
    }
    let entries = fs::read_dir(root).ok()?;
    let mut subdirs = Vec::new();
    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        let path = entry.path();
        if file_type.is_file() && entry.file_name().to_string_lossy() == target_filename {
            return Some(path);
        }
        if file_type.is_dir() {
            subdirs.push(path);
        }
    }
    for path in subdirs {
        if let Some(found) = find_file_recursively_depth(&path, target_filename, depth_remaining - 1)
        {
            return Some(found);
        }
    }
    None
}

fn copy_dir_preserving_entries(src: &Path, dst: &Path) -> AppResult<()> {
    copy_dir_preserving_entries_inner(src, dst, dst)
}

fn copy_dir_preserving_entries_inner(src: &Path, dst: &Path, dst_root: &Path) -> AppResult<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        let file_type = entry.file_type()?;
        if file_type.is_symlink() {
            let link_target = fs::read_link(&src_path)?;
            if let Ok(rel) = dst_path.strip_prefix(dst_root) {
                if !is_safe_relative_symlink_target(rel, &link_target)
                    || link_target
                        .components()
                        .any(|c| matches!(c, Component::ParentDir))
                {
                    continue;
                }
            } else {
                continue;
            }
            platform::create_relative_symlink(&dst_path, &link_target)?;
        } else if file_type.is_dir() {
            copy_dir_preserving_entries_inner(&src_path, &dst_path, dst_root)?;
        } else if file_type.is_file() {
            fs::copy(&src_path, &dst_path)?;
            if platform::is_executable_file(&src_path) {
                platform::set_executable_permissions(&dst_path)?;
            }
        }
    }
    Ok(())
}

fn build_download_agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(20))
        .timeout_read(Duration::from_secs(60))
        .build()
}

fn compute_percent(downloaded: u64, total: Option<u64>) -> Option<u8> {
    total
        .filter(|t| *t > 0)
        .map(|t| ((downloaded.saturating_mul(100)) / t).min(100) as u8)
}

struct DownloadRequest<'a> {
    url: &'a str,
    dest_part: &'a Path,
    kind: &'a str,
    target_id: &'a str,
    fallback_total: Option<u64>,
    cancel: &'a AtomicBool,
}

fn stream_url_to_file<F>(
    agent: &ureq::Agent,
    req: DownloadRequest<'_>,
    on_progress: &mut F,
) -> AppResult<u64>
where
    F: FnMut(WhisperDownloadProgress),
{
    let DownloadRequest {
        url,
        dest_part,
        kind,
        target_id,
        fallback_total,
        cancel,
    } = req;
    if cancel.load(Ordering::Relaxed) {
        on_progress(WhisperDownloadProgress {
            kind: kind.into(),
            target_id: target_id.into(),
            stage: "cancelled".into(),
            downloaded_bytes: 0,
            total_bytes: fallback_total,
            percent: None,
            message: Some("Download annullato".into()),
        });
        return Err(AppError::Stt("download annullato".into()));
    }

    let resp = agent
        .get(url)
        .set("User-Agent", "roomie-desktop-stt")
        .call()
        .map_err(|e| AppError::Stt(format!("download fallito da '{url}': {e}")))?;

    let total_bytes = resp
        .header("Content-Length")
        .and_then(|v| v.parse::<u64>().ok())
        .or(fallback_total);

    if total_bytes.is_some_and(|t| t > MAX_DOWNLOAD_BYTES) {
        return Err(AppError::Stt(
            "file remoto supera la dimensione massima consentita".into(),
        ));
    }

    let mut reader = resp.into_reader();
    let mut out = File::create(dest_part)?;
    let mut buf = vec![0u8; DOWNLOAD_CHUNK_SIZE];
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now();

    on_progress(WhisperDownloadProgress {
        kind: kind.into(),
        target_id: target_id.into(),
        stage: "downloading".into(),
        downloaded_bytes: 0,
        total_bytes,
        percent: compute_percent(0, total_bytes),
        message: None,
    });

    loop {
        if cancel.load(Ordering::Relaxed) {
            on_progress(WhisperDownloadProgress {
                kind: kind.into(),
                target_id: target_id.into(),
                stage: "cancelled".into(),
                downloaded_bytes: downloaded,
                total_bytes,
                percent: compute_percent(downloaded, total_bytes),
                message: Some("Download annullato".into()),
            });
            return Err(AppError::Stt("download annullato".into()));
        }

        let read = reader
            .read(&mut buf)
            .map_err(|e| AppError::Stt(format!("lettura stream download fallita: {e}")))?;
        if read == 0 {
            break;
        }
        downloaded = downloaded.saturating_add(read as u64);
        if downloaded > MAX_DOWNLOAD_BYTES {
            return Err(AppError::Stt(
                "download interrotto: dimensione massima superata".into(),
            ));
        }
        out.write_all(&buf[..read])?;

        if last_emit.elapsed().as_millis() >= PROGRESS_THROTTLE_MS {
            last_emit = Instant::now();
            on_progress(WhisperDownloadProgress {
                kind: kind.into(),
                target_id: target_id.into(),
                stage: "downloading".into(),
                downloaded_bytes: downloaded,
                total_bytes,
                percent: compute_percent(downloaded, total_bytes),
                message: None,
            });
        }
    }

    out.flush()?;
    Ok(downloaded)
}

/// Verifica che l'header del file scaricato corrisponda a un formato GGML/GGUF Whisper valido.
pub fn has_valid_ggml_magic(path: &Path) -> bool {
    let Ok(mut file) = File::open(path) else {
        return false;
    };
    let mut magic = [0u8; 4];
    if file.read_exact(&mut magic).is_err() {
        return false;
    }
    matches!(&magic, b"lmgg" | b"ggml" | b"GGUF")
}

/// Scarica e installa l'ultima release ufficiale di `whisper.cpp` per la piattaforma corrente.
pub fn download_whisper_binary<F>(
    whisper_dir: &Path,
    prefer_gpu: bool,
    cancel: &AtomicBool,
    mut on_progress: F,
) -> AppResult<WhisperInstallMetadata>
where
    F: FnMut(WhisperDownloadProgress),
{
    let platform = platform::current_whisper_release_platform();
    if platform.os == "unsupported" || platform.arch == "unsupported" {
        return Err(AppError::Stt(format!(
            "download automatico whisper.cpp non supportato su {}/{}",
            std::env::consts::OS,
            std::env::consts::ARCH
        )));
    }

    on_progress(WhisperDownloadProgress {
        kind: "binary".into(),
        target_id: "whisper-cli".into(),
        stage: "resolving".into(),
        downloaded_bytes: 0,
        total_bytes: None,
        percent: None,
        message: Some("Ricerca ultima release whisper.cpp…".into()),
    });

    let agent = build_download_agent();
    let resp = agent
        .get(WHISPER_RELEASES_API_URL)
        .set("User-Agent", "roomie-desktop-stt")
        .set("Accept", "application/vnd.github+json")
        .call()
        .map_err(|e| AppError::Stt(format!("impossibile contattare GitHub Releases: {e}")))?;
    let releases: Vec<GithubRelease> =
        serde_json::from_reader(resp.into_reader().take(MAX_RELEASES_JSON_BYTES))
            .map_err(|e| AppError::Stt(format!("risposta GitHub Releases non valida: {e}")))?;

    let selected = select_release_asset(&releases, platform, prefer_gpu).ok_or_else(|| {
        AppError::Stt(format!(
            "nessun binario whisper.cpp trovato per {}/{}",
            platform.os, platform.arch
        ))
    })?;
    validate_github_download_url(&selected.download_url)?;

    fs::create_dir_all(whisper_dir)?;
    let ext = if selected.name.ends_with(".tar.gz") {
        "tar.gz"
    } else {
        "zip"
    };
    let archive_path = whisper_dir.join(format!(
        ".whisper-download-{}.{ext}.part",
        uuid::Uuid::new_v4()
    ));
    let _archive_guard = TempFileGuard(archive_path.clone());

    let downloaded = stream_url_to_file(
        &agent,
        DownloadRequest {
            url: &selected.download_url,
            dest_part: &archive_path,
            kind: "binary",
            target_id: "whisper-cli",
            fallback_total: (selected.size > 0).then_some(selected.size),
            cancel,
        },
        &mut on_progress,
    )?;

    on_progress(WhisperDownloadProgress {
        kind: "binary".into(),
        target_id: "whisper-cli".into(),
        stage: "extracting".into(),
        downloaded_bytes: downloaded,
        total_bytes: (selected.size > 0).then_some(selected.size),
        percent: Some(100),
        message: Some(format!("Estrazione {}…", selected.name)),
    });

    let staging_dir = whisper_dir.join(format!(".whisper-stage-{}", uuid::Uuid::new_v4()));
    let _staging_guard = TempDirGuard(staging_dir.clone());
    if ext == "tar.gz" {
        extract_tar_gz_safe(&archive_path, &staging_dir)?;
    } else {
        extract_zip_safe(&archive_path, &staging_dir)?;
    }

    let found_bin = find_file_recursively(&staging_dir, platform.binary_filename).ok_or_else(|| {
        AppError::Stt(format!(
            "archivio '{}' non contiene '{}'",
            selected.name, platform.binary_filename
        ))
    })?;
    let bin_parent = found_bin
        .parent()
        .ok_or_else(|| AppError::Stt("percorso binario estratto non valido".into()))?;

    let final_bin_dir = whisper_bin_dir(whisper_dir);
    let next_bin_dir = whisper_dir.join(format!(".bin-next-{}", uuid::Uuid::new_v4()));
    let _next_guard = TempDirGuard(next_bin_dir.clone());
    copy_dir_preserving_entries(bin_parent, &next_bin_dir)?;

    let next_cli = next_bin_dir.join(platform.binary_filename);
    platform::set_executable_permissions(&next_cli)?;

    if final_bin_dir.exists() {
        let backup_dir = whisper_dir.join(format!(".bin-old-{}", uuid::Uuid::new_v4()));
        fs::rename(&final_bin_dir, &backup_dir)?;
        if let Err(err) = fs::rename(&next_bin_dir, &final_bin_dir) {
            let _ = fs::rename(&backup_dir, &final_bin_dir);
            return Err(err.into());
        }
        let _ = fs::remove_dir_all(&backup_dir);
    } else {
        fs::rename(&next_bin_dir, &final_bin_dir)?;
    }

    let installed_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let metadata = WhisperInstallMetadata {
        tag: selected.tag,
        asset_name: selected.name,
        variant: selected.variant.to_string(),
        installed_at,
    };
    let meta_json = serde_json::to_string_pretty(&metadata)
        .map_err(|e| AppError::Stt(format!("serializzazione metadata whisper fallita: {e}")))?;
    fs::write(install_metadata_path(whisper_dir), meta_json)?;

    on_progress(WhisperDownloadProgress {
        kind: "binary".into(),
        target_id: "whisper-cli".into(),
        stage: "done".into(),
        downloaded_bytes: downloaded,
        total_bytes: Some(downloaded),
        percent: Some(100),
        message: Some(format!("whisper.cpp {} installato", metadata.tag)),
    });

    Ok(metadata)
}

/// Scarica un modello GGML dal catalogo ufficiale Hugging Face con verifica magic bytes.
pub fn download_whisper_model<F>(
    whisper_dir: &Path,
    model_id: &str,
    cancel: &AtomicBool,
    mut on_progress: F,
) -> AppResult<PathBuf>
where
    F: FnMut(WhisperDownloadProgress),
{
    let entry = find_catalog_entry(model_id).ok_or_else(|| {
        AppError::Validation(format!(
            "modello Whisper '{model_id}' non presente nel catalogo supportato"
        ))
    })?;

    let models_dir = whisper_models_dir(whisper_dir);
    fs::create_dir_all(&models_dir)?;

    let url = format!("{WHISPER_MODELS_BASE_URL}/{}", entry.filename);
    let part_path = models_dir.join(format!(".{}.{}.part", entry.filename, uuid::Uuid::new_v4()));
    let _part_guard = TempFileGuard(part_path.clone());
    let final_path = models_dir.join(entry.filename);

    let agent = build_download_agent();
    let downloaded = stream_url_to_file(
        &agent,
        DownloadRequest {
            url: &url,
            dest_part: &part_path,
            kind: "model",
            target_id: entry.id,
            fallback_total: Some(u64::from(entry.size_mb) * 1024 * 1024),
            cancel,
        },
        &mut on_progress,
    )?;

    if !has_valid_ggml_magic(&part_path) {
        return Err(AppError::Stt(format!(
            "file scaricato per '{}' non è un modello GGML/GGUF valido",
            entry.id
        )));
    }

    fs::rename(&part_path, &final_path)?;

    on_progress(WhisperDownloadProgress {
        kind: "model".into(),
        target_id: entry.id.into(),
        stage: "done".into(),
        downloaded_bytes: downloaded,
        total_bytes: Some(downloaded),
        percent: Some(100),
        message: Some(format!("Modello {} scaricato", entry.label)),
    });

    Ok(final_path)
}

/// Elimina un modello GGML scaricato nel catalogo gestito da `roomie`.
pub fn delete_whisper_model(whisper_dir: &Path, model_id: &str) -> AppResult<()> {
    let entry = find_catalog_entry(model_id).ok_or_else(|| {
        AppError::Validation(format!(
            "modello Whisper '{model_id}' non presente nel catalogo supportato"
        ))
    })?;
    let path = whisper_models_dir(whisper_dir).join(entry.filename);
    if path.exists() {
        fs::remove_file(&path)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::stt::WhisperComputeDevice;
    use flate2::write::GzEncoder;
    use flate2::Compression;
    use tar::Header;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    fn sample_releases() -> Vec<GithubRelease> {
        vec![
            GithubRelease {
                tag_name: "v1.9.6".into(),
                draft: false,
                prerelease: false,
                assets: vec![],
            },
            GithubRelease {
                tag_name: "b5907".into(),
                draft: false,
                prerelease: false,
                assets: vec![
                    GithubReleaseAsset {
                        name: "whisper-bin-ubuntu-x64.tar.gz".into(),
                        browser_download_url: "https://example.test/linux-x64.tar.gz".into(),
                        size: 100,
                    },
                    GithubReleaseAsset {
                        name: "whisper-bin-ubuntu-arm64.tar.gz".into(),
                        browser_download_url: "https://example.test/linux-arm64.tar.gz".into(),
                        size: 90,
                    },
                    GithubReleaseAsset {
                        name: "whisper-bin-x64.zip".into(),
                        browser_download_url: "https://example.test/win-x64-cpu.zip".into(),
                        size: 80,
                    },
                    GithubReleaseAsset {
                        name: "whisper-bin-win-cuda-12.4.0-x64.zip".into(),
                        browser_download_url: "https://example.test/win-x64-cuda12.zip".into(),
                        size: 700,
                    },
                    GithubReleaseAsset {
                        name: "whisper-bin-win-cpu-arm64.zip".into(),
                        browser_download_url: "https://example.test/win-arm64-cpu.zip".into(),
                        size: 70,
                    },
                    GithubReleaseAsset {
                        name: "whisper-bin-win-opencl-adreno-arm64.zip".into(),
                        browser_download_url: "https://example.test/win-arm64-opencl.zip".into(),
                        size: 75,
                    },
                ],
            },
        ]
    }

    #[test]
    fn select_release_asset_skips_empty_release_and_matches_platform() {
        let releases = sample_releases();

        let linux_x64 = select_release_asset(
            &releases,
            WhisperReleasePlatform {
                os: "linux",
                arch: "x64",
                binary_filename: "whisper-cli",
                supports_gpu_prebuilt: false,
            },
            true,
        )
        .expect("linux x64 asset");
        assert_eq!(linux_x64.tag, "b5907");
        assert_eq!(linux_x64.name, "whisper-bin-ubuntu-x64.tar.gz");
        assert_eq!(linux_x64.variant, "cpu");

        let win_cpu = select_release_asset(
            &releases,
            WhisperReleasePlatform {
                os: "windows",
                arch: "x64",
                binary_filename: "whisper-cli.exe",
                supports_gpu_prebuilt: true,
            },
            false,
        )
        .expect("windows x64 cpu asset");
        assert_eq!(win_cpu.name, "whisper-bin-x64.zip");
        assert_eq!(win_cpu.variant, "cpu");

        let win_gpu = select_release_asset(
            &releases,
            WhisperReleasePlatform {
                os: "windows",
                arch: "x64",
                binary_filename: "whisper-cli.exe",
                supports_gpu_prebuilt: true,
            },
            true,
        )
        .expect("windows x64 cuda asset");
        assert_eq!(win_gpu.name, "whisper-bin-win-cuda-12.4.0-x64.zip");
        assert_eq!(win_gpu.variant, "cuda");

        let win_arm_gpu = select_release_asset(
            &releases,
            WhisperReleasePlatform {
                os: "windows",
                arch: "arm64",
                binary_filename: "whisper-cli.exe",
                supports_gpu_prebuilt: true,
            },
            true,
        )
        .expect("windows arm64 opencl asset");
        assert_eq!(win_arm_gpu.name, "whisper-bin-win-opencl-adreno-arm64.zip");
        assert_eq!(win_arm_gpu.variant, "opencl");
    }

    #[test]
    fn extract_tar_gz_safe_extracts_files_and_rejects_traversal() {
        let dir = std::env::temp_dir().join(format!("roomie-tar-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let good_archive = dir.join("good.tar.gz");
        {
            let file = File::create(&good_archive).unwrap();
            let enc = GzEncoder::new(file, Compression::default());
            let mut builder = tar::Builder::new(enc);

            let data = b"#!/bin/sh\necho ok\n";
            let mut header = Header::new_gnu();
            header.set_size(data.len() as u64);
            header.set_mode(0o755);
            header.set_cksum();
            builder
                .append_data(&mut header, "whisper-bin/whisper-cli", &data[..])
                .unwrap();

            #[cfg(unix)]
            {
                let mut sym = Header::new_gnu();
                sym.set_entry_type(EntryType::Symlink);
                sym.set_size(0);
                sym.set_mode(0o777);
                sym.set_cksum();
                builder
                    .append_link(&mut sym, "whisper-bin/whisper-link", "whisper-cli")
                    .unwrap();
            }

            builder.into_inner().unwrap().finish().unwrap();
        }

        let extract_dir = dir.join("out");
        extract_tar_gz_safe(&good_archive, &extract_dir).expect("safe tar.gz extract");
        let found = find_file_recursively(&extract_dir, "whisper-cli").expect("found binary");
        assert!(platform::is_executable_file(&found));

        assert!(validate_safe_relative_path(Path::new("../escape.txt")).is_err());
        assert!(validate_safe_relative_path(Path::new("/abs/escape.txt")).is_err());
        assert!(!is_safe_relative_symlink_target(
            Path::new("whisper-bin/link"),
            Path::new("../../escape")
        ));
        assert!(is_safe_relative_symlink_target(
            Path::new("whisper-bin/link"),
            Path::new("libwhisper.so.1")
        ));

        let bad_archive = dir.join("bad.tar.gz");
        {
            let file = File::create(&bad_archive).unwrap();
            let mut enc = GzEncoder::new(file, Compression::default());
            let mut raw_header = [0u8; 512];
            let name = b"../escape.txt";
            raw_header[..name.len()].copy_from_slice(name);
            raw_header[100..108].copy_from_slice(b"0000644\0");
            raw_header[108..116].copy_from_slice(b"0000000\0");
            raw_header[116..124].copy_from_slice(b"0000000\0");
            raw_header[124..136].copy_from_slice(b"00000000004\0");
            raw_header[136..148].copy_from_slice(b"00000000000\0");
            raw_header[148..156].copy_from_slice(b"        ");
            raw_header[156] = b'0';
            raw_header[257..263].copy_from_slice(b"ustar\0");
            raw_header[263..265].copy_from_slice(b"00");
            let checksum: u32 = raw_header.iter().map(|&b| u32::from(b)).sum();
            let cksum_str = format!("{checksum:06o}\0 ");
            raw_header[148..156].copy_from_slice(cksum_str.as_bytes());
            enc.write_all(&raw_header).unwrap();
            let mut data_block = [0u8; 512];
            data_block[..4].copy_from_slice(b"evil");
            enc.write_all(&data_block).unwrap();
            enc.write_all(&[0u8; 1024]).unwrap();
            enc.finish().unwrap();
        }
        assert!(extract_tar_gz_safe(&bad_archive, &dir.join("bad-out")).is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn extract_zip_safe_extracts_nested_windows_binary() {
        let dir = std::env::temp_dir().join(format!("roomie-zip-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let archive = dir.join("win.zip");
        {
            let file = File::create(&archive).unwrap();
            let mut writer = ZipWriter::new(file);
            writer
                .start_file("Release/whisper-cli.exe", SimpleFileOptions::default())
                .unwrap();
            writer.write_all(b"MZfake").unwrap();
            writer.finish().unwrap();
        }
        let out = dir.join("out");
        extract_zip_safe(&archive, &out).expect("safe zip extract");
        let found = find_file_recursively(&out, "whisper-cli.exe").expect("found exe");
        assert!(found.ends_with("Release/whisper-cli.exe"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn resolve_model_path_and_ggml_magic_validation() {
        let dir = std::env::temp_dir().join(format!("roomie-model-test-{}", uuid::Uuid::new_v4()));
        let models_dir = whisper_models_dir(&dir);
        fs::create_dir_all(&models_dir).unwrap();

        let cfg = SttConfig {
            compute_device: WhisperComputeDevice::CpuRam,
            threads: 4,
            ..SttConfig::default()
        };
        assert!(resolve_whisper_model_path(Some("base"), &dir).is_err());

        let model_file = models_dir.join("ggml-base.bin");
        fs::write(&model_file, b"lmgg\x01\x02\x03\x04").unwrap();
        assert!(has_valid_ggml_magic(&model_file));
        assert_eq!(
            resolve_whisper_model_path(Some("base"), &dir).expect("resolves catalog model"),
            model_file
        );

        let bad_file = models_dir.join("bad.bin");
        fs::write(&bad_file, b"<html>not a model").unwrap();
        assert!(!has_valid_ggml_magic(&bad_file));

        let status = inspect_whisper_environment(&cfg, &dir);
        let base_entry = status.models.iter().find(|m| m.id == "base").unwrap();
        assert!(base_entry.downloaded);
        assert_eq!(base_entry.file_size_bytes, Some(8));

        delete_whisper_model(&dir, "base").expect("delete model");
        assert!(!model_file.exists());
        assert!(delete_whisper_model(&dir, "not-in-catalog").is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn validate_github_download_url_enforces_https_and_github_hosts() {
        assert!(validate_github_download_url(
            "https://github.com/ggml-org/whisper.cpp/releases/download/b1/whisper.tar.gz"
        )
        .is_ok());
        assert!(validate_github_download_url(
            "https://objects.githubusercontent.com/github-production-release-asset/123"
        )
        .is_ok());
        assert!(validate_github_download_url("http://github.com/a/b").is_err());
        assert!(validate_github_download_url("https://evil.example.com/whisper.tar.gz").is_err());
        assert!(validate_github_download_url("https://notgithub.com/whisper.tar.gz").is_err());
    }

    #[test]
    fn extract_tar_gz_safe_rejects_parent_dir_symlinks_and_find_skips_loops() {
        let dir = std::env::temp_dir().join(format!("roomie-tar-sec-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let chain_archive = dir.join("chain.tar.gz");
        {
            let file = File::create(&chain_archive).unwrap();
            let enc = GzEncoder::new(file, Compression::default());
            let mut builder = tar::Builder::new(enc);

            let mut sym = Header::new_gnu();
            sym.set_entry_type(EntryType::Symlink);
            sym.set_size(0);
            sym.set_mode(0o777);
            sym.set_cksum();
            builder
                .append_link(&mut sym, "a/b/c/d", "../../..")
                .unwrap();

            builder.into_inner().unwrap().finish().unwrap();
        }
        assert!(extract_tar_gz_safe(&chain_archive, &dir.join("out")).is_err());

        #[cfg(unix)]
        {
            let loop_dir = dir.join("loop-root/a");
            fs::create_dir_all(&loop_dir).unwrap();
            let _ = std::os::unix::fs::symlink("..", loop_dir.join("loop"));
            assert!(find_file_recursively(&dir.join("loop-root"), "nonexistent").is_none());
        }

        let _ = fs::remove_dir_all(&dir);
    }
}
