use std::path::Path;

use crate::context::{
    default_cwd, resolve_file_in_cwd, scan_secrets, search_paths_in_cwd, PathMatch, SecretFinding,
};
use crate::error::AppResult;

#[tauri::command]
pub fn context_default_cwd() -> AppResult<String> {
    Ok(default_cwd()?.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn context_search_paths(cwd: String, query: String) -> AppResult<Vec<PathMatch>> {
    search_paths_in_cwd(Path::new(&cwd), &query, Some(40))
}

#[tauri::command]
pub fn context_resolve_file_in_cwd(
    cwd: String,
    name_or_path: String,
    size_bytes: Option<u64>,
) -> AppResult<Option<PathMatch>> {
    resolve_file_in_cwd(Path::new(&cwd), &name_or_path, size_bytes)
}

#[tauri::command]
pub fn context_scan_secrets(text: String) -> Vec<SecretFinding> {
    scan_secrets(&text)
}
