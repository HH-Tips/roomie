//! Schema e repository SQLite per i metadati e lo storico chat di `roomie` (`roomie.db`).
//!
//! Invariante di sicurezza: nessun segreto o API key in chiaro deve mai essere
//! memorizzato in `roomie.db`. I segreti vivono solo nel keyring OS (`roomie`).

use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::AppResult;

/// Risultato di una ricerca full-text (FTS5) nello storico conversazioni.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HistorySearchHit {
    pub session_id: String,
    pub message_id: Option<String>,
    pub snippet: String,
}

/// Voce di working directory (`cwd`) recente o fissata in `roomie.db`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecentCwdEntry {
    pub path: String,
    pub last_used_at: i64,
    pub pinned: bool,
}

/// Regola permesso persistita per `(harness_id, tool_kind)` in `roomie.db`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PermissionRuleEntry {
    pub harness_id: String,
    pub tool_kind: String,
    pub decision: String,
    pub updated_at: i64,
}

/// Schema DDL canonico per `roomie.db`.
pub const SCHEMA_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    harness_id TEXT NOT NULL,
    title TEXT NOT NULL,
    cwd TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0,
    unread INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    timestamp TEXT NOT NULL,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS recent_cwds (
    path TEXT PRIMARY KEY,
    last_used_at INTEGER NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS permission_rules (
    harness_id TEXT NOT NULL,
    tool_kind TEXT NOT NULL,
    decision TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (harness_id, tool_kind)
);

CREATE TABLE IF NOT EXISTS chat_sessions (
    id TEXT PRIMARY KEY,
    sort_order INTEGER NOT NULL,
    group_label TEXT NOT NULL,
    title TEXT NOT NULL,
    meta TEXT NOT NULL,
    harness_id TEXT NOT NULL,
    model_id TEXT NOT NULL,
    cwd TEXT NOT NULL,
    unread INTEGER NOT NULL DEFAULT 0,
    screen_capture_enabled INTEGER NOT NULL DEFAULT 0,
    acp_session_ids_json TEXT,
    context_dirty_harnesses_json TEXT,
    extra_json TEXT NOT NULL,
    content_hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    thought TEXT,
    error TEXT,
    timestamp TEXT NOT NULL,
    extra_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_session_seq
    ON chat_messages(session_id, seq);

CREATE VIRTUAL TABLE IF NOT EXISTS chat_messages_fts USING fts5(
    session_id UNINDEXED,
    message_id UNINDEXED,
    title,
    content,
    thought
);
"#;

#[cfg(feature = "sqlite")]
fn initialized_db_paths() -> &'static std::sync::Mutex<std::collections::HashSet<std::path::PathBuf>> {
    static CACHE: std::sync::OnceLock<std::sync::Mutex<std::collections::HashSet<std::path::PathBuf>>> =
        std::sync::OnceLock::new();
    CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashSet::new()))
}

/// Inizializza `roomie.db` quando la feature Cargo `sqlite` è abilitata.
#[cfg(feature = "sqlite")]
pub fn initialize_db(db_path: &Path) -> AppResult<rusqlite::Connection> {
    let has_non_empty_file = db_path.metadata().map(|m| m.len() > 0).unwrap_or(false);
    let cache_key = if has_non_empty_file {
        db_path
            .canonicalize()
            .unwrap_or_else(|_| db_path.to_path_buf())
    } else {
        db_path.to_path_buf()
    };
    let already_initialized = has_non_empty_file
        && initialized_db_paths()
            .lock()
            .map(|set| set.contains(&cache_key))
            .unwrap_or(false);

    if already_initialized {
        let conn = rusqlite::Connection::open(db_path).map_err(|e| {
            crate::error::AppError::Storage(format!("apertura roomie.db fallita: {e}"))
        })?;
        conn.execute_batch(
            "PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;",
        )
        .map_err(|e| {
            crate::error::AppError::Storage(format!("configurazione pragma roomie.db fallita: {e}"))
        })?;
        return Ok(conn);
    }

    if let Some(parent) = db_path.parent() {
        std::fs::create_dir_all(parent)?;
        crate::platform::restrict_private_dir_permissions(parent);
    }
    let conn = rusqlite::Connection::open(db_path)
        .map_err(|e| crate::error::AppError::Storage(format!("apertura roomie.db fallita: {e}")))?;
    crate::platform::restrict_private_file_permissions(db_path);
    conn.execute_batch("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;")
        .map_err(|e| crate::error::AppError::Storage(format!("configurazione pragma roomie.db fallita: {e}")))?;
    conn.execute_batch(SCHEMA_SQL)
        .map_err(|e| crate::error::AppError::Storage(format!("inizializzazione schema fallita: {e}")))?;
    let canon = db_path
        .canonicalize()
        .unwrap_or_else(|_| db_path.to_path_buf());
    if let Ok(mut set) = initialized_db_paths().lock() {
        set.insert(canon);
    }
    Ok(conn)
}

#[cfg(not(feature = "sqlite"))]
pub fn initialize_db(db_path: &Path) -> AppResult<()> {
    if let Some(parent) = db_path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    Ok(())
}

#[cfg(feature = "sqlite")]
fn fnv1a_64_hex(bytes: &[u8]) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        hash ^= u64::from(b);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

#[cfg(feature = "sqlite")]
fn split_session_fields(item: &Value) -> Option<(String, &serde_json::Map<String, Value>)> {
    let obj = item.as_object()?;
    let id = obj.get("id").and_then(Value::as_str)?.trim().to_string();
    if id.is_empty() {
        return None;
    }
    Some((id, obj))
}

#[cfg(feature = "sqlite")]
fn build_session_extra_json(obj: &serde_json::Map<String, Value>) -> String {
    let mut extra = serde_json::Map::new();
    for (k, v) in obj {
        match k.as_str() {
            "id" | "group" | "title" | "meta" | "harnessId" | "modelId" | "cwd" | "unread"
            | "screenCaptureEnabled" | "acpSessionIds" | "contextDirtyHarnesses" | "messages" => {}
            _ => {
                extra.insert(k.clone(), v.clone());
            }
        }
    }
    serde_json::to_string(&extra).unwrap_or_else(|_| "{}".to_string())
}

#[cfg(feature = "sqlite")]
fn build_message_extra_json(obj: &serde_json::Map<String, Value>) -> String {
    let mut extra = serde_json::Map::new();
    for (k, v) in obj {
        match k.as_str() {
            "id" | "role" | "content" | "thought" | "error" | "timestamp" => {}
            _ => {
                extra.insert(k.clone(), v.clone());
            }
        }
    }
    serde_json::to_string(&extra).unwrap_or_else(|_| "{}".to_string())
}

/// Carica lo storico chat da `roomie.db`, migrando automaticamente `history.json` legacy
/// se il database è vuoto e il file JSON esiste.
#[cfg(feature = "sqlite")]
pub fn load_history_sqlite(
    db_path: &Path,
    legacy_json_path: Option<&Path>,
) -> AppResult<Vec<Value>> {
    let conn = initialize_db(db_path)?;

    let existing_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM chat_sessions", [], |row| row.get(0))
        .unwrap_or(0);

    if existing_count == 0 {
        if let Some(json_path) = legacy_json_path {
            if json_path.exists() {
                if let Ok(legacy_items) = crate::storage::load_history_json(json_path) {
                    if !legacy_items.is_empty() {
                        save_history_with_conn(&conn, &legacy_items)?;
                        let bak_path = json_path.with_file_name("history.json.migrated.bak");
                        let _ = std::fs::rename(json_path, bak_path);
                    }
                }
            }
        }
    }

    let mut sessions_stmt = conn
        .prepare(
            "SELECT id, group_label, title, meta, harness_id, model_id, cwd, unread, \
             screen_capture_enabled, acp_session_ids_json, context_dirty_harnesses_json, extra_json \
             FROM chat_sessions ORDER BY sort_order ASC",
        )
        .map_err(|e| crate::error::AppError::Storage(format!("query chat_sessions fallita: {e}")))?;

    let mut rows: Vec<(String, serde_json::Map<String, Value>)> = Vec::new();
    let iter = sessions_stmt
        .query_map([], |row| {
            let id: String = row.get(0)?;
            let group_label: String = row.get(1)?;
            let title: String = row.get(2)?;
            let meta: String = row.get(3)?;
            let harness_id: String = row.get(4)?;
            let model_id: String = row.get(5)?;
            let cwd: String = row.get(6)?;
            let unread: i64 = row.get(7)?;
            let screen_capture: i64 = row.get(8)?;
            let acp_ids_json: Option<String> = row.get(9)?;
            let dirty_json: Option<String> = row.get(10)?;
            let extra_json: String = row.get(11)?;

            let mut obj = serde_json::from_str::<serde_json::Map<String, Value>>(&extra_json)
                .unwrap_or_default();
            obj.insert("id".into(), Value::String(id.clone()));
            obj.insert("group".into(), Value::String(group_label));
            obj.insert("title".into(), Value::String(title));
            obj.insert("meta".into(), Value::String(meta));
            obj.insert("harnessId".into(), Value::String(harness_id));
            obj.insert("modelId".into(), Value::String(model_id));
            obj.insert("cwd".into(), Value::String(cwd));
            if unread != 0 {
                obj.insert("unread".into(), Value::Bool(true));
            }
            if screen_capture != 0 {
                obj.insert("screenCaptureEnabled".into(), Value::Bool(true));
            }
            if let Some(raw) = acp_ids_json {
                if let Ok(parsed) = serde_json::from_str::<Value>(&raw) {
                    obj.insert("acpSessionIds".into(), parsed);
                }
            }
            if let Some(raw) = dirty_json {
                if let Ok(parsed) = serde_json::from_str::<Value>(&raw) {
                    obj.insert("contextDirtyHarnesses".into(), parsed);
                }
            }
            Ok((id, obj))
        })
        .map_err(|e| crate::error::AppError::Storage(format!("lettura chat_sessions fallita: {e}")))?;

    for row in iter {
        rows.push(row.map_err(|e| {
            crate::error::AppError::Storage(format!("decodifica chat_sessions fallita: {e}"))
        })?);
    }

    let mut msg_stmt = conn
        .prepare(
            "SELECT id, role, content, thought, error, timestamp, extra_json \
             FROM chat_messages WHERE session_id = ?1 ORDER BY seq ASC",
        )
        .map_err(|e| crate::error::AppError::Storage(format!("query chat_messages fallita: {e}")))?;

    let mut result = Vec::with_capacity(rows.len());
    for (session_id, mut session_obj) in rows {
        let mut messages: Vec<Value> = Vec::new();
        let msg_iter = msg_stmt
            .query_map([&session_id], |row| {
                let id: String = row.get(0)?;
                let role: String = row.get(1)?;
                let content: String = row.get(2)?;
                let thought: Option<String> = row.get(3)?;
                let error: Option<String> = row.get(4)?;
                let timestamp: String = row.get(5)?;
                let extra_json: String = row.get(6)?;

                let mut m_obj = serde_json::from_str::<serde_json::Map<String, Value>>(&extra_json)
                    .unwrap_or_default();
                m_obj.insert("id".into(), Value::String(id));
                m_obj.insert("role".into(), Value::String(role));
                m_obj.insert("content".into(), Value::String(content));
                if let Some(th) = thought {
                    m_obj.insert("thought".into(), Value::String(th));
                }
                if let Some(er) = error {
                    m_obj.insert("error".into(), Value::String(er));
                }
                m_obj.insert("timestamp".into(), Value::String(timestamp));
                Ok(Value::Object(m_obj))
            })
            .map_err(|e| {
                crate::error::AppError::Storage(format!("lettura chat_messages fallita: {e}"))
            })?;

        for msg in msg_iter {
            messages.push(msg.map_err(|e| {
                crate::error::AppError::Storage(format!("decodifica chat_messages fallita: {e}"))
            })?);
        }
        session_obj.insert("messages".into(), Value::Array(messages));
        result.push(Value::Object(session_obj));
    }

    Ok(result)
}

#[cfg(feature = "sqlite")]
fn save_history_with_conn(conn: &rusqlite::Connection, items: &[Value]) -> AppResult<()> {
    use std::collections::{HashMap, HashSet};

    let mut existing: HashMap<String, (i64, String)> = HashMap::new();
    {
        let mut stmt = conn
            .prepare("SELECT id, sort_order, content_hash FROM chat_sessions")
            .map_err(|e| {
                crate::error::AppError::Storage(format!("lettura hash chat_sessions fallita: {e}"))
            })?;
        let iter = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    (row.get::<_, i64>(1)?, row.get::<_, String>(2)?),
                ))
            })
            .map_err(|e| {
                crate::error::AppError::Storage(format!("scan hash chat_sessions fallita: {e}"))
            })?;
        for pair in iter {
            let (id, meta) = pair.map_err(|e| {
                crate::error::AppError::Storage(format!("decodifica hash chat_sessions fallita: {e}"))
            })?;
            existing.insert(id, meta);
        }
    }

    let tx = conn
        .unchecked_transaction()
        .map_err(|e| crate::error::AppError::Storage(format!("avvio transazione roomie.db fallito: {e}")))?;

    let mut incoming_ids: HashSet<String> = HashSet::new();

    for (idx, item) in items.iter().enumerate() {
        let Some((session_id, obj)) = split_session_fields(item) else {
            continue;
        };
        let sort_order = idx as i64;
        incoming_ids.insert(session_id.clone());

        let serialized = serde_json::to_vec(item).unwrap_or_default();
        let hash = fnv1a_64_hex(&serialized);

        if let Some((prev_order, prev_hash)) = existing.get(&session_id) {
            if prev_hash == &hash {
                if *prev_order != sort_order {
                    tx.execute(
                        "UPDATE chat_sessions SET sort_order = ?1 WHERE id = ?2",
                        rusqlite::params![sort_order, session_id],
                    )
                    .map_err(|e| {
                        crate::error::AppError::Storage(format!("aggiornamento ordine sessione fallito: {e}"))
                    })?;
                }
                continue;
            }
        }

        let group_label = obj
            .get("group")
            .and_then(Value::as_str)
            .unwrap_or("Oggi");
        let title = obj.get("title").and_then(Value::as_str).unwrap_or("");
        let meta = obj.get("meta").and_then(Value::as_str).unwrap_or("");
        let harness_id = obj
            .get("harnessId")
            .and_then(Value::as_str)
            .unwrap_or("");
        let model_id = obj.get("modelId").and_then(Value::as_str).unwrap_or("");
        let cwd = obj.get("cwd").and_then(Value::as_str).unwrap_or("");
        let unread = i64::from(obj.get("unread").and_then(Value::as_bool).unwrap_or(false));
        let screen_capture = i64::from(
            obj.get("screenCaptureEnabled")
                .and_then(Value::as_bool)
                .unwrap_or(false),
        );
        let acp_ids_json = obj
            .get("acpSessionIds")
            .and_then(|v| serde_json::to_string(v).ok());
        let dirty_json = obj
            .get("contextDirtyHarnesses")
            .and_then(|v| serde_json::to_string(v).ok());
        let extra_json = build_session_extra_json(obj);

        tx.execute(
            "INSERT OR REPLACE INTO chat_sessions \
             (id, sort_order, group_label, title, meta, harness_id, model_id, cwd, unread, \
              screen_capture_enabled, acp_session_ids_json, context_dirty_harnesses_json, extra_json, content_hash) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
            rusqlite::params![
                session_id,
                sort_order,
                group_label,
                title,
                meta,
                harness_id,
                model_id,
                cwd,
                unread,
                screen_capture,
                acp_ids_json,
                dirty_json,
                extra_json,
                hash,
            ],
        )
        .map_err(|e| crate::error::AppError::Storage(format!("salvataggio chat_sessions fallito: {e}")))?;

        tx.execute(
            "DELETE FROM chat_messages WHERE session_id = ?1",
            rusqlite::params![session_id],
        )
        .map_err(|e| crate::error::AppError::Storage(format!("pulizia chat_messages fallita: {e}")))?;
        tx.execute(
            "DELETE FROM chat_messages_fts WHERE session_id = ?1",
            rusqlite::params![session_id],
        )
        .map_err(|e| crate::error::AppError::Storage(format!("pulizia chat_messages_fts fallita: {e}")))?;

        if let Some(messages) = obj.get("messages").and_then(Value::as_array) {
            let mut insert_msg = tx
                .prepare(
                    "INSERT OR REPLACE INTO chat_messages \
                     (id, session_id, seq, role, content, thought, error, timestamp, extra_json) \
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                )
                .map_err(|e| {
                    crate::error::AppError::Storage(format!("prepare insert chat_messages fallito: {e}"))
                })?;
            let mut insert_fts = tx
                .prepare(
                    "INSERT INTO chat_messages_fts (session_id, message_id, title, content, thought) \
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                )
                .map_err(|e| {
                    crate::error::AppError::Storage(format!("prepare insert chat_messages_fts fallito: {e}"))
                })?;

            for (seq, msg) in messages.iter().enumerate() {
                let Some(m_obj) = msg.as_object() else {
                    continue;
                };
                let msg_id = m_obj
                    .get("id")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
                    .unwrap_or_else(|| format!("{session_id}-m-{seq}"));
                let role = m_obj.get("role").and_then(Value::as_str).unwrap_or("assistant");
                let content = m_obj.get("content").and_then(Value::as_str).unwrap_or("");
                let thought = m_obj.get("thought").and_then(Value::as_str);
                let error = m_obj.get("error").and_then(Value::as_str);
                let timestamp = m_obj.get("timestamp").and_then(Value::as_str).unwrap_or("");
                let m_extra = build_message_extra_json(m_obj);

                insert_msg
                    .execute(rusqlite::params![
                        msg_id,
                        session_id,
                        seq as i64,
                        role,
                        content,
                        thought,
                        error,
                        timestamp,
                        m_extra,
                    ])
                    .map_err(|e| {
                        crate::error::AppError::Storage(format!("insert chat_messages fallito: {e}"))
                    })?;

                insert_fts
                    .execute(rusqlite::params![
                        session_id,
                        msg_id,
                        title,
                        content,
                        thought.unwrap_or(""),
                    ])
                    .map_err(|e| {
                        crate::error::AppError::Storage(format!("insert chat_messages_fts fallito: {e}"))
                    })?;
            }
        }
    }

    for stale_id in existing.keys() {
        if !incoming_ids.contains(stale_id) {
            tx.execute(
                "DELETE FROM chat_sessions WHERE id = ?1",
                rusqlite::params![stale_id],
            )
            .map_err(|e| {
                crate::error::AppError::Storage(format!("rimozione chat_sessions obsoleta fallita: {e}"))
            })?;
            tx.execute(
                "DELETE FROM chat_messages_fts WHERE session_id = ?1",
                rusqlite::params![stale_id],
            )
            .map_err(|e| {
                crate::error::AppError::Storage(format!("rimozione chat_messages_fts obsoleta fallita: {e}"))
            })?;
        }
    }

    tx.commit()
        .map_err(|e| crate::error::AppError::Storage(format!("commit roomie.db fallito: {e}")))?;
    Ok(())
}

/// Salva in modo incrementale lo storico chat in `roomie.db` (salta le sessioni invariate via hash).
#[cfg(feature = "sqlite")]
pub fn save_history_sqlite(db_path: &Path, items: &[Value]) -> AppResult<()> {
    let conn = initialize_db(db_path)?;
    save_history_with_conn(&conn, items)
}

#[cfg(feature = "sqlite")]
fn build_fts5_query(raw: &str) -> Option<String> {
    let tokens: Vec<String> = raw
        .split(|c: char| !c.is_alphanumeric() && c != '_')
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .take(16)
        .map(|t| format!("\"{}\"*", t.replace('"', "")))
        .collect();
    if tokens.is_empty() {
        None
    } else {
        Some(tokens.join(" AND "))
    }
}

#[cfg(feature = "sqlite")]
fn escape_like_pattern(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        if matches!(ch, '%' | '_' | '\\') {
            out.push('\\');
        }
        out.push(ch);
    }
    out
}

/// Esegue una ricerca full-text (FTS5) sui messaggi e metadati in `roomie.db`.
#[cfg(feature = "sqlite")]
pub fn search_history_sqlite(
    db_path: &Path,
    query: &str,
    limit: usize,
) -> AppResult<Vec<HistorySearchHit>> {
    use std::collections::HashSet;

    let trimmed = query.trim();
    if trimmed.is_empty() || limit == 0 {
        return Ok(Vec::new());
    }
    let conn = initialize_db(db_path)?;
    let mut hits: Vec<HistorySearchHit> = Vec::new();
    let mut seen_sessions: HashSet<String> = HashSet::new();

    if let Some(fts_query) = build_fts5_query(trimmed) {
        if let Ok(mut stmt) = conn.prepare(
            "SELECT session_id, message_id, snippet(chat_messages_fts, 3, '', '', '…', 18), \
             snippet(chat_messages_fts, 4, '', '', '…', 18) \
             FROM chat_messages_fts WHERE chat_messages_fts MATCH ?1 \
             ORDER BY bm25(chat_messages_fts) LIMIT ?2",
        ) {
            let fetch_limit = (limit * 4) as i64;
            if let Ok(iter) = stmt.query_map(rusqlite::params![fts_query, fetch_limit], |row| {
                let session_id: String = row.get(0)?;
                let message_id: String = row.get(1)?;
                let content_snippet: String = row.get(2)?;
                let thought_snippet: String = row.get(3)?;
                let snippet = if !content_snippet.trim().is_empty() {
                    content_snippet
                } else {
                    thought_snippet
                };
                Ok(HistorySearchHit {
                    session_id,
                    message_id: Some(message_id),
                    snippet,
                })
            }) {
                for row in iter.flatten() {
                    if seen_sessions.insert(row.session_id.clone()) {
                        hits.push(row);
                        if hits.len() >= limit {
                            return Ok(hits);
                        }
                    }
                }
            }
        }
    }

    let like_pattern = format!("%{}%", escape_like_pattern(&trimmed.to_lowercase()));
    let remaining = (limit - hits.len()) as i64;
    if remaining > 0 {
        if let Ok(mut stmt) = conn.prepare(
            "SELECT id, title FROM chat_sessions \
             WHERE lower(title) LIKE ?1 ESCAPE '\\' OR lower(harness_id) LIKE ?1 ESCAPE '\\' OR lower(model_id) LIKE ?1 ESCAPE '\\' \
             ORDER BY sort_order ASC LIMIT ?2",
        ) {
            if let Ok(iter) = stmt.query_map(rusqlite::params![like_pattern, remaining * 2], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            }) {
                for (session_id, title) in iter.flatten() {
                    if seen_sessions.insert(session_id.clone()) {
                        hits.push(HistorySearchHit {
                            session_id,
                            message_id: None,
                            snippet: title,
                        });
                        if hits.len() >= limit {
                            break;
                        }
                    }
                }
            }
        }
    }

    Ok(hits)
}

#[cfg(not(feature = "sqlite"))]
pub fn load_history_sqlite(
    _db_path: &Path,
    legacy_json_path: Option<&Path>,
) -> AppResult<Vec<Value>> {
    match legacy_json_path {
        Some(path) => crate::storage::load_history_json(path),
        None => Ok(Vec::new()),
    }
}

#[cfg(not(feature = "sqlite"))]
pub fn save_history_sqlite(_db_path: &Path, _items: &[Value]) -> AppResult<()> {
    Ok(())
}

#[cfg(not(feature = "sqlite"))]
pub fn search_history_sqlite(
    _db_path: &Path,
    _query: &str,
    _limit: usize,
) -> AppResult<Vec<HistorySearchHit>> {
    Ok(Vec::new())
}

#[cfg(feature = "sqlite")]
pub fn list_recent_cwds_sqlite(db_path: &Path, limit: usize) -> AppResult<Vec<RecentCwdEntry>> {
    let conn = initialize_db(db_path)?;
    let mut stmt = conn
        .prepare(
            "SELECT path, last_used_at, pinned FROM recent_cwds \
             ORDER BY pinned DESC, last_used_at DESC LIMIT ?1",
        )
        .map_err(|e| crate::error::AppError::Storage(format!("query recent_cwds fallita: {e}")))?;
    let iter = stmt
        .query_map([limit as i64], |row| {
            Ok(RecentCwdEntry {
                path: row.get(0)?,
                last_used_at: row.get(1)?,
                pinned: row.get::<_, i64>(2)? != 0,
            })
        })
        .map_err(|e| crate::error::AppError::Storage(format!("lettura recent_cwds fallita: {e}")))?;
    let mut out = Vec::new();
    for row in iter {
        out.push(row.map_err(|e| {
            crate::error::AppError::Storage(format!("decodifica recent_cwds fallita: {e}"))
        })?);
    }
    Ok(out)
}

#[cfg(feature = "sqlite")]
pub fn record_recent_cwd_sqlite(
    db_path: &Path,
    path: &str,
    now_ts: i64,
    max_unpinned: usize,
) -> AppResult<Vec<RecentCwdEntry>> {
    let conn = initialize_db(db_path)?;
    conn.execute(
        "INSERT INTO recent_cwds (path, last_used_at, pinned) VALUES (?1, ?2, 0) \
         ON CONFLICT(path) DO UPDATE SET last_used_at = excluded.last_used_at",
        rusqlite::params![path, now_ts],
    )
    .map_err(|e| crate::error::AppError::Storage(format!("salvataggio recent_cwds fallito: {e}")))?;
    conn.execute(
        "DELETE FROM recent_cwds WHERE pinned = 0 AND path NOT IN (\
             SELECT path FROM recent_cwds WHERE pinned = 0 ORDER BY last_used_at DESC LIMIT ?1\
         )",
        rusqlite::params![max_unpinned as i64],
    )
    .map_err(|e| crate::error::AppError::Storage(format!("pulizia recent_cwds fallita: {e}")))?;
    list_recent_cwds_sqlite(db_path, 40)
}

#[cfg(feature = "sqlite")]
pub fn set_recent_cwd_pinned_sqlite(
    db_path: &Path,
    path: &str,
    pinned: bool,
    now_ts: i64,
) -> AppResult<Vec<RecentCwdEntry>> {
    let conn = initialize_db(db_path)?;
    conn.execute(
        "INSERT INTO recent_cwds (path, last_used_at, pinned) VALUES (?1, ?2, ?3) \
         ON CONFLICT(path) DO UPDATE SET pinned = excluded.pinned, last_used_at = excluded.last_used_at",
        rusqlite::params![path, now_ts, i64::from(pinned)],
    )
    .map_err(|e| crate::error::AppError::Storage(format!("aggiornamento pin recent_cwds fallito: {e}")))?;
    list_recent_cwds_sqlite(db_path, 40)
}

#[cfg(feature = "sqlite")]
pub fn unpin_recent_cwd_sqlite(db_path: &Path, path: &str) -> AppResult<Vec<RecentCwdEntry>> {
    let conn = initialize_db(db_path)?;
    conn.execute(
        "UPDATE recent_cwds SET pinned = 0 WHERE path = ?1",
        rusqlite::params![path],
    )
    .map_err(|e| crate::error::AppError::Storage(format!("rimozione pin recent_cwds fallita: {e}")))?;
    list_recent_cwds_sqlite(db_path, 40)
}

#[cfg(feature = "sqlite")]
pub fn remove_recent_cwd_sqlite(db_path: &Path, path: &str) -> AppResult<Vec<RecentCwdEntry>> {
    let conn = initialize_db(db_path)?;
    conn.execute(
        "DELETE FROM recent_cwds WHERE path = ?1",
        rusqlite::params![path],
    )
    .map_err(|e| crate::error::AppError::Storage(format!("rimozione recent_cwds fallita: {e}")))?;
    list_recent_cwds_sqlite(db_path, 40)
}

#[cfg(not(feature = "sqlite"))]
pub fn list_recent_cwds_sqlite(_db_path: &Path, _limit: usize) -> AppResult<Vec<RecentCwdEntry>> {
    Ok(Vec::new())
}

#[cfg(not(feature = "sqlite"))]
pub fn record_recent_cwd_sqlite(
    _db_path: &Path,
    _path: &str,
    _now_ts: i64,
    _max_unpinned: usize,
) -> AppResult<Vec<RecentCwdEntry>> {
    Ok(Vec::new())
}

#[cfg(not(feature = "sqlite"))]
pub fn set_recent_cwd_pinned_sqlite(
    _db_path: &Path,
    _path: &str,
    _pinned: bool,
    _now_ts: i64,
) -> AppResult<Vec<RecentCwdEntry>> {
    Ok(Vec::new())
}

#[cfg(not(feature = "sqlite"))]
pub fn unpin_recent_cwd_sqlite(_db_path: &Path, _path: &str) -> AppResult<Vec<RecentCwdEntry>> {
    Ok(Vec::new())
}

#[cfg(not(feature = "sqlite"))]
pub fn remove_recent_cwd_sqlite(_db_path: &Path, _path: &str) -> AppResult<Vec<RecentCwdEntry>> {
    Ok(Vec::new())
}

#[cfg(feature = "sqlite")]
pub fn list_permission_rules_sqlite(db_path: &Path) -> AppResult<Vec<PermissionRuleEntry>> {
    let conn = initialize_db(db_path)?;
    let mut stmt = conn
        .prepare(
            "SELECT harness_id, tool_kind, decision, updated_at FROM permission_rules \
             ORDER BY updated_at DESC",
        )
        .map_err(|e| crate::error::AppError::Storage(format!("query permission_rules fallita: {e}")))?;
    let iter = stmt
        .query_map([], |row| {
            Ok(PermissionRuleEntry {
                harness_id: row.get(0)?,
                tool_kind: row.get(1)?,
                decision: row.get(2)?,
                updated_at: row.get(3)?,
            })
        })
        .map_err(|e| crate::error::AppError::Storage(format!("lettura permission_rules fallita: {e}")))?;
    let mut out = Vec::new();
    for row in iter {
        out.push(row.map_err(|e| {
            crate::error::AppError::Storage(format!("decodifica permission_rules fallita: {e}"))
        })?);
    }
    Ok(out)
}

#[cfg(feature = "sqlite")]
pub fn upsert_permission_rule_sqlite(
    db_path: &Path,
    harness_id: &str,
    tool_kind: &str,
    decision: &str,
    now_ts: i64,
) -> AppResult<Vec<PermissionRuleEntry>> {
    let conn = initialize_db(db_path)?;
    conn.execute(
        "INSERT INTO permission_rules (harness_id, tool_kind, decision, updated_at) \
         VALUES (?1, ?2, ?3, ?4) \
         ON CONFLICT(harness_id, tool_kind) DO UPDATE SET decision = excluded.decision, updated_at = excluded.updated_at",
        rusqlite::params![harness_id, tool_kind, decision, now_ts],
    )
    .map_err(|e| crate::error::AppError::Storage(format!("salvataggio permission_rules fallito: {e}")))?;
    list_permission_rules_sqlite(db_path)
}

#[cfg(feature = "sqlite")]
pub fn delete_permission_rule_sqlite(
    db_path: &Path,
    harness_id: &str,
    tool_kind: &str,
) -> AppResult<Vec<PermissionRuleEntry>> {
    let conn = initialize_db(db_path)?;
    conn.execute(
        "DELETE FROM permission_rules WHERE harness_id = ?1 AND tool_kind = ?2",
        rusqlite::params![harness_id, tool_kind],
    )
    .map_err(|e| crate::error::AppError::Storage(format!("rimozione permission_rules fallita: {e}")))?;
    list_permission_rules_sqlite(db_path)
}

#[cfg(feature = "sqlite")]
pub fn clear_permission_rules_sqlite(db_path: &Path) -> AppResult<()> {
    let conn = initialize_db(db_path)?;
    conn.execute("DELETE FROM permission_rules", [])
        .map_err(|e| crate::error::AppError::Storage(format!("pulizia permission_rules fallita: {e}")))?;
    Ok(())
}

#[cfg(not(feature = "sqlite"))]
pub fn list_permission_rules_sqlite(_db_path: &Path) -> AppResult<Vec<PermissionRuleEntry>> {
    Ok(Vec::new())
}

#[cfg(not(feature = "sqlite"))]
pub fn upsert_permission_rule_sqlite(
    _db_path: &Path,
    _harness_id: &str,
    _tool_kind: &str,
    _decision: &str,
    _now_ts: i64,
) -> AppResult<Vec<PermissionRuleEntry>> {
    Ok(Vec::new())
}

#[cfg(not(feature = "sqlite"))]
pub fn delete_permission_rule_sqlite(
    _db_path: &Path,
    _harness_id: &str,
    _tool_kind: &str,
) -> AppResult<Vec<PermissionRuleEntry>> {
    Ok(Vec::new())
}

#[cfg(not(feature = "sqlite"))]
pub fn clear_permission_rules_sqlite(_db_path: &Path) -> AppResult<()> {
    Ok(())
}

#[cfg(all(test, feature = "sqlite"))]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn sqlite_roundtrip_and_incremental_update_and_delete() {
        let dir = std::env::temp_dir().join(format!(
            "roomie-sqlite-hist-{}",
            uuid::Uuid::new_v4()
        ));
        let db_path = dir.join("roomie.db");

        let s1 = json!({
            "id": "s-1",
            "group": "Oggi",
            "title": "Alpha refactor",
            "meta": "opencode · 2 messaggi",
            "harnessId": "opencode",
            "modelId": "gpt-5",
            "cwd": "/home/user/proj",
            "screenCaptureEnabled": true,
            "acpSessionIds": { "opencode": "acp-1" },
            "contextDirtyHarnesses": ["agy"],
            "customSessionField": "keep-me",
            "messages": [
                {
                    "id": "m-1",
                    "role": "user",
                    "content": "Fix the authentication race condition",
                    "timestamp": "Tu · 10:00",
                    "replyTo": { "messageId": "m-0", "role": "assistant", "excerpt": "prev" }
                },
                {
                    "id": "m-2",
                    "role": "assistant",
                    "content": "Done patching mutex ordering.",
                    "thought": "Checked lock hierarchy for deadlock safety",
                    "timestamp": "opencode · 10:01"
                }
            ]
        });
        let s2 = json!({
            "id": "s-2",
            "group": "Ieri",
            "title": "Beta docs",
            "meta": "agy · 1 messaggi",
            "harnessId": "agy",
            "modelId": "gemini",
            "cwd": "/home/user/docs",
            "messages": [
                {
                    "id": "m-3",
                    "role": "user",
                    "content": "Write deployment checklist for Wayland",
                    "timestamp": "Tu · 09:00"
                }
            ]
        });

        save_history_sqlite(&db_path, &[s1.clone(), s2.clone()]).expect("save");
        let loaded = load_history_sqlite(&db_path, None).expect("load");
        assert_eq!(loaded.len(), 2);
        assert_eq!(loaded[0]["id"], "s-1");
        assert_eq!(loaded[0]["customSessionField"], "keep-me");
        assert_eq!(loaded[0]["screenCaptureEnabled"], true);
        assert_eq!(loaded[0]["acpSessionIds"]["opencode"], "acp-1");
        assert_eq!(loaded[0]["messages"][0]["replyTo"]["messageId"], "m-0");
        assert_eq!(
            loaded[0]["messages"][1]["thought"],
            "Checked lock hierarchy for deadlock safety"
        );

        // FTS5 search on message content, thought, and punctuation-heavy query
        let hits = search_history_sqlite(&db_path, "authentication race", 10).expect("fts");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].session_id, "s-1");

        let thought_hits = search_history_sqlite(&db_path, "deadlock-safety:", 10).expect("fts punct");
        assert_eq!(thought_hits.len(), 1);
        assert_eq!(thought_hits[0].session_id, "s-1");

        // Reorder and delete s-2
        save_history_sqlite(&db_path, &[s1]).expect("delete s-2");
        let after_delete = load_history_sqlite(&db_path, None).expect("load after delete");
        assert_eq!(after_delete.len(), 1);
        assert!(search_history_sqlite(&db_path, "Wayland", 10)
            .expect("fts after delete")
            .is_empty());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn sqlite_migrates_legacy_history_json_and_creates_backup() {
        let dir = std::env::temp_dir().join(format!(
            "roomie-sqlite-migrate-{}",
            uuid::Uuid::new_v4()
        ));
        let _ = std::fs::create_dir_all(&dir);
        let json_path = dir.join("history.json");
        let db_path = dir.join("roomie.db");

        let legacy = vec![json!({
            "id": "legacy-1",
            "group": "Oggi",
            "title": "Legacy chat",
            "meta": "opencode · 1 messaggi",
            "harnessId": "opencode",
            "modelId": "claude",
            "cwd": "/tmp",
            "messages": [{
                "id": "lm-1",
                "role": "user",
                "content": "Migrated from JSON successfully",
                "timestamp": "Tu · 08:00"
            }]
        })];
        crate::storage::save_history_json(&json_path, &legacy).expect("write legacy json");

        let loaded = load_history_sqlite(&db_path, Some(&json_path)).expect("migrate");
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0]["id"], "legacy-1");
        assert!(!json_path.exists());
        assert!(dir.join("history.json.migrated.bak").exists());

        let hits = search_history_sqlite(&db_path, "Migrated", 10).expect("search migrated");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].session_id, "legacy-1");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn recent_cwds_supports_ordering_pinning_and_pruning() {
        let dir = std::env::temp_dir().join(format!(
            "roomie-sqlite-cwds-{}",
            uuid::Uuid::new_v4()
        ));
        let db_path = dir.join("roomie.db");

        record_recent_cwd_sqlite(&db_path, "/tmp/a", 100, 3).expect("record a");
        record_recent_cwd_sqlite(&db_path, "/tmp/b", 200, 3).expect("record b");
        record_recent_cwd_sqlite(&db_path, "/tmp/c", 300, 3).expect("record c");
        set_recent_cwd_pinned_sqlite(&db_path, "/tmp/a", true, 150).expect("pin a");
        record_recent_cwd_sqlite(&db_path, "/tmp/d", 400, 2).expect("record d");

        let rows = list_recent_cwds_sqlite(&db_path, 20).expect("list");
        // /tmp/a is pinned so it stays first; unpinned rows are pruned to 2 newest (/tmp/d, /tmp/c).
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0].path, "/tmp/a");
        assert!(rows[0].pinned);
        assert_eq!(rows[1].path, "/tmp/d");
        assert_eq!(rows[2].path, "/tmp/c");

        let after_rm = remove_recent_cwd_sqlite(&db_path, "/tmp/c").expect("remove c");
        assert_eq!(after_rm.len(), 2);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn permission_rules_roundtrip_update_delete_and_clear() {
        let dir = std::env::temp_dir().join(format!(
            "roomie-sqlite-perms-{}",
            uuid::Uuid::new_v4()
        ));
        let db_path = dir.join("roomie.db");

        upsert_permission_rule_sqlite(&db_path, "opencode", "shell", "allow_always", 100)
            .expect("insert shell");
        upsert_permission_rule_sqlite(
            &db_path,
            "opencode",
            "external_write:/tmp/out",
            "reject_always",
            200,
        )
        .expect("insert write");
        let updated =
            upsert_permission_rule_sqlite(&db_path, "opencode", "shell", "reject_always", 300)
                .expect("update shell");
        assert_eq!(updated.len(), 2);
        assert_eq!(updated[0].tool_kind, "shell");
        assert_eq!(updated[0].decision, "reject_always");

        let after_del =
            delete_permission_rule_sqlite(&db_path, "opencode", "shell").expect("delete shell");
        assert_eq!(after_del.len(), 1);
        assert_eq!(after_del[0].tool_kind, "external_write:/tmp/out");

        clear_permission_rules_sqlite(&db_path).expect("clear");
        assert!(list_permission_rules_sqlite(&db_path)
            .expect("list empty")
            .is_empty());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
