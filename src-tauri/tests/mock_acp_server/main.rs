//! Mock ACP v1 JSON-RPC stdio server per test automatici di streaming,
//! tool call/diff, richieste permessi, capability gating e lifecycle senza API reali.

use std::io::{self, BufRead, Write};

use serde_json::{json, Value};

fn emit(out: &mut impl Write, payload: &Value) {
    let _ = writeln!(out, "{payload}");
    let _ = out.flush();
}

fn send_update(out: &mut impl Write, session_id: &str, update: Value) {
    emit(
        out,
        &json!({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": session_id,
                "update": update
            }
        }),
    );
}

fn main() {
    let stdin = io::stdin();
    let mut reader = stdin.lock();
    let stdout = io::stdout();
    let mut out = stdout.lock();

    let mut session_counter: u64 = 0;
    let mut review_counts: std::collections::HashMap<String, u32> = std::collections::HashMap::new();
    let mut iterate_sessions: std::collections::HashSet<String> = std::collections::HashSet::new();

    let mut line = String::new();
    loop {
        line.clear();
        let Ok(n) = reader.read_line(&mut line) else {
            break;
        };
        if n == 0 {
            break;
        }
        let raw = line.trim();
        if raw.is_empty() {
            continue;
        }

        let Ok(req): Result<Value, _> = serde_json::from_str(raw) else {
            continue;
        };

        let Some(method) = req.get("method").and_then(Value::as_str) else {
            continue;
        };
        let Some(id) = req.get("id").filter(|v| !v.is_null()).cloned() else {
            // Notifica senza id (es. session/cancel)
            continue;
        };
        let params = req.get("params").cloned().unwrap_or(Value::Null);

        match method {
            "initialize" => {
                emit(
                    &mut out,
                    &json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "protocolVersion": 1,
                            "agentInfo": {
                                "name": "mock-acp-server",
                                "version": "0.1.0"
                            },
                            "agentCapabilities": {
                                "loadSession": true,
                                "promptCapabilities": {
                                    "image": true
                                },
                                "sessionCapabilities": {
                                    "resume": {},
                                    "list": {},
                                    "close": {},
                                    "delete": {},
                                    "title": {},
                                    "fork": {}
                                }
                            }
                        }
                    }),
                );
            }
            "session/new" => {
                session_counter += 1;
                let new_sid = format!("mock-session-{session_counter}");
                emit(
                    &mut out,
                    &json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "sessionId": new_sid,
                            "configOptions": [
                                {
                                    "id": "model",
                                    "label": "Modello",
                                    "category": "model",
                                    "currentValue": "mock/default",
                                    "options": [
                                        { "value": "mock/default", "label": "Mock Default" },
                                        { "value": "mock/orch", "label": "Mock Orchestrator" },
                                        { "value": "mock/exec", "label": "Mock Executor" }
                                    ]
                                },
                                {
                                    "id": "thought_level",
                                    "label": "Reasoning",
                                    "category": "thought_level",
                                    "currentValue": "medium",
                                    "options": [
                                        { "value": "low", "label": "Low" },
                                        { "value": "medium", "label": "Medium" },
                                        { "value": "high", "label": "High" }
                                    ]
                                }
                            ],
                            "availableCommands": [
                                { "name": "/help", "description": "Aiuto mock" }
                            ]
                        }
                    }),
                );
            }
            "session/prompt" => {
                let session_id = params
                    .get("sessionId")
                    .and_then(Value::as_str)
                    .unwrap_or("mock-session-1");
                let prompt_text = params
                    .get("prompt")
                    .and_then(Value::as_array)
                    .and_then(|arr| arr.first())
                    .and_then(|item| item.get("text"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let all_prompt_text = params
                    .get("prompt")
                    .and_then(Value::as_array)
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|item| item.get("text").and_then(Value::as_str))
                            .collect::<Vec<_>>()
                            .join("\n")
                    })
                    .unwrap_or_default();

                if all_prompt_text.contains("__orch_direct_answer__") {
                    send_update(
                        &mut out,
                        session_id,
                        json!({
                            "sessionUpdate": "agent_message_chunk",
                            "content": { "type": "text", "text": "Direct answer without delegation." }
                        }),
                    );
                    emit(
                        &mut out,
                        &json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "stopReason": "end_turn" }
                        }),
                    );
                    continue;
                }

                if all_prompt_text.contains("__orch_plan_once__") {
                    let reply = if all_prompt_text.contains("[roomie orchestrator review") {
                        "Review passed: all good."
                    } else {
                        "Here is my plan.\n\n```roomie-plan\nSummary: Mock feature\nImplement mock feature\n```"
                    };
                    send_update(
                        &mut out,
                        session_id,
                        json!({
                            "sessionUpdate": "agent_message_chunk",
                            "content": { "type": "text", "text": reply }
                        }),
                    );
                    emit(
                        &mut out,
                        &json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "stopReason": "end_turn" }
                        }),
                    );
                    continue;
                }

                if all_prompt_text.contains("__orch_iterate_once__") {
                    iterate_sessions.insert(session_id.to_string());
                    let reply = "```roomie-plan\nSummary: Mock step 1\nImplement step 1\n```";
                    send_update(
                        &mut out,
                        session_id,
                        json!({
                            "sessionUpdate": "agent_message_chunk",
                            "content": { "type": "text", "text": reply }
                        }),
                    );
                    emit(
                        &mut out,
                        &json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "stopReason": "end_turn" }
                        }),
                    );
                    continue;
                }

                if all_prompt_text.contains("[roomie orchestrator review") {
                    let reply = if iterate_sessions.contains(session_id) {
                        let count = review_counts.entry(session_id.to_string()).or_insert(0);
                        *count += 1;
                        if *count == 1 {
                            "```roomie-plan\nSummary: Fix follow-up\nApply follow-up fix\n```"
                        } else {
                            "Review passed after fix."
                        }
                    } else {
                        "Review passed: all good."
                    };
                    send_update(
                        &mut out,
                        session_id,
                        json!({
                            "sessionUpdate": "agent_message_chunk",
                            "content": { "type": "text", "text": reply }
                        }),
                    );
                    emit(
                        &mut out,
                        &json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "stopReason": "end_turn" }
                        }),
                    );
                    continue;
                }

                if all_prompt_text.contains("[roomie executor task") {
                    send_update(
                        &mut out,
                        session_id,
                        json!({
                            "sessionUpdate": "agent_message_chunk",
                            "content": { "type": "text", "text": "Executor completed task." }
                        }),
                    );
                    emit(
                        &mut out,
                        &json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "stopReason": "end_turn" }
                        }),
                    );
                    continue;
                }

                if prompt_text.trim() == "__crash__" {
                    std::process::exit(1);
                }

                if prompt_text.trim() == "__auth_required__" {
                    emit(
                        &mut out,
                        &json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "error": {
                                "code": -32000,
                                "message": "Authentication required: please log in"
                            }
                        }),
                    );
                    continue;
                }

                if prompt_text.trim() == "__status_updates__" {
                    send_update(
                        &mut out,
                        session_id,
                        json!({
                            "sessionUpdate": "retrying",
                            "attempt": 2,
                            "maxAttempts": 3,
                            "message": "rate limit"
                        }),
                    );
                    send_update(
                        &mut out,
                        session_id,
                        json!({
                            "sessionUpdate": "compaction",
                            "message": "summary ready"
                        }),
                    );
                    send_update(
                        &mut out,
                        session_id,
                        json!({
                            "sessionUpdate": "agent_message_chunk",
                            "content": { "type": "text", "text": "done" }
                        }),
                    );
                    emit(
                        &mut out,
                        &json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "stopReason": "end_turn" }
                        }),
                    );
                    continue;
                }

                send_update(
                    &mut out,
                    session_id,
                    json!({
                        "sessionUpdate": "agent_thought_chunk",
                        "content": { "type": "text", "text": "Analisi richiesta..." }
                    }),
                );

                send_update(
                    &mut out,
                    session_id,
                    json!({
                        "sessionUpdate": "tool_call",
                        "toolCallId": "tc-mock-1",
                        "title": "Verifica file",
                        "kind": "shell",
                        "status": "in_progress",
                        "rawInput": { "command": "ls -la" }
                    }),
                );

                let mut permission_outcome = String::new();
                if let Some(target_path) = prompt_text.strip_prefix("WRITE_FILE:") {
                    emit(
                        &mut out,
                        &json!({
                            "jsonrpc": "2.0",
                            "id": 9002,
                            "method": "fs/write_text_file",
                            "params": {
                                "sessionId": session_id,
                                "path": target_path.trim(),
                                "content": "written-by-mock"
                            }
                        }),
                    );

                    let mut reply_line = String::new();
                    loop {
                        reply_line.clear();
                        let Ok(rn) = reader.read_line(&mut reply_line) else {
                            permission_outcome = "write:eof".to_string();
                            break;
                        };
                        if rn == 0 {
                            permission_outcome = "write:eof".to_string();
                            break;
                        }
                        let trimmed_reply = reply_line.trim();
                        if trimmed_reply.is_empty() {
                            continue;
                        }
                        let Ok(reply) = serde_json::from_str::<Value>(trimmed_reply) else {
                            continue;
                        };
                        if reply.get("id").and_then(Value::as_u64) == Some(9002) {
                            if let Some(err) = reply.get("error") {
                                let code = err
                                    .get("code")
                                    .and_then(Value::as_i64)
                                    .unwrap_or(-1);
                                permission_outcome = format!("write:err:{code}");
                            } else {
                                permission_outcome = "write:ok".to_string();
                            }
                            break;
                        }
                    }
                } else if prompt_text.contains("NEED_PERMISSION") {
                    let options = if prompt_text.contains("NEED_PERMISSION_NO_REJECT") {
                        json!([
                            { "optionId": "allow_once", "name": "Consenti", "kind": "allow_once" }
                        ])
                    } else {
                        json!([
                            { "optionId": "allow_once", "name": "Consenti", "kind": "allow_once" },
                            { "optionId": "reject_once", "name": "Nega", "kind": "reject_once" }
                        ])
                    };
                    emit(
                        &mut out,
                        &json!({
                            "jsonrpc": "2.0",
                            "id": 9001,
                            "method": "session/request_permission",
                            "params": {
                                "sessionId": session_id,
                                "toolCall": {
                                    "toolCallId": "tc-mock-1",
                                    "title": "Esegui comando shell",
                                    "kind": "shell",
                                    "rawInput": { "command": "ls -la" }
                                },
                                "options": options
                            }
                        }),
                    );

                    let mut reply_line = String::new();
                    loop {
                        reply_line.clear();
                        let Ok(rn) = reader.read_line(&mut reply_line) else {
                            permission_outcome = "eof".to_string();
                            break;
                        };
                        if rn == 0 {
                            permission_outcome = "eof".to_string();
                            break;
                        }
                        let trimmed_reply = reply_line.trim();
                        if trimmed_reply.is_empty() {
                            continue;
                        }
                        let Ok(reply) = serde_json::from_str::<Value>(trimmed_reply) else {
                            continue;
                        };
                        if reply.get("method").and_then(Value::as_str) == Some("session/cancel") {
                            permission_outcome = "cancelled".to_string();
                            break;
                        }
                        if reply.get("id").and_then(Value::as_u64) == Some(9001) {
                            let outcome_obj = reply
                                .get("result")
                                .and_then(|r| r.get("outcome"));
                            permission_outcome = outcome_obj
                                .and_then(|o| o.get("optionId"))
                                .and_then(Value::as_str)
                                .or_else(|| {
                                    outcome_obj
                                        .and_then(|o| o.get("outcome"))
                                        .and_then(Value::as_str)
                                })
                                .unwrap_or("none")
                                .to_string();
                            break;
                        }
                    }
                }

                send_update(
                    &mut out,
                    session_id,
                    json!({
                        "sessionUpdate": "tool_call_update",
                        "toolCallId": "tc-mock-1",
                        "title": "Verifica file",
                        "kind": "edit",
                        "status": "completed",
                        "content": [
                            {
                                "type": "diff",
                                "path": "demo.rs",
                                "oldText": "let x = 1;",
                                "newText": "let x = 2;"
                            }
                        ]
                    }),
                );

                send_update(
                    &mut out,
                    session_id,
                    json!({
                        "sessionUpdate": "agent_message_chunk",
                        "content": { "type": "text", "text": "Ciao " }
                    }),
                );
                let second_chunk = if permission_outcome.is_empty() {
                    "da mock ACP!".to_string()
                } else if permission_outcome.starts_with("write:") {
                    permission_outcome
                } else {
                    format!("perm:{permission_outcome}")
                };
                send_update(
                    &mut out,
                    session_id,
                    json!({
                        "sessionUpdate": "agent_message_chunk",
                        "content": { "type": "text", "text": second_chunk }
                    }),
                );

                emit(
                    &mut out,
                    &json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "stopReason": "end_turn" }
                    }),
                );
            }
            "session/fork" => {
                emit(
                    &mut out,
                    &json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "sessionId": "mock-session-fork-1",
                            "configOptions": [
                                {
                                    "id": "model",
                                    "label": "Modello",
                                    "category": "model",
                                    "currentValue": "mock/default",
                                    "options": [
                                        { "value": "mock/default", "label": "Mock Default" }
                                    ]
                                }
                            ]
                        }
                    }),
                );
            }
            "session/set_config_option" | "session/close" => {
                if method == "session/close" {
                    if let Ok(marker) = std::env::var("ROOMIE_CLOSE_MARKER") {
                        let sid = params
                            .get("sessionId")
                            .and_then(Value::as_str)
                            .unwrap_or("");
                        let _ = std::fs::write(marker, sid);
                    }
                }
                emit(
                    &mut out,
                    &json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {}
                    }),
                );
            }
            _ => {
                emit(
                    &mut out,
                    &json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "echoMethod": method }
                    }),
                );
            }
        }
    }
}
