//! Bridge MCP locale (opt-in per chat) per esporre il tool `capture_screen` agli agenti ACP v1.
//!
//! Supporta sia:
//! - **MCP Streamable HTTP** (`POST http://127.0.0.1:<port>/mcp`, protetto da `Authorization: Bearer <token>`)
//!   per gli harness che annunciano `mcpCapabilities.http: true` (es. `agy`) e per l'iniezione in
//!   `OPENCODE_CONFIG_CONTENT` (`type: "remote"`).
//! - **MCP stdio** tramite lo shim `roomie --mcp-screen-server` che inoltra la cattura allo stesso
//!   listener loopback via JSON su una riga.
//!
//! Invarianti di sicurezza:
//! - Bind esclusivo su `127.0.0.1:0` con token effimero generato a runtime.
//! - Opt-in rigorosamente per singola chat (`chat_id`), disabilitato di default.
//! - Nessuno screenshot salvato in modo permanente su disco né token/payload nei log.

use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Write};
use std::net::{SocketAddr, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};

use crate::acp::mcp_http::{
    constant_time_eq, extract_bearer_token, serve_bridge_connection, spawn_loopback_listener,
};
use crate::error::AppResult;

pub const MCP_SCREEN_SERVER_FLAG: &str = "--mcp-screen-server";
pub const ENV_SCREEN_MCP_ADDR: &str = "ROOMIE_SCREEN_MCP_ADDR";
pub const ENV_SCREEN_MCP_TOKEN: &str = "ROOMIE_SCREEN_MCP_TOKEN";
pub const ENV_SCREEN_MCP_CHAT_ID: &str = "ROOMIE_SCREEN_MCP_CHAT_ID";

const TOOL_NAME: &str = "capture_screen";
const DEFAULT_MCP_PROTOCOL_VERSION: &str = "2024-11-05";

pub type CaptureFn = Arc<dyn Fn() -> AppResult<String> + Send + Sync>;

enum AuthScope {
    Chat(String),
    SharedOpencode,
}

#[derive(Clone)]
struct BridgeState {
    shared_token: String,
    chat_tokens: Arc<Mutex<HashMap<String, String>>>,
    enabled_chats: Arc<Mutex<HashSet<String>>>,
    active_chat_id: Arc<Mutex<Option<String>>>,
    capture_lock: Arc<Mutex<()>>,
    capture_fn: CaptureFn,
}

impl BridgeState {
    fn authorize_token(&self, provided_token: &str) -> Option<AuthScope> {
        if provided_token.is_empty() {
            return None;
        }
        let provided = provided_token.as_bytes();
        let mut matched_chat: Option<String> = None;
        if let Ok(guard) = self.chat_tokens.lock() {
            for (chat_id, tok) in guard.iter() {
                if constant_time_eq(provided, tok.as_bytes()) {
                    matched_chat = Some(chat_id.clone());
                }
            }
        }
        if let Some(chat_id) = matched_chat {
            return Some(AuthScope::Chat(chat_id));
        }
        if constant_time_eq(provided, self.shared_token.as_bytes()) {
            return Some(AuthScope::SharedOpencode);
        }
        None
    }

    fn execute_capture(
        &self,
        scope: &AuthScope,
        explicit_chat_id: Option<&str>,
    ) -> Result<(String, String), String> {
        let explicit = explicit_chat_id
            .map(str::trim)
            .filter(|s| !s.is_empty());

        let resolved_chat_id = match scope {
            AuthScope::Chat(bound_chat_id) => {
                if let Some(req_chat) = explicit {
                    if req_chat != bound_chat_id {
                        eprintln!("[roomie-mcp] capture_screen bloccato (token non corrispondente alla chat)");
                        return Err("Token non autorizzato per la chat richiesta.".into());
                    }
                }
                bound_chat_id.clone()
            }
            AuthScope::SharedOpencode => explicit
                .map(str::to_string)
                .or_else(|| self.active_chat_id.lock().ok().and_then(|g| g.clone()))
                .unwrap_or_default(),
        };

        let enabled = self
            .enabled_chats
            .lock()
            .map(|guard| !resolved_chat_id.is_empty() && guard.contains(&resolved_chat_id))
            .unwrap_or(false);

        if !enabled {
            eprintln!("[roomie-mcp] capture_screen bloccato (opt-in disattivo per la chat)");
            return Err("Screen capture is disabled for this chat (opt-in). Ask the user to enable the Screen Context toggle in this chat toolbar before calling capture_screen again.".into());
        }

        let _capture_guard = self
            .capture_lock
            .lock()
            .map_err(|_| "lock cattura schermo corrotto".to_string())?;
        eprintln!("[roomie-mcp] capture_screen autorizzato, avvio cattura");
        match (self.capture_fn)() {
            Ok(base64_png) => Ok(("image/png".to_string(), base64_png)),
            Err(err) => {
                eprintln!("[roomie-mcp] cattura schermo fallita: {err}");
                Err(err.to_string())
            }
        }
    }
}

/// Server loopback effimero gestito dal processo principale `roomie`.
/// L'opt-in è gestito per singola chat (`chat_id`), disabilitato di default.
pub struct ScreenCaptureBridge {
    addr: SocketAddr,
    shared_token: String,
    chat_tokens: Arc<Mutex<HashMap<String, String>>>,
    shutdown: Arc<AtomicBool>,
    enabled_chats: Arc<Mutex<HashSet<String>>>,
    active_chat_id: Arc<Mutex<Option<String>>>,
}

impl ScreenCaptureBridge {
    pub fn start(capture_fn: CaptureFn) -> AppResult<Self> {
        let shared_token = uuid::Uuid::new_v4().to_string();
        let chat_tokens = Arc::new(Mutex::new(HashMap::new()));
        let enabled_chats = Arc::new(Mutex::new(HashSet::new()));
        let active_chat_id = Arc::new(Mutex::new(None));

        let state = BridgeState {
            shared_token: shared_token.clone(),
            chat_tokens: Arc::clone(&chat_tokens),
            enabled_chats: Arc::clone(&enabled_chats),
            active_chat_id: Arc::clone(&active_chat_id),
            capture_lock: Arc::new(Mutex::new(())),
            capture_fn,
        };

        let (addr, shutdown) =
            spawn_loopback_listener("bind bridge MCP screen fallito", move |stream| {
                let conn_state = state.clone();
                let _ = serve_bridge_connection(
                    stream,
                    Duration::from_secs(10),
                    Duration::from_secs(20),
                    |headers| conn_state.authorize_token(extract_bearer_token(headers)),
                    |scope, headers, msg| {
                        let chat_id_header = headers.get("x-roomie-chat-id").map(String::as_str);
                        handle_mcp_rpc_message(msg, |name| {
                            if name != TOOL_NAME {
                                Err(format!("Tool sconosciuto: {name}"))
                            } else {
                                conn_state.execute_capture(&scope, chat_id_header)
                            }
                        })
                    },
                    |raw_line| process_raw_bridge_request(raw_line, &conn_state),
                );
            })?;

        eprintln!("[roomie-mcp] bridge in ascolto su http://{addr}/mcp");

        Ok(Self {
            addr,
            shared_token,
            chat_tokens,
            shutdown,
            enabled_chats,
            active_chat_id,
        })
    }

    pub fn addr(&self) -> SocketAddr {
        self.addr
    }

    pub fn mcp_http_url(&self) -> String {
        format!("http://{}/mcp", self.addr)
    }

    /// Token condiviso effimero per il fallback subprocess-wide (OpenCode `OPENCODE_CONFIG_CONTENT`).
    pub fn token(&self) -> &str {
        &self.shared_token
    }

    /// Restituisce (generandolo al primo utilizzo) il token effimero vincolato a una singola chat.
    pub fn token_for_chat(&self, chat_id: &str) -> String {
        let trimmed = chat_id.trim();
        if trimmed.is_empty() {
            return uuid::Uuid::new_v4().to_string();
        }
        if let Ok(mut guard) = self.chat_tokens.lock() {
            return guard
                .entry(trimmed.to_string())
                .or_insert_with(|| uuid::Uuid::new_v4().to_string())
                .clone();
        }
        uuid::Uuid::new_v4().to_string()
    }

    /// Revoca il token effimero e lo stato opt-in associati a una chat chiusa.
    pub fn revoke_chat_token(&self, chat_id: &str) {
        let trimmed = chat_id.trim();
        if trimmed.is_empty() {
            return;
        }
        if let Ok(mut guard) = self.chat_tokens.lock() {
            guard.remove(trimmed);
        }
        if let Ok(mut guard) = self.enabled_chats.lock() {
            guard.remove(trimmed);
        }
    }

    /// Abilita o disabilita la cattura schermo per una specifica chat (opt-in per chat).
    pub fn set_chat_enabled(&self, chat_id: &str, enabled: bool) {
        if let Ok(mut guard) = self.enabled_chats.lock() {
            if enabled {
                guard.insert(chat_id.to_string());
            } else {
                guard.remove(chat_id);
            }
        }
    }

    pub fn set_active_chat(&self, chat_id: &str) {
        if !chat_id.trim().is_empty() {
            if let Ok(mut guard) = self.active_chat_id.lock() {
                *guard = Some(chat_id.to_string());
            }
        }
    }

    pub fn is_chat_enabled(&self, chat_id: &str) -> bool {
        self.enabled_chats
            .lock()
            .map(|guard| guard.contains(chat_id))
            .unwrap_or(false)
    }

    /// Restituisce il descrittore ACP v1 da passare in `session/new`, `session/resume`
    /// e `session/load`. Usa HTTP se l'harness lo annuncia in `mcpCapabilities.http`,
    /// altrimenti ripiega su `stdio`. Ogni chat riceve un token effimero dedicato.
    pub fn mcp_server_entry(&self, chat_id: &str, prefer_http: bool) -> Option<Value> {
        let trimmed = chat_id.trim();
        if trimmed.is_empty() {
            return None;
        }
        let chat_token = self.token_for_chat(trimmed);
        if prefer_http {
            return Some(json!({
                "type": "http",
                "name": "roomie-screen",
                "url": self.mcp_http_url(),
                "headers": [
                    {
                        "name": "Authorization",
                        "value": format!("Bearer {chat_token}")
                    },
                    {
                        "name": "X-Roomie-Chat-Id",
                        "value": trimmed
                    }
                ]
            }));
        }

        let exe = std::env::current_exe().ok()?;
        Some(json!({
            "name": "roomie-screen",
            "command": exe.to_string_lossy(),
            "args": [MCP_SCREEN_SERVER_FLAG],
            "env": [
                {
                    "name": ENV_SCREEN_MCP_ADDR,
                    "value": self.addr.to_string()
                },
                {
                    "name": ENV_SCREEN_MCP_TOKEN,
                    "value": chat_token
                },
                {
                    "name": ENV_SCREEN_MCP_CHAT_ID,
                    "value": trimmed
                }
            ]
        }))
    }
}

impl Drop for ScreenCaptureBridge {
    fn drop(&mut self) {
        self.shutdown.store(true, Ordering::Release);
        // Risveglia l'accept() bloccante del listener loopback.
        let _ = TcpStream::connect_timeout(&self.addr, Duration::from_millis(100));
    }
}

fn process_raw_bridge_request(raw_line: &str, state: &BridgeState) -> Value {
    let Ok(req) = serde_json::from_str::<Value>(raw_line) else {
        return json!({ "ok": false, "error": "richiesta non valida" });
    };

    let provided_token = req.get("token").and_then(Value::as_str).unwrap_or("");
    let Some(scope) = state.authorize_token(provided_token) else {
        return json!({ "ok": false, "error": "autorizzazione negata" });
    };

    let action = req.get("action").and_then(Value::as_str).unwrap_or("");
    if action != TOOL_NAME {
        return json!({ "ok": false, "error": format!("azione sconosciuta: {action}") });
    }

    let chat_id = req.get("chatId").and_then(Value::as_str);
    match state.execute_capture(&scope, chat_id) {
        Ok((mime_type, base64_png)) => json!({
            "ok": true,
            "mimeType": mime_type,
            "data": base64_png
        }),
        Err(msg) => json!({
            "ok": false,
            "error": msg
        }),
    }
}

fn handle_mcp_rpc_message<F>(msg: &Value, mut call_tool: F) -> Option<Value>
where
    F: FnMut(&str) -> Result<(String, String), String>,
{
    let id = msg.get("id").cloned();
    let method = msg.get("method").and_then(Value::as_str).unwrap_or("");

    // Le notifiche JSON-RPC non hanno `id` e non richiedono risposta.
    let req_id = id?;

    if method == "initialize" || method == "tools/list" || method == "tools/call" {
        eprintln!("[roomie-mcp] RPC {method}");
    }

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
                    "capabilities": {
                        "tools": {}
                    },
                    "serverInfo": {
                        "name": "roomie-screen",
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
                        "name": TOOL_NAME,
                        "description": "Captures a screenshot of the user's screen excluding the roomie drawer window. Enabled only when the user turns on the Screen Context opt-in toggle for this chat.",
                        "inputSchema": {
                            "type": "object",
                            "properties": {},
                            "additionalProperties": false
                        }
                    }
                ]
            }
        }),
        "tools/call" => {
            let name = msg
                .get("params")
                .and_then(|p| p.get("name"))
                .and_then(Value::as_str)
                .unwrap_or("");
            match call_tool(name) {
                Ok((mime_type, data)) => json!({
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "content": [
                            {
                                "type": "image",
                                "data": data,
                                "mimeType": mime_type
                            }
                        ]
                    }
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

/// Esegue lo shim MCP stdio (`roomie --mcp-screen-server`) e termina quando stdin si chiude.
pub fn run_stdio_mcp_server() {
    let addr = std::env::var(ENV_SCREEN_MCP_ADDR).unwrap_or_default();
    let token = std::env::var(ENV_SCREEN_MCP_TOKEN).unwrap_or_default();
    let chat_id = std::env::var(ENV_SCREEN_MCP_CHAT_ID).unwrap_or_default();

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

        if let Some(response) = handle_mcp_rpc_message(&msg, |name| {
            if name != TOOL_NAME {
                Err(format!("Tool sconosciuto: {name}"))
            } else {
                invoke_bridge_capture(&addr, &token, &chat_id)
            }
        }) {
            if let Ok(encoded) = serde_json::to_string(&response) {
                let _ = out.write_all(encoded.as_bytes());
                let _ = out.write_all(b"\n");
                let _ = out.flush();
            }
        }
    }
}

fn invoke_bridge_capture(addr: &str, token: &str, chat_id: &str) -> Result<(String, String), String> {
    if addr.trim().is_empty() || token.trim().is_empty() {
        return Err("bridge cattura schermo non configurato".into());
    }
    let socket_addr: SocketAddr = addr
        .parse()
        .map_err(|_| "indirizzo bridge cattura schermo non valido".to_string())?;
    let mut stream = TcpStream::connect_timeout(&socket_addr, Duration::from_secs(3))
        .map_err(|e| format!("impossibile contattare roomie: {e}"))?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(20)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));

    let req = json!({
        "token": token,
        "action": TOOL_NAME,
        "chatId": chat_id
    });
    let encoded = serde_json::to_string(&req).map_err(|e| e.to_string())?;
    stream
        .write_all(encoded.as_bytes())
        .and_then(|()| stream.write_all(b"\n"))
        .and_then(|()| stream.flush())
        .map_err(|e| format!("invio richiesta cattura fallito: {e}"))?;

    let mut line = String::new();
    BufReader::new(stream)
        .read_line(&mut line)
        .map_err(|e| format!("lettura risposta cattura fallita: {e}"))?;

    let resp: Value =
        serde_json::from_str(&line).map_err(|_| "risposta bridge non valida".to_string())?;
    if resp.get("ok").and_then(Value::as_bool) != Some(true) {
        let msg = resp
            .get("error")
            .and_then(Value::as_str)
            .unwrap_or("cattura schermo rifiutata");
        return Err(msg.to_string());
    }
    let mime = resp
        .get("mimeType")
        .and_then(Value::as_str)
        .unwrap_or("image/png")
        .to_string();
    let data = resp
        .get("data")
        .and_then(Value::as_str)
        .ok_or_else(|| "payload immagine mancante".to_string())?
        .to_string();
    Ok((mime, data))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn bridge_enforces_token_and_per_chat_opt_in() {
        let bridge = ScreenCaptureBridge::start(Arc::new(|| Ok("ZmFrZS1wbmc=".into())))
            .expect("start bridge");

        let stdio_entry = bridge.mcp_server_entry("chat-a", false).expect("stdio entry");
        assert_eq!(stdio_entry["name"], "roomie-screen");
        assert_eq!(stdio_entry["args"][0], MCP_SCREEN_SERVER_FLAG);

        let http_entry = bridge.mcp_server_entry("chat-a", true).expect("http entry");
        assert_eq!(http_entry["type"], "http");
        assert_eq!(http_entry["url"], bridge.mcp_http_url());

        // Token errato
        let err = invoke_bridge_capture(&bridge.addr().to_string(), "wrong-token", "chat-a")
            .expect_err("wrong token must fail");
        assert!(err.contains("autorizzazione"));

        // Opt-in disabilitato di default
        let err = invoke_bridge_capture(&bridge.addr().to_string(), bridge.token(), "chat-a")
            .expect_err("disabled chat must fail");
        assert!(err.contains("disabled"));

        // Abilita solo chat-a: chat-b resta bloccata
        bridge.set_chat_enabled("chat-a", true);
        let (mime, data) =
            invoke_bridge_capture(&bridge.addr().to_string(), bridge.token(), "chat-a")
                .expect("chat-a capture ok");
        assert_eq!(mime, "image/png");
        assert_eq!(data, "ZmFrZS1wbmc=");

        let err = invoke_bridge_capture(&bridge.addr().to_string(), bridge.token(), "chat-b")
            .expect_err("chat-b must stay disabled");
        assert!(err.contains("disabled"));

        // Disabilita chat-a
        bridge.set_chat_enabled("chat-a", false);
        assert!(!bridge.is_chat_enabled("chat-a"));
    }

    #[test]
    fn bridge_isolates_and_revokes_per_chat_tokens() {
        let bridge = ScreenCaptureBridge::start(Arc::new(|| Ok("ZmFrZS1wbmc=".into())))
            .expect("start bridge");

        let entry_a = bridge.mcp_server_entry("chat-a", false).expect("entry a");
        let entry_b = bridge.mcp_server_entry("chat-b", true).expect("entry b");
        let token_a = entry_a["env"]
            .as_array()
            .and_then(|arr| arr.iter().find(|v| v["name"] == ENV_SCREEN_MCP_TOKEN))
            .and_then(|v| v["value"].as_str())
            .expect("token a")
            .to_string();
        let token_b = entry_b["headers"]
            .as_array()
            .and_then(|arr| arr.iter().find(|v| v["name"] == "Authorization"))
            .and_then(|v| v["value"].as_str())
            .and_then(|s| s.strip_prefix("Bearer "))
            .expect("token b")
            .to_string();

        assert_ne!(token_a, token_b);
        assert_ne!(token_a, bridge.token());
        assert_ne!(token_b, bridge.token());

        bridge.set_active_chat("chat-a");
        bridge.set_chat_enabled("chat-a", true);

        // Token di chat-b non può catturare chat-a nemmeno con chatId/header contraffatto (raw stdio).
        let err = invoke_bridge_capture(&bridge.addr().to_string(), &token_b, "chat-a")
            .expect_err("chat-b token must not spoof chat-a");
        assert!(err.contains("non autorizzato"));

        // Token di chat-b non può catturare chat-a nemmeno via HTTP con X-Roomie-Chat-Id contraffatto.
        let body = r#"{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"capture_screen","arguments":{}}}"#;
        let req = format!(
            "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer {token_b}\r\nX-Roomie-Chat-Id: chat-a\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        );
        let mut stream = TcpStream::connect(bridge.addr()).expect("connect");
        stream.write_all(req.as_bytes()).expect("write");
        let _ = stream.shutdown(std::net::Shutdown::Write);
        let mut resp = String::new();
        stream.read_to_string(&mut resp).expect("read");
        assert!(resp.starts_with("HTTP/1.1 200 OK"));
        assert!(resp.contains(r#""isError":true"#));
        assert!(resp.contains("non autorizzato"));

        // Token di chat-a funziona su chat-a finché non viene revocato.
        let (_, data) = invoke_bridge_capture(&bridge.addr().to_string(), &token_a, "chat-a")
            .expect("chat-a token ok");
        assert_eq!(data, "ZmFrZS1wbmc=");

        bridge.revoke_chat_token("chat-a");
        let err = invoke_bridge_capture(&bridge.addr().to_string(), &token_a, "chat-a")
            .expect_err("revoked token must fail");
        assert!(err.contains("autorizzazione"));
    }

    #[test]
    fn bridge_serves_http_mcp_and_checks_active_chat() {
        let bridge = ScreenCaptureBridge::start(Arc::new(|| Ok("aGVsbG8=".into())))
            .expect("start bridge");
        bridge.set_active_chat("chat-active");
        bridge.set_chat_enabled("chat-active", true);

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
        assert!(resp.contains("capture_screen"));
    }
}
