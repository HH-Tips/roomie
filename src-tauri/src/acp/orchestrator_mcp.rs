//! Bridge MCP locale built-in (`roomie-orchestrator`) con tool istantaneo
//! `submit_execution_plan` per la modalità orchestratore cross-harness.
//!
//! Invarianti di sicurezza e affidabilità:
//! - Bind esclusivo su `127.0.0.1:0` con token effimero generato a runtime.
//! - Il tool `submit_execution_plan` registra il piano e ritorna **immediatamente**
//!   (< 1 ms), evitando qualsiasi timeout MCP lato harness durante esecuzioni lunghe.
//! - Rifiuta chiamate quando nessun turno orchestratore è attivo (`active_turn == None`),
//!   così le sessioni normali o di tipo Esecutore su OpenCode (dove la config MCP è condivisa)
//!   non possono avviare deleghe.

use std::io::{BufRead, BufReader, Write};
use std::net::{SocketAddr, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::acp::mcp_http::{
    constant_time_eq, extract_bearer_token, serve_bridge_connection, spawn_loopback_listener,
};
use crate::error::AppResult;

pub const BUILTIN_ORCHESTRATOR_MCP_ID: &str = "roomie-orchestrator";
pub const MCP_ORCHESTRATOR_SERVER_FLAG: &str = "--mcp-orchestrator-server";
pub const ENV_ORCHESTRATOR_MCP_ADDR: &str = "ROOMIE_ORCHESTRATOR_MCP_ADDR";
pub const ENV_ORCHESTRATOR_MCP_TOKEN: &str = "ROOMIE_ORCHESTRATOR_MCP_TOKEN";

const TOOL_NAME: &str = "submit_execution_plan";
const DEFAULT_MCP_PROTOCOL_VERSION: &str = "2024-11-05";
const MAX_PLAN_BYTES: usize = 64 * 1024;
const MAX_SUMMARY_BYTES: usize = 4 * 1024;
const MAX_VERIFICATION_BYTES: usize = 16 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmittedPlan {
    pub summary: String,
    pub plan: String,
    #[serde(default)]
    pub verification: Option<String>,
}

#[derive(Debug, Clone)]
struct ActiveTurnSlot {
    run_id: String,
    #[allow(dead_code)]
    thread_id: String,
    submitted_plan: Option<SubmittedPlan>,
}

#[derive(Clone)]
struct BridgeState {
    token: String,
    active_turn: Arc<Mutex<Option<ActiveTurnSlot>>>,
}

impl BridgeState {
    fn authorize(&self, provided_token: &str) -> bool {
        !provided_token.is_empty() && constant_time_eq(provided_token.as_bytes(), self.token.as_bytes())
    }

    fn record_plan(&self, args: &Value) -> Result<String, String> {
        let summary = args
            .get("summary")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        let plan = args
            .get("plan")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        let verification = args
            .get("verification")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        if plan.is_empty() {
            return Err("Parameter 'plan' must be a non-empty string.".into());
        }
        if plan.len() > MAX_PLAN_BYTES {
            return Err(format!(
                "Parameter 'plan' exceeds the maximum size of {MAX_PLAN_BYTES} bytes."
            ));
        }
        if summary.len() > MAX_SUMMARY_BYTES {
            return Err(format!(
                "Parameter 'summary' exceeds the maximum size of {MAX_SUMMARY_BYTES} bytes."
            ));
        }
        if verification
            .as_ref()
            .is_some_and(|v| v.len() > MAX_VERIFICATION_BYTES)
        {
            return Err(format!(
                "Parameter 'verification' exceeds the maximum size of {MAX_VERIFICATION_BYTES} bytes."
            ));
        }

        let effective_summary = if summary.is_empty() {
            plan.lines()
                .next()
                .unwrap_or("Execution plan")
                .chars()
                .take(160)
                .collect::<String>()
        } else {
            summary.to_string()
        };

        let mut guard = self
            .active_turn
            .lock()
            .map_err(|_| "Internal lock error recording execution plan.".to_string())?;
        let Some(slot) = guard.as_mut() else {
            return Err(
                "No orchestrator turn is currently active. Do not call submit_execution_plan outside an orchestrator planning/review turn."
                    .into(),
            );
        };
        slot.submitted_plan = Some(SubmittedPlan {
            summary: effective_summary,
            plan: plan.to_string(),
            verification,
        });

        Ok(
            "Execution plan recorded. End your turn now without modifying files; roomie will handle approval and dispatch this plan to the executor."
                .into(),
        )
    }
}

/// Bridge loopback effimero gestito dal processo principale `roomie`.
pub struct OrchestratorMcpBridge {
    addr: SocketAddr,
    token: String,
    active_turn: Arc<Mutex<Option<ActiveTurnSlot>>>,
    shutdown: Arc<AtomicBool>,
}

impl OrchestratorMcpBridge {
    pub fn start() -> AppResult<Self> {
        let token = uuid::Uuid::new_v4().to_string();
        let active_turn = Arc::new(Mutex::new(None));
        let state = BridgeState {
            token: token.clone(),
            active_turn: Arc::clone(&active_turn),
        };

        let (addr, shutdown) =
            spawn_loopback_listener("bind bridge MCP orchestrator fallito", move |stream| {
                let conn_state = state.clone();
                let _ = serve_bridge_connection(
                    stream,
                    Duration::from_secs(10),
                    Duration::from_secs(20),
                    |headers| {
                        conn_state
                            .authorize(extract_bearer_token(headers))
                            .then_some(())
                    },
                    |_scope, _headers, msg| {
                        handle_mcp_rpc_message(msg, |name, args| {
                            if name != TOOL_NAME {
                                Err(format!("Unknown tool: {name}"))
                            } else {
                                conn_state.record_plan(args)
                            }
                        })
                    },
                    |raw_line| process_raw_bridge_request(raw_line, &conn_state),
                );
            })?;

        Ok(Self {
            addr,
            token,
            active_turn,
            shutdown,
        })
    }

    pub fn mcp_http_url(&self) -> String {
        format!("http://{}/mcp", self.addr)
    }

    pub fn token(&self) -> &str {
        &self.token
    }

    pub fn begin_turn(&self, run_id: &str, thread_id: &str) {
        if let Ok(mut guard) = self.active_turn.lock() {
            *guard = Some(ActiveTurnSlot {
                run_id: run_id.to_string(),
                thread_id: thread_id.to_string(),
                submitted_plan: None,
            });
        }
    }

    pub fn take_submitted_plan(&self, run_id: &str) -> Option<SubmittedPlan> {
        let mut guard = self.active_turn.lock().ok()?;
        let slot = guard.as_mut()?;
        if slot.run_id != run_id {
            return None;
        }
        slot.submitted_plan.take()
    }

    pub fn end_turn(&self, run_id: &str) {
        if let Ok(mut guard) = self.active_turn.lock() {
            if guard.as_ref().is_some_and(|slot| slot.run_id == run_id) {
                *guard = None;
            }
        }
    }

    /// Costruisce la entry MCP (`mcpServers`) da passare a `session/new` / `session/resume`.
    pub fn mcp_server_entry(&self, prefer_http: bool) -> Option<Value> {
        if prefer_http {
            return Some(json!({
                "type": "http",
                "name": BUILTIN_ORCHESTRATOR_MCP_ID,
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
            "name": BUILTIN_ORCHESTRATOR_MCP_ID,
            "command": exe.to_string_lossy().into_owned(),
            "args": [MCP_ORCHESTRATOR_SERVER_FLAG],
            "env": [
                { "name": ENV_ORCHESTRATOR_MCP_ADDR, "value": self.addr.to_string() },
                { "name": ENV_ORCHESTRATOR_MCP_TOKEN, "value": self.token }
            ]
        }))
    }
}

impl Drop for OrchestratorMcpBridge {
    fn drop(&mut self) {
        self.shutdown.store(true, Ordering::Release);
    }
}

fn tool_definition() -> Value {
    json!({
        "name": TOOL_NAME,
        "description": "Submit an execution plan for roomie to dispatch to the configured executor agent. Returns immediately; end your turn after calling this tool without modifying files.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "summary": {
                    "type": "string",
                    "description": "Short 1-line summary of the plan."
                },
                "plan": {
                    "type": "string",
                    "description": "Detailed, actionable Markdown instructions for the executor (files to edit, exact changes, edge cases)."
                },
                "verification": {
                    "type": "string",
                    "description": "Optional commands or checks the executor should run to verify the work."
                }
            },
            "required": ["summary", "plan"]
        }
    })
}

fn handle_mcp_rpc_message<F>(msg: &Value, call_tool: F) -> Option<Value>
where
    F: FnOnce(&str, &Value) -> Result<String, String>,
{
    let id = msg.get("id").filter(|v| !v.is_null()).cloned()?;
    let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
    let params = msg.get("params").cloned().unwrap_or(Value::Null);

    match method {
        "initialize" => {
            let protocol_version = params
                .get("protocolVersion")
                .and_then(Value::as_str)
                .unwrap_or(DEFAULT_MCP_PROTOCOL_VERSION);
            Some(json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "protocolVersion": protocol_version,
                    "capabilities": { "tools": {} },
                    "serverInfo": {
                        "name": BUILTIN_ORCHESTRATOR_MCP_ID,
                        "version": env!("CARGO_PKG_VERSION")
                    }
                }
            }))
        }
        "ping" => Some(json!({ "jsonrpc": "2.0", "id": id, "result": {} })),
        "tools/list" => Some(json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
                "tools": [tool_definition()]
            }
        })),
        "tools/call" => {
            let tool_name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let args = params.get("arguments").unwrap_or(&Value::Null);
            match call_tool(tool_name, args) {
                Ok(text) => Some(json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "content": [{ "type": "text", "text": text }],
                        "isError": false
                    }
                })),
                Err(err) => Some(json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "content": [{ "type": "text", "text": err }],
                        "isError": true
                    }
                })),
            }
        }
        _ => Some(json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": {
                "code": -32601,
                "message": format!("Method not found: {method}")
            }
        })),
    }
}

fn process_raw_bridge_request(raw_line: &str, state: &BridgeState) -> Value {
    let Ok(req) = serde_json::from_str::<Value>(raw_line) else {
        return json!({ "ok": false, "error": "Invalid JSON request" });
    };
    let provided = req.get("token").and_then(Value::as_str).unwrap_or("");
    if !state.authorize(provided) {
        return json!({ "ok": false, "error": "Unauthorized" });
    }
    let tool = req.get("tool").and_then(Value::as_str).unwrap_or("");
    if tool != TOOL_NAME {
        return json!({ "ok": false, "error": format!("Unknown tool: {tool}") });
    }
    let args = req.get("arguments").unwrap_or(&Value::Null);
    match state.record_plan(args) {
        Ok(text) => json!({ "ok": true, "text": text }),
        Err(err) => json!({ "ok": false, "error": err }),
    }
}

fn call_bridge_over_loopback(addr: &str, token: &str, tool: &str, args: &Value) -> Result<String, String> {
    let sock: SocketAddr = addr
        .parse()
        .map_err(|_| "Invalid ROOMIE_ORCHESTRATOR_MCP_ADDR".to_string())?;
    let mut stream = TcpStream::connect_timeout(&sock, Duration::from_secs(5))
        .map_err(|e| format!("Failed to connect to roomie-orchestrator bridge: {e}"))?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));

    let payload = json!({
        "token": token,
        "tool": tool,
        "arguments": args,
    });
    let line = format!("{payload}\n");
    stream
        .write_all(line.as_bytes())
        .map_err(|e| format!("Failed to send request to bridge: {e}"))?;
    stream
        .flush()
        .map_err(|e| format!("Failed to flush request to bridge: {e}"))?;

    let mut reader = BufReader::new(stream);
    let mut resp_line = String::new();
    reader
        .read_line(&mut resp_line)
        .map_err(|e| format!("Failed to read response from bridge: {e}"))?;
    let resp: Value = serde_json::from_str(resp_line.trim())
        .map_err(|e| format!("Invalid JSON response from bridge: {e}"))?;
    if resp.get("ok").and_then(Value::as_bool) == Some(true) {
        Ok(resp
            .get("text")
            .and_then(Value::as_str)
            .unwrap_or("Plan recorded.")
            .to_string())
    } else {
        Err(resp
            .get("error")
            .and_then(Value::as_str)
            .unwrap_or("Orchestrator bridge rejected request.")
            .to_string())
    }
}

/// Entry-point dello shim MCP stdio (`roomie --mcp-orchestrator-server`).
pub fn run_stdio_mcp_server() {
    let addr = std::env::var(ENV_ORCHESTRATOR_MCP_ADDR).unwrap_or_default();
    let token = std::env::var(ENV_ORCHESTRATOR_MCP_TOKEN).unwrap_or_default();

    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    let mut out = stdout.lock();

    for line_res in stdin.lock().lines() {
        let Ok(line) = line_res else {
            break;
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(msg) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        if let Some(resp) = handle_mcp_rpc_message(&msg, |tool_name, args| {
            if tool_name != TOOL_NAME {
                return Err(format!("Unknown tool: {tool_name}"));
            }
            if addr.is_empty() || token.is_empty() {
                return Err("Orchestrator MCP bridge environment variables are missing.".into());
            }
            call_bridge_over_loopback(&addr, &token, tool_name, args)
        }) {
            let _ = writeln!(out, "{resp}");
            let _ = out.flush();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bridge_records_plan_only_during_active_turn_and_validates_auth() {
        let bridge = OrchestratorMcpBridge::start().expect("bridge start");
        let addr = bridge.addr.to_string();
        let token = bridge.token().to_string();

        // Wrong token rejected.
        let bad_auth = call_bridge_over_loopback(
            &addr,
            "wrong-token",
            TOOL_NAME,
            &json!({ "summary": "s", "plan": "p" }),
        );
        assert!(bad_auth.is_err());

        // Valid token outside active turn rejected.
        let inactive = call_bridge_over_loopback(
            &addr,
            &token,
            TOOL_NAME,
            &json!({ "summary": "s", "plan": "p" }),
        );
        assert!(inactive.is_err());

        // Active turn accepts valid plan and returns immediately.
        bridge.begin_turn("run-1", "thread-1");
        let ok = call_bridge_over_loopback(
            &addr,
            &token,
            TOOL_NAME,
            &json!({
                "summary": "Implement feature",
                "plan": "1. Edit file\n2. Add test",
                "verification": "cargo test"
            }),
        );
        assert!(ok.is_ok());

        // Wrong run_id cannot steal plan.
        assert!(bridge.take_submitted_plan("run-other").is_none());

        let taken = bridge
            .take_submitted_plan("run-1")
            .expect("submitted plan must exist");
        assert_eq!(taken.summary, "Implement feature");
        assert_eq!(taken.plan, "1. Edit file\n2. Add test");
        assert_eq!(taken.verification.as_deref(), Some("cargo test"));
        assert!(bridge.take_submitted_plan("run-1").is_none());

        bridge.end_turn("run-1");
        let after_end = call_bridge_over_loopback(
            &addr,
            &token,
            TOOL_NAME,
            &json!({ "summary": "s", "plan": "p" }),
        );
        assert!(after_end.is_err());
    }
}
